import 'dotenv/config';
import { chromium } from 'playwright';
import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import { parse } from 'csv-parse/sync';
import path from 'path';

const REPORTS_DIR = path.join(process.cwd(), 'reports');
fs.mkdirSync(REPORTS_DIR, { recursive: true });

// ---- CLI Flag Parser (--url, --prompt, --csv, --data, --headless) ----
function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    }
  }
  return args;
}

const cli = parseArgs(process.argv.slice(2));

const TARGET_URL = cli.url || process.env.TARGET_URL || '';
const PROMPT_TEXT = typeof cli.prompt === 'string' ? cli.prompt.trim() : '';
const CSV_PATH = cli.csv || process.env.CSV_PATH || './test-cases.csv';
const TEST_DATA_PATH = cli.data || process.env.TEST_DATA_PATH || '';
const HEADLESS = cli.headless === true || process.env.HEADLESS === 'true';

const THINKING_MODEL = process.env.GEMINI_THINKING_MODEL || 'gemini-3.5-flash-lite';
const THINKING_LEVEL = (process.env.GEMINI_THINKING_LEVEL || 'minimal').toLowerCase();
const EXECUTION_MODEL = process.env.GEMINI_EXECUTION_MODEL || 'gemini-3.8-flash';
const EXECUTION_LEVEL = (process.env.GEMINI_EXECUTION_LEVEL || 'medium').toLowerCase();

if (!process.env.GEMINI_API_KEY) {
  console.error('Missing GEMINI_API_KEY in .env or environment.');
  process.exit(1);
}

// Require --url only when running a CSV suite; --prompt can be a question or off-topic check
if (!PROMPT_TEXT && !TARGET_URL) {
  console.error(
    'Missing target URL.\nUsage:\n  CSV mode:    node runner.js --url https://example.com [--csv ./test-cases.csv] [--data ./test-data.json] [--headless]\n  Prompt mode: node runner.js --prompt "Your prompt" [--url https://example.com] [--data ./test-data.json]'
  );
  process.exit(1);
}

if (!PROMPT_TEXT && !fs.existsSync(CSV_PATH)) {
  console.error(`Test case CSV not found at: ${CSV_PATH}`);
  process.exit(1);
}

// Load optional global test data JSON (credentials, inputs, etc.)
let globalTestData = {};
if (TEST_DATA_PATH) {
  if (!fs.existsSync(TEST_DATA_PATH)) {
    console.error(`Test data file not found at: ${TEST_DATA_PATH}`);
    process.exit(1);
  }
  globalTestData = JSON.parse(fs.readFileSync(TEST_DATA_PATH, 'utf8'));
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Parse numbered steps (e.g., "1. ...", "2.1 ...") while skipping header-only lines like "2. Try:"
function parseTestSteps(stepsRaw) {
  if (!stepsRaw) return [];
  const lines = String(stepsRaw)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const expanded = [];
  for (const line of lines) {
    if (/^\d+\.\s*try:\s*$/i.test(line)) continue;
    expanded.push(line.replace(/^\d+(\.\d+)*\.\s*/, '').trim());
  }
  return expanded.filter(Boolean);
}

function csvEscape(val) {
  const str = String(val ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

// Merge global test-data.json with optional per-row "Test Data" column
function resolveTestData(row) {
  const rowDataRaw = (row['Test Data'] || '').trim();
  const merged = { ...globalTestData };
  if (rowDataRaw) {
    try {
      Object.assign(merged, JSON.parse(rowDataRaw));
    } catch {
      merged._rowTestData = rowDataRaw;
    }
  }
  return merged;
}

// Collect visible page state + captured JS dialogs
async function getPageSnapshot(page, dialogs) {
  const title = await page.title().catch(() => '');
  const url = page.url();
  const aria = await page.locator('body').ariaSnapshot().catch(() => '');
  const alertText = dialogs.length > 0 ? dialogs.join(' | ') : 'None';
  return `URL: ${url}\nTitle: ${title}\nRecent Alert Dialogs: ${alertText}\nARIA Snapshot:\n${aria.slice(0, 12000)}`;
}

async function generateWithRetry(params, maxRetries = 3, timeoutMs = 30000) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`  Calling ${params.model} (attempt ${attempt}/${maxRetries})...`);
      return await Promise.race([
        ai.models.generateContent(params),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs)
        )
      ]);
    } catch (err) {
      const msg = String(err?.message || '');
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('429') ||
        msg.includes('Timeout');
      if (!isTransient || attempt === maxRetries) throw err;
      const delayMs = 1500 * Math.pow(2, attempt - 1);
      console.log(`  Transient error (${attempt}/${maxRetries}), retrying in ${delayMs}ms...`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

// Phase 1: Thinking Model classifies intent ("test_scenario" | "about_agent" | "off_topic") and plans valid tests
async function generateTestPlan({ tcid, title, precondition, steps, expectedResult, testData, rawPrompt }) {
  const response = await generateWithRetry({
    model: THINKING_MODEL,
    contents: `
Target URL: ${TARGET_URL || 'Not provided'}
TCID: ${tcid}
Title: ${title}
Precondition: ${precondition || 'None'}
Raw Prompt (if ad-hoc): ${rawPrompt || 'None'}
Test Data: ${Object.keys(testData).length > 0 ? JSON.stringify(testData) : 'None provided'}
Steps:
${steps.length > 0 ? steps.map((s, i) => `${i + 1}. ${s}`).join('\n') : 'None provided'}
Expected Result: ${expectedResult || 'Not provided'}

Classify the request into EXACTLY ONE intent:
- "about_agent": The user is asking what this agent/tool is, how it works, or what it can do (e.g., "What are you?", "What are you capable of?").
- "off_topic": Anything unrelated to software/web QA testing (e.g., fashion advice, wedding shoes, recipes, general chat).
- "test_scenario": A legitimate software/web QA testing scenario.

Return ONLY valid JSON:
{
  "intent": "test_scenario" | "about_agent" | "off_topic",
  "reply": "empty string if test_scenario; brief explanation if off_topic or about_agent",
  "reasoning": "concise step-by-step execution strategy strictly following the test case/prompt and test data (empty unless test_scenario)",
  "watchFor": "exact text, alert, URL change, or UI state required to pass (empty unless test_scenario)"
}
`.trim(),
    config: {
      systemInstruction: `You are the Thinking Model for a dual-model QA test runner.
If intent is "about_agent", explain briefly that you are an automated web QA testing agent using a Thinking Model (${THINKING_MODEL}, ${THINKING_LEVEL}) to plan/validate intent and an Execution Model (${EXECUTION_MODEL}, ${EXECUTION_LEVEL}) to drive a fresh Playwright browser session, follow test sheets/prompts strictly, stop immediately on the first failed step, and generate JSON/CSV test summaries.
For "test_scenario", do NOT invent steps, credentials, or assumptions beyond the provided input and Test Data.`,
      responseMimeType: 'application/json',
      temperature: 0,
      thinkingConfig: { thinkingLevel: THINKING_LEVEL }
    }
  });
  return JSON.parse(response.text.trim());
}

// Phase 2: Execution Model runs one step at a time in Playwright
async function executeStepStrictly(
  page,
  { precondition, step, expectedResult, isLastStep, dialogs, testData, reasoning, watchFor }
) {
  const snapshot = await getPageSnapshot(page, dialogs);

  const systemInstruction = `
You are the Execution Model for a strict QA test runner controlling Playwright.
Follow ONLY the given precondition, step, Test Data, Thinking Reasoning, and Expected Result.
Do NOT invent steps, fabricate credentials not present in Test Data, or assume outcomes not visible in the page snapshot or Recent Alert Dialogs.
Return ONLY valid JSON matching this schema:
{
  "action": "click" | "fill" | "goto" | "press" | "refresh" | "verify_only" | "fail",
  "role": "button" | "link" | "textbox" | "combobox" | "checkbox" | "heading" | "none",
  "name": "exact accessible name or label text if using role",
  "selector": "CSS selector fallback if role/name is not suitable, else empty string",
  "value": "text to type for fill, URL for goto, or key for press (e.g. Enter)",
  "passed": true | false,
  "reason": "concrete explanation referencing what was observed on the page or alert dialog"
}
If the required element or test data is missing, or the expected result is not satisfied, set "action": "fail" and "passed": false.
`.trim();

  const prompt = `
Target URL: ${TARGET_URL}
Precondition: ${precondition || 'None specified'}
Test Data: ${Object.keys(testData).length > 0 ? JSON.stringify(testData) : 'None provided'}
Thinking Reasoning: ${reasoning}
What to Watch For: ${watchFor}
Current Step: ${step}
Expected Result (check strictly${isLastStep ? ' - final step' : ''}): ${expectedResult}

Current Page State:
${snapshot}
`.trim();

  let plan;
  try {
    const response = await generateWithRetry({
      model: EXECUTION_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        temperature: 0,
        thinkingConfig: { thinkingLevel: EXECUTION_LEVEL }
      }
    });
    plan = JSON.parse(response.text.trim());
  } catch (err) {
    return { passed: false, action: 'error', reason: `Gemini execution error: ${err.message}` };
  }

  if (plan.action === 'fail' || plan.passed === false) {
    return { passed: false, action: plan.action, reason: plan.reason || 'Step failed per Execution Model.' };
  }

  const getTarget = () => {
    if (plan.role && plan.role !== 'none' && plan.name) {
      return page.getByRole(plan.role, { name: plan.name }).first();
    }
    if (plan.selector) {
      return page.locator(plan.selector).first();
    }
    return null;
  };

  try {
    if (plan.action === 'goto' && plan.value) {
      await page.goto(plan.value, { waitUntil: 'domcontentloaded', timeout: 15000 });
    } else if (plan.action === 'refresh') {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
    } else if (plan.action === 'click') {
      const target = getTarget();
      if (!target) return { passed: false, action: 'click', reason: 'No valid locator returned for click.' };
      await target.click({ timeout: 10000 });
    } else if (plan.action === 'fill') {
      const target = getTarget();
      if (!target) return { passed: false, action: 'fill', reason: 'No valid locator returned for fill.' };
      await target.fill(plan.value ?? '', { timeout: 10000 });
    } else if (plan.action === 'press' && plan.value) {
      await page.keyboard.press(plan.value);
    } else if (plan.action !== 'verify_only') {
      return { passed: false, action: plan.action, reason: `Unsupported action returned: ${plan.action}` };
    }

    await page.waitForTimeout(800);

    // Final strict Expected Result verification
    if (isLastStep && expectedResult) {
      const afterSnapshot = await getPageSnapshot(page, dialogs);
      const verifyRes = await generateWithRetry({
        model: EXECUTION_MODEL,
        contents: `Expected Result: ${expectedResult}\nWatch For: ${watchFor}\n\nPage State After Final Step:\n${afterSnapshot}\n\nReturn JSON only: { "passed": true|false, "reason": "what matched or failed" }`,
        config: {
          systemInstruction:
            'Verify strictly whether the page state or Recent Alert Dialogs satisfy the Expected Result. Do not assume anything not visible in the snapshot.',
          responseMimeType: 'application/json',
          temperature: 0,
          thinkingConfig: { thinkingLevel: EXECUTION_LEVEL }
        }
      });
      const verdict = JSON.parse(verifyRes.text.trim());
      return { passed: Boolean(verdict.passed), action: plan.action, reason: verdict.reason };
    }

    return { passed: true, action: plan.action, reason: plan.reason };
  } catch (err) {
    return { passed: false, action: plan.action, reason: `Playwright error: ${err.message}` };
  }
}

async function runTestSuite() {
  let cases = [];
  if (PROMPT_TEXT) {
    cases = [
      {
        TCID: 'PROMPT-1',
        'Test Title - Description': 'Ad-hoc user prompt',
        Precondition: '',
        'Test Steps': PROMPT_TEXT,
        'Expected Result': 'As specified in the prompt',
        _rawPrompt: PROMPT_TEXT
      }
    ];
  } else {
    const raw = fs.readFileSync(CSV_PATH, 'utf8');
    const rows = parse(raw, {
      columns: true,
      skip_empty_lines: true,
      trim: true
    });
    cases = rows.filter(
      (row) => (row['TCID'] || '').trim() !== '' && (row['Test Steps'] || '').trim() !== ''
    );
  }

  // Lazy-launch Chromium only after a valid test scenario passes intent check
  let browser = null;
  const timestamp = Date.now();
  const summary = {
    targetUrl: TARGET_URL,
    csvPath: PROMPT_TEXT ? 'ad-hoc-prompt' : CSV_PATH,
    thinkingModel: `${THINKING_MODEL} (${THINKING_LEVEL})`,
    executionModel: `${EXECUTION_MODEL} (${EXECUTION_LEVEL})`,
    executedAt: new Date().toISOString(),
    total: cases.length,
    passed: 0,
    failed: 0,
    skipped: 0,
    results: []
  };

  for (const tc of cases) {
    const tcid = tc['TCID'].trim();
    const title = (tc['Test Title - Description'] || '').trim();
    const precondition = (tc['Precondition'] || '').trim();
    const stepsRaw = tc['Test Steps'];
    const expectedResult = (tc['Expected Result'] || '').trim();
    const testData = resolveTestData(tc);
    const steps = parseTestSteps(stepsRaw);

    // Phase 1: Intent check & strict execution plan (no browser launched yet)
    console.log(`\n[${tcid}] Thinking & Intent Check (${THINKING_MODEL})...`);
    let testPlan;
    try {
      testPlan = await generateTestPlan({
        tcid,
        title,
        precondition,
        steps,
        expectedResult,
        testData,
        rawPrompt: tc._rawPrompt || ''
      });
    } catch (err) {
      summary.failed++;
      summary.results.push({
        TCID: tcid,
        'Test Title - Description': title,
        Precondition: precondition,
        'Test Steps': stepsRaw,
        'Expected Result': expectedResult,
        'Actual Result': `Thinking Model error: ${err.message}`,
        'Run Status': 'Failed',
        Remarks: 'Stopped before browser launch',
        intent: null,
        thinkingReasoning: '',
        watchFor: '',
        failedStep: null,
        dialogs: [],
        stepLog: []
      });
      continue;
    }

    if (testPlan.intent === 'about_agent') {
      const reply =
        testPlan.reply ||
        `I am an automated web QA testing agent powered by a dual-model pipeline (${THINKING_MODEL} for planning, ${EXECUTION_MODEL} for Playwright execution). Provide a target URL, test steps, and expected result (or a CSV sheet) to run a test.`;
      console.log(`\n[Agent Info]: ${reply}`);
      summary.skipped++;
      summary.results.push({
        TCID: tcid,
        'Test Title - Description': title,
        Precondition: precondition,
        'Test Steps': stepsRaw,
        'Expected Result': expectedResult,
        'Actual Result': reply,
        'Run Status': 'Info',
        Remarks: 'Answered capability question - no browser launched.',
        intent: 'about_agent',
        thinkingReasoning: '',
        watchFor: '',
        failedStep: null,
        dialogs: [],
        stepLog: []
      });
      continue;
    }

    if (testPlan.intent === 'off_topic') {
      const reason = testPlan.reply || 'Off-topic prompt: not a software test scenario.';
      console.log(`  -> REJECTED (no browser launched): ${reason}`);
      summary.skipped++;
      summary.results.push({
        TCID: tcid,
        'Test Title - Description': title,
        Precondition: precondition,
        'Test Steps': stepsRaw,
        'Expected Result': expectedResult,
        'Actual Result': `Rejected: ${reason}`,
        'Run Status': 'Rejected',
        Remarks: 'Skipped - not a test scenario. Provide a target URL, steps, and expected result.',
        intent: 'off_topic',
        thinkingReasoning: '',
        watchFor: '',
        failedStep: null,
        dialogs: [],
        stepLog: []
      });
      continue;
    }

    // Guard: if a user passed a real test prompt without --url, stop before launching Playwright
    if (!TARGET_URL) {
      const msg = 'Valid test scenario detected, but missing --url. Re-run with --url <target-url>.';
      console.log(`  -> NEEDS URL: ${msg}`);
      summary.skipped++;
      summary.results.push({
        TCID: tcid,
        'Test Title - Description': title,
        Precondition: precondition,
        'Test Steps': stepsRaw,
        'Expected Result': expectedResult,
        'Actual Result': msg,
        'Run Status': 'Needs Input',
        Remarks: msg,
        intent: 'test_scenario',
        thinkingReasoning: testPlan.reasoning || '',
        watchFor: testPlan.watchFor || '',
        failedStep: null,
        dialogs: [],
        stepLog: []
      });
      continue;
    }

    // Launch browser only when the first valid test scenario is encountered
    if (!browser) {
      browser = await chromium.launch({ headless: HEADLESS });
    }

    // Fresh, isolated browser context per test case
    const context = await browser.newContext();
    const page = await context.newPage();

    const dialogs = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.accept();
    });

    const result = {
      TCID: tcid,
      'Test Title - Description': title,
      Precondition: precondition,
      'Test Steps': stepsRaw,
      'Expected Result': expectedResult,
      'Actual Result': '',
      'Run Status': 'Pass',
      Remarks: '',
      intent: 'test_scenario',
      thinkingReasoning: testPlan.reasoning || '',
      watchFor: testPlan.watchFor || '',
      failedStep: null,
      dialogs,
      stepLog: []
    };

    try {
      await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
      console.log(`  Plan: ${result.thinkingReasoning}`);

      // Phase 2: Execution Model runs each step sequentially
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const isLastStep = i === steps.length - 1;
        console.log(`[${tcid}] Step ${i + 1}/${steps.length}: ${step}`);

        const outcome = await executeStepStrictly(page, {
          precondition,
          step,
          expectedResult,
          isLastStep,
          dialogs,
          testData,
          reasoning: result.thinkingReasoning,
          watchFor: result.watchFor
        });

        result.stepLog.push({ stepNumber: i + 1, step, ...outcome });

        // Stop immediately on the first failed step and mark Failed
        if (!outcome.passed) {
          result['Run Status'] = 'Failed';
          result.failedStep = step;
          result['Actual Result'] = outcome.reason;
          result.Remarks = `Stopped at step ${i + 1}: ${step}`;
          console.log(`  -> FAILED: ${outcome.reason}`);
          break;
        }
        console.log(`  -> OK (${outcome.action}): ${outcome.reason}`);
      }

      if (result['Run Status'] === 'Pass' && result.stepLog.length > 0) {
        result['Actual Result'] = result.stepLog[result.stepLog.length - 1].reason;
      }
    } catch (err) {
      result['Run Status'] = 'Failed';
      result['Actual Result'] = err.message;
      result.Remarks = 'Stopped due to runtime error';
    } finally {
      await context.close();
    }

    if (result['Run Status'] === 'Pass') summary.passed++;
    else summary.failed++;

    summary.results.push(result);
  }

  if (browser) {
    await browser.close();
  }

  const jsonFile = path.join(REPORTS_DIR, `test-summary-${timestamp}.json`);
  fs.writeFileSync(jsonFile, JSON.stringify(summary, null, 2));

  const headers = [
    'TCID',
    'Test Title - Description',
    'Precondition',
    'Test Steps',
    'Expected Result',
    'Actual Result',
    'Run Status',
    'Remarks'
  ];
  const csvLines = [
    headers.map(csvEscape).join(','),
    ...summary.results.map((r) => headers.map((h) => csvEscape(r[h])).join(','))
  ];
  const csvFile = path.join(REPORTS_DIR, `test-results-${timestamp}.csv`);
  fs.writeFileSync(csvFile, csvLines.join('\n'), 'utf8');

  console.log(
    `\nFinished. Passed: ${summary.passed}/${summary.total}, Failed: ${summary.failed}/${summary.total}, Rejected/Skipped: ${summary.skipped}/${summary.total}`
  );
  console.log(`JSON summary saved to ${jsonFile}`);
  console.log(`CSV results saved to ${csvFile}`);
}

runTestSuite();
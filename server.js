import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';

const app = express();
const PORT = process.env.PORT || 3001;
const DATA_FILE = path.join(process.cwd(), 'sentinai-data.json');
const ALLOWED_MODULES = new Set(['testCases', 'testSuites', 'automations']);

// Allow requests from local files, localhost, or your Vercel deployment
app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Track the active run so concurrent requests don't collide on browser windows
let isRunning = false;

function readDataStore() {
  if (!fs.existsSync(DATA_FILE)) {
    const initial = { testCases: [], testSuites: [], automations: [] };
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  return {
    testCases: Array.isArray(parsed.testCases) ? parsed.testCases : [],
    testSuites: Array.isArray(parsed.testSuites) ? parsed.testSuites : [],
    automations: Array.isArray(parsed.automations) ? parsed.automations : [],
    ...parsed
  };
}

function writeDataStore(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function validateModule(req, res) {
  const { module } = req.params;
  if (!ALLOWED_MODULES.has(module)) {
    res.status(400).json({ error: `Invalid module "${module}". Use testCases, testSuites, or automations.` });
    return null;
  }
  return module;
}

// Health check so the frontend can show "Runner Connected / Offline"
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    busy: isRunning,
    thinkingModel: process.env.GEMINI_THINKING_MODEL || 'gemini-3.5-flash-lite',
    executionModel: process.env.GEMINI_EXECUTION_MODEL || 'gemini-3.8-flash'
  });
});

// List previously generated summary files (newest first)
app.get('/api/summaries', (req, res) => {
  const files = fs
    .readdirSync('.')
    .filter((f) => /^test-summary-\d+\.json$/.test(f))
    .sort()
    .reverse()
    .map((file) => {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      return {
        file,
        targetUrl: data.targetUrl,
        executedAt: data.executedAt,
        total: data.total,
        passed: data.passed,
        failed: data.failed,
        skipped: data.skipped || 0
      };
    });

  res.json({ summaries: files });
});

// Read a specific summary JSON
app.get('/api/summaries/:file', (req, res) => {
  const fileName = path.basename(req.params.file); // prevent path traversal
  if (!/^test-summary-\d+\.json$/.test(fileName) || !fs.existsSync(fileName)) {
    return res.status(404).json({ error: 'Summary file not found.' });
  }
  const data = JSON.parse(fs.readFileSync(fileName, 'utf8'));
  res.json(data);
});

// Trigger runner.js with either a prompt or raw CSV text
app.post('/api/run', (req, res) => {
  if (isRunning) {
    return res.status(409).json({ error: 'A test run is already in progress. Wait for it to finish.' });
  }

  const { url = '', prompt = '', csvContent = '', testData = null, headless = false } = req.body || {};

  if (!prompt.trim() && !csvContent.trim()) {
    return res.status(400).json({ error: 'Provide either "prompt" or "csvContent".' });
  }

  const tempFiles = [];
  const args = ['runner.js'];

  if (url.trim()) args.push('--url', url.trim());
  if (headless) args.push('--headless');

  if (prompt.trim()) {
    args.push('--prompt', prompt.trim());
  } else if (csvContent.trim()) {
    const tmpCsv = path.join(os.tmpdir(), `sentinai-${Date.now()}.csv`);
    fs.writeFileSync(tmpCsv, csvContent, 'utf8');
    tempFiles.push(tmpCsv);
    args.push('--csv', tmpCsv);
  }

  if (testData && typeof testData === 'object' && Object.keys(testData).length > 0) {
    const tmpData = path.join(os.tmpdir(), `sentinai-data-${Date.now()}.json`);
    fs.writeFileSync(tmpData, JSON.stringify(testData, null, 2), 'utf8');
    tempFiles.push(tmpData);
    args.push('--data', tmpData);
  }

  isRunning = true;
  const startedAt = Date.now();
  let stdout = '';
  let stderr = '';

  const child = spawn(process.execPath, args, { cwd: process.cwd() });

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString();
    stdout += text;
    process.stdout.write(text);
  });

  child.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    stderr += text;
    process.stderr.write(text);
  });

  child.on('close', (code) => {
    isRunning = false;

    // Clean up temporary CSV / test-data files
    for (const f of tempFiles) {
      try {
        fs.unlinkSync(f);
      } catch {
        // ignore cleanup errors
      }
    }

    // Locate the summary JSON generated during this run
    const latestSummaryFile = fs
      .readdirSync('.')
      .filter((f) => /^test-summary-\d+\.json$/.test(f))
      .map((f) => ({ f, ts: Number(f.match(/(\d+)/)[1]) }))
      .filter((item) => item.ts >= startedAt - 2000)
      .sort((a, b) => b.ts - a.ts)[0]?.f;

    let summary = null;
    if (latestSummaryFile && fs.existsSync(latestSummaryFile)) {
      summary = JSON.parse(fs.readFileSync(latestSummaryFile, 'utf8'));
    }

    if (code !== 0 && !summary) {
      return res.status(500).json({
        ok: false,
        exitCode: code,
        error: stderr.trim() || stdout.trim() || 'Runner exited with an error.'
      });
    }

    res.json({
      ok: true,
      exitCode: code,
      summaryFile: latestSummaryFile || null,
      summary,
      logs: stdout.trim()
    });
  });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`SentinAI local runner API listening on http://localhost:${PORT}`);
});

// READ all items in a module
app.get('/api/modules/:module', (req, res) => {
  const module = validateModule(req, res);
  if (!module) return;

  const store = readDataStore();
  res.json({ module, items: store[module] });
});

// READ a single item by ID
app.get('/api/modules/:module/:id', (req, res) => {
  const module = validateModule(req, res);
  if (!module) return;

  const store = readDataStore();
  const item = store[module].find((entry) => String(entry.id) === String(req.params.id));
  if (!item) return res.status(404).json({ error: 'Item not found.' });

  res.json({ module, item });
});

// CREATE a new item
app.post('/api/modules/:module', (req, res) => {
  const module = validateModule(req, res);
  if (!module) return;

  const store = readDataStore();
  const now = new Date().toISOString();
  const newItem = {
    ...req.body,
    id: req.body?.id || `${module}-${Date.now()}`,
    createdAt: req.body?.createdAt || now,
    updatedAt: now
  };

  store[module].push(newItem);
  writeDataStore(store);
  res.status(201).json({ ok: true, module, item: newItem });
});

// EDIT (update) an existing item by ID
app.put('/api/modules/:module/:id', (req, res) => {
  const module = validateModule(req, res);
  if (!module) return;

  const store = readDataStore();
  const index = store[module].findIndex((entry) => String(entry.id) === String(req.params.id));
  if (index === -1) return res.status(404).json({ error: 'Item not found.' });

  const updatedItem = {
    ...store[module][index],
    ...req.body,
    id: store[module][index].id, // preserve original ID
    updatedAt: new Date().toISOString()
  };

  store[module][index] = updatedItem;
  writeDataStore(store);
  res.json({ ok: true, module, item: updatedItem });
});

// DELETE an item by ID
app.delete('/api/modules/:module/:id', (req, res) => {
  const module = validateModule(req, res);
  if (!module) return;

  const store = readDataStore();
  const before = store[module].length;
  store[module] = store[module].filter((entry) => String(entry.id) !== String(req.params.id));

  if (store[module].length === before) {
    return res.status(404).json({ error: 'Item not found.' });
  }

  writeDataStore(store);
  res.json({ ok: true, module, deletedId: req.params.id });
});

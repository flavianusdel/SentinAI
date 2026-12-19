import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';

const app = express();
const PORT = process.env.PORT || 3001;

// Allow requests from local files, localhost, or your Vercel deployment
app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Track the active run so concurrent requests don't collide on browser windows
let isRunning = false;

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

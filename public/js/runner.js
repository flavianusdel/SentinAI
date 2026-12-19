import { api } from './api.js';

export function initRunner() {
  const badge = document.getElementById('runner-status-badge');
  const urlInput = document.getElementById('runner-url-input');
  const promptInput = document.getElementById('runner-prompt-input');
  const runBtn = document.getElementById('runner-run-btn');
  const refreshBtn = document.getElementById('runner-refresh-btn');
  const reportSelect = document.getElementById('runner-report-select');
  const outputEl = document.getElementById('runner-output');

  function renderSummary(summary, label) {
    if (!summary) {
      outputEl.textContent = 'No summary data found.';
      return;
    }
    const lines = [
      `${label || 'Report'} | ${summary.executedAt || ''}`,
      `Target: ${summary.targetUrl || 'N/A'}`,
      `Passed: ${summary.passed}/${summary.total} | Failed: ${summary.failed}/${summary.total} | Skipped: ${summary.skipped || 0}`,
      ''
    ];
    for (const r of summary.results || []) {
      lines.push(`[${r.TCID}] ${r['Run Status']} - ${r['Test Steps']}`);
      if (r.thinkingReasoning) lines.push(`  Plan: ${r.thinkingReasoning}`);
      if (r['Actual Result']) lines.push(`  Actual: ${r['Actual Result']}`);
      lines.push('');
    }
    outputEl.textContent = lines.join('\n').trim();
  }

  async function checkHealth() {
    try {
      const data = await api.health();
      badge.textContent = data.busy ? 'Runner Busy' : 'Runner Connected';
      badge.className = data.busy
        ? 'text-xs px-2 py-0.5 rounded bg-amber-600/30 text-amber-200'
        : 'text-xs px-2 py-0.5 rounded bg-emerald-600/30 text-emerald-200';
    } catch {
      badge.textContent = 'Server Offline';
      badge.className = 'text-xs px-2 py-0.5 rounded bg-rose-600/30 text-rose-200';
    }
  }

  async function loadReports() {
    try {
      const { summaries = [] } = await api.listSummaries();
      reportSelect.innerHTML = '';
      if (summaries.length === 0) {
        reportSelect.innerHTML = '<option value="">No reports yet</option>';
        outputEl.textContent = 'No reports generated yet.';
        return;
      }
      for (const item of summaries) {
        const opt = document.createElement('option');
        opt.value = item.file;
        opt.textContent = `${item.file} (${item.passed}/${item.total} passed)`;
        reportSelect.appendChild(opt);
      }
      const latest = await api.getSummary(summaries[0].file);
      renderSummary(latest, summaries[0].file);
    } catch (err) {
      outputEl.textContent = `Could not load reports: ${err.message}`;
    }
  }

  runBtn.addEventListener('click', async () => {
    const url = urlInput.value.trim();
    const prompt = promptInput.value.trim();
    if (!prompt) {
      outputEl.textContent = 'Enter a test prompt first.';
      return;
    }
    runBtn.disabled = true;
    outputEl.textContent = 'Running Playwright test via server.js...';
    try {
      const payload = await api.runTest({ url, prompt });
      await loadReports();
      renderSummary(payload.summary, payload.summaryFile);
    } catch (err) {
      outputEl.textContent = `Run failed: ${err.message}`;
    } finally {
      runBtn.disabled = false;
      checkHealth();
    }
  });

  refreshBtn.addEventListener('click', () => {
    checkHealth();
    loadReports();
  });

  reportSelect.addEventListener('change', async (e) => {
    if (!e.target.value) return;
    try {
      const summary = await api.getSummary(e.target.value);
      renderSummary(summary, e.target.value);
    } catch (err) {
      outputEl.textContent = `Failed to load report: ${err.message}`;
    }
  });

  checkHealth();
  loadReports();
}
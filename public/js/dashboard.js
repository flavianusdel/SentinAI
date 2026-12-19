import { escapeHtml, formatDate, statusBadge } from './utils.js';

let trendChartInstance = null;
let suiteChartInstance = null;

export function renderDashboard(state) {
  const totalPassed = state.summaries.reduce((acc, s) => acc + (s.passed || 0), 0);
  const totalChecks = state.summaries.reduce((acc, s) => acc + (s.total || 0), 0);
  const passRate = totalChecks ? Math.round((totalPassed / totalChecks) * 100) : 0;
  const activeJobs = state.automations.filter((a) => a.active !== false).length;

  document.getElementById('kpi-total-cases').textContent = state.testCases.length;
  document.getElementById('kpi-total-runs-label').innerHTML =
    `<i data-lucide="activity" class="w-3 h-3"></i> ${state.summaries.length} reports`;
  document.getElementById('kpi-total-suites').textContent = state.suites.length;
  document.getElementById('kpi-pass-rate').textContent = `${passRate}%`;
  document.getElementById('kpi-pass-bar').style.width = `${passRate}%`;
  document.getElementById('kpi-pass-status').textContent =
    passRate >= 80 ? 'Healthy' : totalChecks ? 'Needs review' : 'No runs';
  document.getElementById('kpi-active-jobs').textContent = activeJobs;
  document.getElementById('kpi-total-jobs').textContent = state.automations.length;

  const tbody = document.getElementById('dashboard-recent-runs');
  if (!state.summaries.length) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="px-5 py-8 text-center text-slate-400">No reports in reports/ yet. Run a scenario in Agent Task!</td></tr>';
  } else {
    tbody.innerHTML = state.summaries.slice(0, 6).map((s) => `
      <tr onclick="navigate('agent'); inspectReportFile('${escapeHtml(s.file)}');" class="hover:bg-slate-50/80 cursor-pointer transition-colors">
        <td class="px-5 py-3">
          <div class="font-semibold text-slate-800">${escapeHtml(s.targetUrl || 'Ad-hoc prompt')}</div>
          <div class="text-[10px] font-mono text-slate-500">${escapeHtml(s.file)}</div>
        </td>
        <td class="px-4 py-3 font-mono text-[10px] text-slate-600">
          ${escapeHtml(state.settings.thinkingModel)} &rarr; ${escapeHtml(state.settings.execModel)}
        </td>
        <td class="px-4 py-3">${statusBadge(s.failed > 0 ? 'failed' : 'passed')}</td>
        <td class="px-4 py-3 font-mono text-slate-600">${s.passed}/${s.total} passed</td>
        <td class="px-5 py-3 text-right text-slate-400">${escapeHtml(formatDate(s.executedAt))}</td>
      </tr>
    `).join('');
  }

  renderCharts(state);
  window.lucide?.createIcons();
}

function renderCharts(state) {
  const recent = [...state.summaries].slice(0, 7).reverse();
  const labels = recent.length ? recent.map((_, i) => `Run ${i + 1}`) : ['No Runs'];
  const passedData = recent.length ? recent.map((s) => s.passed || 0) : [0];
  const failedData = recent.length ? recent.map((s) => s.failed || 0) : [0];

  const trendCtx = document.getElementById('trendChart').getContext('2d');
  if (trendChartInstance) trendChartInstance.destroy();
  trendChartInstance = new window.Chart(trendCtx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Passed',
          data: passedData,
          borderColor: '#10b981',
          backgroundColor: 'rgba(16, 185, 129, 0.1)',
          fill: true,
          tension: 0.35,
          borderWidth: 2
        },
        {
          label: 'Failed',
          data: failedData,
          borderColor: '#f43f5e',
          backgroundColor: 'rgba(244, 63, 94, 0.08)',
          fill: true,
          tension: 0.35,
          borderWidth: 2
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } },
      scales: { y: { beginAtZero: true, ticks: { stepSize: 1 }, grid: { color: '#f1f5f9' } }, x: { grid: { display: false } } }
    }
  });

  const suiteCtx = document.getElementById('suiteChart').getContext('2d');
  if (suiteChartInstance) suiteChartInstance.destroy();
  const suiteNames = state.suites.map((s) => s.name || s.title || 'Suite');
  const suiteCounts = state.suites.map((s) => (Array.isArray(s.caseIds) ? s.caseIds.length : 1) || 1);
  suiteChartInstance = new window.Chart(suiteCtx, {
    type: 'doughnut',
    data: {
      labels: suiteNames.length ? suiteNames : ['No Suites'],
      datasets: [{
        data: suiteCounts.length ? suiteCounts : [1],
        backgroundColor: ['#6366f1', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4'],
        borderWidth: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '68%',
      plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } }
    }
  });
}
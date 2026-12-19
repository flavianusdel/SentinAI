import { api } from './api.js';
import { escapeHtml, escapeAttr, formatDate, statusBadge, showToast } from './utils.js';
import { renderDashboard } from './dashboard.js';

const SETTINGS_KEY = 'sentinai_ui_settings_v1';
const AVAILABLE_MODELS = {
  gemini: [
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite' },
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
    { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash' }
  ],
  claude: [
    { id: 'claude-3.7-sonnet', name: 'Claude 3.7 Sonnet' },
    { id: 'claude-3.5-haiku', name: 'Claude 3.5 Haiku' }
  ],
  gpt: [
    { id: 'gpt-4o', name: 'GPT-4o' },
    { id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini' }
  ]
};

const state = {
  settings: (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return {
        thinkingModel: saved.thinkingModel || 'Gemini 3.5 Flash-Lite',
        thinkingEffort: saved.thinkingEffort || 'Minimal',
        execModel: saved.execModel || 'Gemini 3.8 Flash',
        execEffort: saved.execEffort || 'Medium'
      };
    } catch {
      return {
        thinkingModel: 'Gemini 3.5 Flash-Lite',
        thinkingEffort: 'Minimal',
        execModel: 'Gemini 3.8 Flash',
        execEffort: 'Medium'
      };
    }
  })(),
  testCases: [],
  suites: [],
  automations: [],
  summaries: []
};

let currentView = 'dashboard';
let currentTestTab = 'cases';
let editingCaseId = null;
let editingSuiteId = null;
let editingAutoId = null;
let latestGeneratedCase = null;

async function checkServerHealth() {
  const dot = document.getElementById('server-status-dot');
  const label = document.getElementById('server-status-label');
  const perf = document.getElementById('perf-runner-state');
  try {
    const health = await api.health();
    dot.className = health.busy
      ? 'w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse-dot'
      : 'w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse-dot';
    label.textContent = health.busy ? 'Runner Busy' : 'Runner Online';
    perf.innerHTML = `<span class="w-1.5 h-1.5 rounded-full ${health.busy ? 'bg-amber-500' : 'bg-emerald-500'}"></span> ${health.busy ? 'Busy' : 'Connected'}`;
    if (health.thinkingModel) state.settings.thinkingModel = health.thinkingModel;
    if (health.executionModel) state.settings.execModel = health.executionModel;
    updateModelBadges();
  } catch {
    dot.className = 'w-1.5 h-1.5 rounded-full bg-rose-500';
    label.textContent = 'Server Offline';
    perf.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span> Offline';
  }
}

async function refreshAllFromServer() {
  try {
    const [tc, ts, au, sum] = await Promise.all([
      api.listModule('testCases'),
      api.listModule('testSuites'),
      api.listModule('automations'),
      api.listSummaries()
    ]);
    state.testCases = tc.items || [];
    state.suites = ts.items || [];
    state.automations = au.items || [];
    state.summaries = sum.summaries || [];
    document.getElementById('sidebar-cases-count').textContent = state.testCases.length;
    document.getElementById('sidebar-suites-count').textContent = state.suites.length;
    document.getElementById('sidebar-auto-count').textContent = state.automations.length;
    populateReportSelect();
    if (currentView === 'dashboard') renderDashboard(state);
    if (currentView === 'test') renderTestSubtab(currentTestTab);
  } catch (err) {
    showToast(`Server sync error: ${err.message}`, 'error');
  }
}

function populateReportSelect() {
  const sel = document.getElementById('agent-report-select');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">Load past report...</option>' +
    state.summaries.map((s) => `<option value="${escapeHtml(s.file)}">${escapeHtml(s.file)} (${s.passed}/${s.total})</option>`).join('');
  if (current) sel.value = current;
}

function updateModelBadges() {
  const t = `${state.settings.thinkingModel} (${state.settings.thinkingEffort})`;
  const e = `${state.settings.execModel} (${state.settings.execEffort})`;
  document.getElementById('badge-thinking-model').textContent = `Thinking: ${t}`;
  document.getElementById('badge-exec-model').textContent = `Exec: ${e}`;
  document.getElementById('sidebar-model-summary').innerHTML = `Thinking: ${escapeHtml(state.settings.thinkingModel)}<br/>Exec: ${escapeHtml(state.settings.execModel)}`;
  document.getElementById('perf-thinking-name').textContent = state.settings.thinkingModel;
  document.getElementById('perf-thinking-effort').textContent = state.settings.thinkingEffort;
  document.getElementById('perf-exec-name').textContent = state.settings.execModel;
  document.getElementById('perf-exec-effort').textContent = state.settings.execEffort;
  document.getElementById('phase1-model-tag').textContent = `${state.settings.thinkingModel} | ${state.settings.thinkingEffort}`;
  document.getElementById('phase2-model-tag').textContent = `${state.settings.execModel} | ${state.settings.execEffort}`;
}

function navigate(view, subtab = null) {
  currentView = view;
  if (subtab) currentTestTab = subtab;
  document.getElementById('view-dashboard').classList.toggle('hidden', view !== 'dashboard');
  document.getElementById('view-agent').classList.toggle('hidden', view !== 'agent');
  document.getElementById('view-test').classList.toggle('hidden', view !== 'test');

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = btn.dataset.nav === view;
    btn.classList.toggle('bg-indigo-600/20', active);
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('border', active);
    btn.classList.toggle('border-indigo-500/30', active);
  });
  document.querySelectorAll('.subnav-btn').forEach((btn) => {
    const active = view === 'test' && btn.dataset.subnav === currentTestTab;
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('bg-slate-800', active);
  });

  const titles = {
    dashboard: ['Dashboard', 'Dual-model AI execution progress, pass rates & statistics'],
    agent: ['Agent Task', 'Prompt the AI agent to run live Playwright checks'],
    test: ['Test Management', 'Organize, edit, and delete Test Cases, Suites, and Automation']
  };
  document.getElementById('topbar-title').textContent = titles[view][0];
  document.getElementById('topbar-subtitle').textContent = titles[view][1];

  if (view === 'dashboard') renderDashboard(state);
  if (view === 'test') renderTestSubtab(currentTestTab);
  toggleMobileSidebar(false);
  window.lucide?.createIcons();
}

function toggleTestSubmenu() {
  document.getElementById('test-submenu').classList.toggle('hidden');
  document.getElementById('test-submenu-chevron').classList.toggle('-rotate-90');
}

function toggleMobileSidebar(open) {
  document.getElementById('sidebar').classList.toggle('-translate-x-full', !open);
  document.getElementById('sidebar-backdrop').classList.toggle('hidden', !open);
}

function setAgentStatus(label, color) {
  const el = document.getElementById('agent-status-badge');
  const map = {
    slate: 'bg-slate-200 text-slate-600',
    amber: 'bg-amber-100 text-amber-800',
    emerald: 'bg-emerald-100 text-emerald-800',
    rose: 'bg-rose-100 text-rose-800'
  };
  el.className = `text-[10px] font-semibold px-2.5 py-1 rounded-full ${map[color] || map.slate}`;
  el.textContent = label;
}

function resetAgentWorkspace() {
  latestGeneratedCase = null;
  document.getElementById('agent-chat-messages').innerHTML = `
    <div class="flex gap-2.5">
      <div class="w-6 h-6 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center shrink-0"><i data-lucide="bot" class="w-3.5 h-3.5"></i></div>
      <div class="bg-slate-100 text-slate-700 rounded-2xl rounded-tl-xs px-3.5 py-2.5 leading-relaxed">
        Ready to test. Enter a <strong>Target URL</strong> and describe your scenario below to launch a live Playwright run.
      </div>
    </div>`;
  document.getElementById('agent-starter-prompts').classList.remove('hidden');
  document.getElementById('inspector-empty').classList.remove('hidden');
  document.getElementById('phase-thinking-card').classList.add('hidden');
  document.getElementById('phase-exec-card').classList.add('hidden');
  document.getElementById('save-to-cases-btn').disabled = true;
  setAgentStatus('Idle', 'slate');
  window.lucide?.createIcons();
}

function fillStarterPrompt(url, prompt) {
  document.getElementById('agent-url').value = url;
  document.getElementById('agent-input').value = prompt;
  document.getElementById('agent-input').focus();
}

function appendChatMessage(role, html) {
  const box = document.getElementById('agent-chat-messages');
  const div = document.createElement('div');
  div.className = role === 'user' ? 'flex justify-end' : 'flex gap-2.5';
  div.innerHTML = role === 'user'
    ? `<div class="bg-indigo-600 text-white rounded-2xl rounded-tr-xs px-3.5 py-2.5 max-w-[85%] whitespace-pre-wrap leading-relaxed">${html}</div>`
    : `<div class="w-6 h-6 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center shrink-0"><i data-lucide="bot" class="w-3.5 h-3.5"></i></div>
       <div class="bg-slate-100 text-slate-700 rounded-2xl rounded-tl-xs px-3.5 py-2.5 max-w-[85%] leading-relaxed">${html}</div>`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
  window.lucide?.createIcons();
}

function renderInspectorSummary(summary, label = '') {
  document.getElementById('inspector-empty').classList.add('hidden');
  document.getElementById('phase-thinking-card').classList.remove('hidden');
  document.getElementById('phase-exec-card').classList.remove('hidden');

  const first = (summary.results || [])[0] || {};
  document.getElementById('phase1-model-tag').textContent = summary.thinkingModel || state.settings.thinkingModel;
  document.getElementById('phase2-model-tag').textContent = summary.executionModel || state.settings.execModel;
  document.getElementById('phase1-status').textContent = 'Plan Ready';
  document.getElementById('phase1-content').innerHTML = `
    <div><strong class="text-slate-900">Report:</strong> <span class="font-mono">${escapeHtml(label)}</span></div>
    <div><strong class="text-slate-900">Target:</strong> ${escapeHtml(summary.targetUrl || 'N/A')}</div>
    <div class="whitespace-pre-wrap"><strong class="text-slate-900">Plan:</strong> ${escapeHtml(first.thinkingReasoning || 'No reasoning recorded.')}</div>`;

  const stepLog = Array.isArray(first.stepLog) && first.stepLog.length ? first.stepLog : [{
    stepNumber: 1,
    step: first['Test Steps'] || 'Scenario execution',
    passed: first['Run Status'] === 'Pass' || summary.failed === 0,
    reason: first['Actual Result'] || first.Remarks || ''
  }];

  document.getElementById('phase2-steps').innerHTML = stepLog.map((s) => `
    <div class="p-2.5 rounded-lg bg-white border ${s.passed ? 'border-emerald-200' : 'border-rose-200'} flex items-start justify-between gap-3">
      <div>
        <div class="font-semibold text-slate-800">${s.stepNumber || 1}. ${escapeHtml(s.step || '')}</div>
        <div class="text-slate-500 mt-0.5 whitespace-pre-wrap">${escapeHtml(s.reason || '')}</div>
      </div>
      <span class="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${s.passed ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}">${s.passed ? 'PASS' : 'FAIL'}</span>
    </div>`).join('');

  const allPassed = summary.failed === 0 && summary.total > 0;
  document.getElementById('phase2-status').textContent = `${summary.passed}/${summary.total} Passed`;
  setAgentStatus(allPassed ? `Passed (${summary.passed}/${summary.total})` : `Failed (${summary.failed}/${summary.total})`, allPassed ? 'emerald' : 'rose');

  latestGeneratedCase = {
    title: (first['Test Steps'] || summary.targetUrl || 'AI Test Case').slice(0, 60),
    url: summary.targetUrl || '',
    prompt: first['Test Steps'] || '',
    tags: ['ai-generated'],
    status: allPassed ? 'passed' : 'failed',
    thinkingModel: summary.thinkingModel || state.settings.thinkingModel,
    execModel: summary.executionModel || state.settings.execModel,
    plan: first.thinkingReasoning || '',
    steps: stepLog.map((s) => ({ name: s.step || '', status: s.passed ? 'passed' : 'failed', detail: s.reason || '' }))
  };
  document.getElementById('save-to-cases-btn').disabled = false;
  window.lucide?.createIcons();
}

async function handleAgentSubmit(e) {
  e.preventDefault();
  const url = document.getElementById('agent-url').value.trim();
  const promptInput = document.getElementById('agent-input');
  const sendBtn = document.getElementById('agent-send-btn');
  const prompt = promptInput.value.trim();
  if (!prompt) return showToast('Enter a test prompt first.', 'error');

  document.getElementById('agent-starter-prompts').classList.add('hidden');
  appendChatMessage('user', escapeHtml(`${url ? `[${url}]\n` : ''}${prompt}`));
  promptInput.value = '';
  sendBtn.disabled = true;

  document.getElementById('inspector-empty').classList.add('hidden');
  document.getElementById('phase-thinking-card').classList.remove('hidden');
  document.getElementById('phase-exec-card').classList.add('hidden');
  document.getElementById('phase1-status').textContent = 'Running...';
  document.getElementById('phase1-content').innerHTML =
    '<div class="flex items-center gap-2 text-amber-800"><i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Running Playwright test via server.js...</div>';
  setAgentStatus('Running', 'amber');
  window.lucide?.createIcons();

  try {
    const payload = await api.runTest({ url, prompt });
    await refreshAllFromServer();
    if (payload.summary) {
      renderInspectorSummary(payload.summary, payload.summaryFile);
      appendChatMessage('agent', `Run finished: <strong>${payload.summary.passed}/${payload.summary.total} passed</strong>.`);
    }
  } catch (err) {
    document.getElementById('phase1-status').textContent = 'Error';
    document.getElementById('phase1-content').innerHTML = `<div class="text-rose-700 font-mono">${escapeHtml(err.message)}</div>`;
    setAgentStatus('Failed', 'rose');
    appendChatMessage('agent', `Error running test: ${escapeHtml(err.message)}`);
  } finally {
    sendBtn.disabled = false;
    checkServerHealth();
  }
}

async function inspectReportFile(fileName) {
  if (!fileName) return;
  try {
    const summary = await api.getSummary(fileName);
    renderInspectorSummary(summary, fileName);
  } catch (err) {
    showToast(`Could not load report: ${err.message}`, 'error');
  }
}

async function saveAgentTestToCases() {
  if (!latestGeneratedCase) return;
  try {
    await api.createModuleItem('testCases', latestGeneratedCase);
    showToast(`Saved "${latestGeneratedCase.title}" to Test Cases.`, 'success');
    document.getElementById('save-to-cases-btn').disabled = true;
    latestGeneratedCase = null;
    await refreshAllFromServer();
  } catch (err) {
    showToast(`Save failed: ${err.message}`, 'error');
  }
}

function renderTestSubtab(tab) {
  document.querySelectorAll('.test-tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('bg-white', active);
    btn.classList.toggle('text-slate-900', active);
    btn.classList.toggle('shadow-xs', active);
    btn.classList.toggle('text-slate-600', !active);
  });
  document.getElementById('test-tab-cases').classList.toggle('hidden', tab !== 'cases');
  document.getElementById('test-tab-suites').classList.toggle('hidden', tab !== 'suites');
  document.getElementById('test-tab-automation').classList.toggle('hidden', tab !== 'automation');

  const actions = document.getElementById('test-header-actions');
  if (tab === 'cases') {
    actions.innerHTML = '<button onclick="openCaseModal(null)" class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5"><i data-lucide="plus" class="w-3.5 h-3.5"></i> New Case</button>';
    renderTestCases();
  } else if (tab === 'suites') {
    actions.innerHTML = '<button onclick="openSuiteModal(null)" class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5"><i data-lucide="plus" class="w-3.5 h-3.5"></i> New Suite</button>';
    renderTestSuites();
  } else {
    actions.innerHTML = '<button onclick="openAutoModal(null)" class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5"><i data-lucide="plus" class="w-3.5 h-3.5"></i> New Schedule</button>';
    renderAutomation();
  }
  window.lucide?.createIcons();
}

function renderTestCases() {
  const q = (document.getElementById('cases-search')?.value || '').toLowerCase();
  const filter = document.getElementById('cases-filter-status')?.value || 'all';
  const filtered = state.testCases.filter((c) => {
    const text = `${c.title || ''} ${c.prompt || ''} ${(c.tags || []).join(' ')}`.toLowerCase();
    return text.includes(q) && (filter === 'all' || (c.status || 'draft') === filter);
  });
  const tbody = document.getElementById('test-cases-tbody');
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="px-5 py-10 text-center text-slate-400">No test cases yet. Create one or save a run from Agent Task.</td></tr>';
    return;
  }
  tbody.innerHTML = filtered.map((c) => {
    const idEsc = escapeAttr(c.id);
    const tags = Array.isArray(c.tags) ? c.tags : [];
    return `
      <tr onclick="openCaseDrawer('${idEsc}')" class="hover:bg-slate-50 cursor-pointer transition-colors">
        <td class="px-5 py-3.5">
          <div class="font-semibold text-slate-900">${escapeHtml(c.title || c.id)}</div>
          <div class="text-[11px] font-mono text-slate-400">${escapeHtml(c.id)}</div>
        </td>
        <td class="px-4 py-3.5"><div class="flex flex-wrap gap-1">${tags.map((t) => `<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium">${escapeHtml(t)}</span>`).join('')}</div></td>
        <td class="px-4 py-3.5 font-mono text-[10px] text-slate-600">${escapeHtml(c.thinkingModel || state.settings.thinkingModel)}</td>
        <td class="px-4 py-3.5">${statusBadge(c.status || 'draft')}</td>
        <td class="px-5 py-3.5 text-right space-x-2">
          <button onclick="event.stopPropagation(); openCaseModal('${idEsc}')" class="text-slate-600 hover:text-indigo-700 font-semibold">Edit</button>
          <button onclick="event.stopPropagation(); deleteCase('${idEsc}')" class="text-rose-600 hover:text-rose-800 font-semibold">Delete</button>
        </td>
      </tr>`;
  }).join('');
}

function openCaseDrawer(id) {
  const c = state.testCases.find((x) => String(x.id) === String(id));
  if (!c) return;
  document.getElementById('drawer-title').textContent = c.title || c.id;
  document.getElementById('drawer-id').textContent = `${c.id} | ${formatDate(c.updatedAt)}`;
  const steps = Array.isArray(c.steps) ? c.steps : [];
  document.getElementById('drawer-body').innerHTML = `
    <div class="space-y-4">
      <div class="flex items-center justify-between">${statusBadge(c.status || 'draft')} <span class="font-mono text-[10px] text-slate-500">${escapeHtml(c.url || '')}</span></div>
      <div class="p-3 rounded-lg bg-slate-50 border border-slate-200">
        <div class="text-[10px] uppercase font-bold text-slate-500 mb-1">Prompt / Steps</div>
        <div class="text-slate-800 whitespace-pre-wrap">${escapeHtml(c.prompt || '')}</div>
      </div>
      ${c.plan ? `<div class="p-3 rounded-lg bg-amber-50/60 border border-amber-200"><div class="text-[10px] uppercase font-bold text-amber-800 mb-1">Thinking Model Plan</div><div class="text-slate-700 whitespace-pre-wrap">${escapeHtml(c.plan)}</div></div>` : ''}
      ${steps.length ? `<div class="space-y-2"><div class="text-[10px] uppercase font-bold text-indigo-800">Execution Steps</div>${steps.map((s, i) => `<div class="p-2.5 rounded-lg border border-slate-200 bg-white flex items-start justify-between gap-2"><div><div class="font-semibold text-slate-800">${i + 1}. ${escapeHtml(s.name || s.step || '')}</div><div class="text-slate-500 font-mono text-[10px] mt-0.5">${escapeHtml(s.detail || s.reason || '')}</div></div>${statusBadge(s.status || 'draft')}</div>`).join('')}</div>` : ''}
    </div>`;
  document.getElementById('drawer-delete-btn').onclick = () => deleteCase(c.id);
  document.getElementById('drawer-edit-btn').onclick = () => { closeCaseDrawer(); openCaseModal(c.id); };
  document.getElementById('drawer-rerun-btn').onclick = () => { closeCaseDrawer(); navigate('agent'); fillStarterPrompt(c.url || '', c.prompt || ''); };
  document.getElementById('case-drawer-backdrop').classList.remove('hidden');
  document.getElementById('case-drawer').classList.remove('translate-x-full');
}

function closeCaseDrawer() {
  document.getElementById('case-drawer-backdrop').classList.add('hidden');
  document.getElementById('case-drawer').classList.add('translate-x-full');
}

function openCaseModal(id = null) {
  editingCaseId = id;
  const item = id ? state.testCases.find((x) => String(x.id) === String(id)) : null;
  document.getElementById('case-modal-title').textContent = item ? 'Edit Test Case' : 'New Test Case';
  document.getElementById('edit-case-title').value = item?.title || '';
  document.getElementById('edit-case-url').value = item?.url || '';
  document.getElementById('edit-case-prompt').value = item?.prompt || '';
  document.getElementById('edit-case-tags').value = Array.isArray(item?.tags) ? item.tags.join(', ') : '';
  document.getElementById('edit-case-status').value = item?.status || 'draft';
  document.getElementById('case-modal').classList.replace('hidden', 'flex');
}

function closeCaseModal() {
  document.getElementById('case-modal').classList.replace('flex', 'hidden');
}

async function saveCaseModal() {
  const title = document.getElementById('edit-case-title').value.trim();
  if (!title) return showToast('Enter a title.', 'error');
  const payload = {
    title,
    url: document.getElementById('edit-case-url').value.trim(),
    prompt: document.getElementById('edit-case-prompt').value.trim(),
    tags: document.getElementById('edit-case-tags').value.split(',').map((s) => s.trim()).filter(Boolean),
    status: document.getElementById('edit-case-status').value
  };
  try {
    if (editingCaseId) await api.updateModuleItem('testCases', editingCaseId, payload);
    else await api.createModuleItem('testCases', payload);
    closeCaseModal();
    showToast(editingCaseId ? 'Test case updated.' : 'Test case created.', 'success');
    await refreshAllFromServer();
  } catch (err) {
    showToast(`Save error: ${err.message}`, 'error');
  }
}

async function deleteCase(id) {
  if (!confirm('Delete this test case?')) return;
  try {
    await api.deleteModuleItem('testCases', id);
    closeCaseDrawer();
    showToast('Test case deleted.', 'info');
    await refreshAllFromServer();
  } catch (err) {
    showToast(`Delete error: ${err.message}`, 'error');
  }
}

function renderTestSuites() {
  const grid = document.getElementById('test-suites-grid');
  if (!state.suites.length) {
    grid.innerHTML = '<div class="col-span-full py-10 text-center text-xs text-slate-400">No test suites yet.</div>';
    return;
  }
  grid.innerHTML = state.suites.map((s) => {
    const idEsc = escapeAttr(s.id);
    const count = Array.isArray(s.caseIds) ? s.caseIds.length : 0;
    return `
      <div class="bg-white rounded-xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between gap-4">
        <div>
          <div class="flex items-start justify-between gap-2">
            <h3 class="text-sm font-bold text-slate-900">${escapeHtml(s.name || s.title || s.id)}</h3>
            <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">${count} cases</span>
          </div>
          <p class="text-xs text-slate-500 mt-1">${escapeHtml(s.description || '')}</p>
        </div>
        <div class="flex items-center justify-between pt-3 border-t border-slate-100">
          <div class="flex items-center gap-3 text-xs">
            <button onclick="openSuiteModal('${idEsc}')" class="font-semibold text-indigo-600 hover:text-indigo-800">Edit</button>
            <button onclick="deleteSuite('${idEsc}')" class="font-semibold text-rose-600 hover:text-rose-800">Delete</button>
          </div>
          <span class="text-[11px] text-slate-500">${escapeHtml(s.lastRun || 'Not run yet')}</span>
        </div>
      </div>`;
  }).join('');
}

function openSuiteModal(id = null) {
  editingSuiteId = id;
  const item = id ? state.suites.find((x) => String(x.id) === String(id)) : null;
  const selected = new Set(Array.isArray(item?.caseIds) ? item.caseIds : []);
  document.getElementById('suite-modal-title').textContent = item ? 'Edit Test Suite' : 'Create Test Suite';
  document.getElementById('new-suite-name').value = item?.name || item?.title || '';
  document.getElementById('new-suite-desc').value = item?.description || '';
  document.getElementById('new-suite-cases-list').innerHTML = state.testCases.length
    ? state.testCases.map((c) => `<label class="flex items-center gap-2 cursor-pointer p-1 hover:bg-slate-50 rounded"><input type="checkbox" value="${escapeAttr(c.id)}" class="suite-case-cb rounded border-slate-300 text-indigo-600" ${selected.has(c.id) ? 'checked' : ''} /><span class="truncate">${escapeHtml(c.title || c.id)}</span></label>`).join('')
    : '<p class="text-[11px] text-slate-400">No test cases available.</p>';
  document.getElementById('suite-modal').classList.replace('hidden', 'flex');
}

function closeSuiteModal() {
  document.getElementById('suite-modal').classList.replace('flex', 'hidden');
}

async function saveSuiteModal() {
  const name = document.getElementById('new-suite-name').value.trim();
  if (!name) return showToast('Enter a suite name.', 'error');
  const payload = {
    name,
    description: document.getElementById('new-suite-desc').value.trim(),
    caseIds: Array.from(document.querySelectorAll('.suite-case-cb:checked')).map((el) => el.value)
  };
  try {
    if (editingSuiteId) await api.updateModuleItem('testSuites', editingSuiteId, payload);
    else await api.createModuleItem('testSuites', payload);
    closeSuiteModal();
    showToast(editingSuiteId ? 'Suite updated.' : 'Suite created.', 'success');
    await refreshAllFromServer();
  } catch (err) {
    showToast(`Save error: ${err.message}`, 'error');
  }
}

async function deleteSuite(id) {
  if (!confirm('Delete this test suite?')) return;
  try {
    await api.deleteModuleItem('testSuites', id);
    showToast('Suite deleted.', 'info');
    await refreshAllFromServer();
  } catch (err) {
    showToast(`Delete error: ${err.message}`, 'error');
  }
}

function renderAutomation() {
  const tbody = document.getElementById('automation-tbody');
  if (!state.automations.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="px-5 py-10 text-center text-slate-400">No automation schedules yet.</td></tr>';
    return;
  }
  tbody.innerHTML = state.automations.map((a) => {
    const idEsc = escapeAttr(a.id);
    const suite = state.suites.find((s) => String(s.id) === String(a.suiteId));
    return `
      <tr class="hover:bg-slate-50/70">
        <td class="px-5 py-3.5 font-semibold text-slate-900">${escapeHtml(a.name || a.title || a.id)}</td>
        <td class="px-4 py-3.5 text-slate-700">${escapeHtml(suite ? (suite.name || suite.title) : 'All Cases')}</td>
        <td class="px-4 py-3.5 font-mono text-[10px] text-slate-600">${escapeHtml(a.frequency || a.schedule || '')}</td>
        <td class="px-4 py-3.5"><span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">${escapeHtml(a.environment || 'Staging')}</span></td>
        <td class="px-4 py-3.5">${a.active !== false ? statusBadge(a.lastStatus || 'passed') : '<span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[10px] font-semibold">Paused</span>'}</td>
        <td class="px-5 py-3.5 text-right space-x-2">
          <button onclick="openAutoModal('${idEsc}')" class="text-indigo-600 hover:text-indigo-800 font-semibold">Edit</button>
          <button onclick="toggleAuto('${idEsc}')" class="text-slate-600 hover:text-slate-900 font-medium">${a.active !== false ? 'Pause' : 'Resume'}</button>
          <button onclick="deleteAuto('${idEsc}')" class="text-rose-600 hover:text-rose-800 font-semibold">Delete</button>
        </td>
      </tr>`;
  }).join('');
}

function openAutoModal(id = null) {
  editingAutoId = id;
  const item = id ? state.automations.find((x) => String(x.id) === String(id)) : null;
  document.getElementById('auto-modal-title').textContent = item ? 'Edit Automation Schedule' : 'New Automation Schedule';
  document.getElementById('new-auto-name').value = item?.name || item?.title || '';
  document.getElementById('new-auto-suite').innerHTML = state.suites.map((s) => `<option value="${escapeAttr(s.id)}">${escapeHtml(s.name || s.title || s.id)}</option>`).join('');
  if (item?.suiteId) document.getElementById('new-auto-suite').value = item.suiteId;
  if (item?.frequency) document.getElementById('new-auto-freq').value = item.frequency;
  if (item?.environment) document.getElementById('new-auto-env').value = item.environment;
  document.getElementById('auto-modal').classList.replace('hidden', 'flex');
}

function closeAutoModal() {
  document.getElementById('auto-modal').classList.replace('flex', 'hidden');
}

async function saveAutoModal() {
  const name = document.getElementById('new-auto-name').value.trim();
  if (!name) return showToast('Enter a job name.', 'error');
  const payload = {
    name,
    suiteId: document.getElementById('new-auto-suite').value,
    frequency: document.getElementById('new-auto-freq').value,
    environment: document.getElementById('new-auto-env').value,
    active: true
  };
  try {
    if (editingAutoId) await api.updateModuleItem('automations', editingAutoId, payload);
    else await api.createModuleItem('automations', payload);
    closeAutoModal();
    showToast(editingAutoId ? 'Schedule updated.' : 'Schedule created.', 'success');
    await refreshAllFromServer();
  } catch (err) {
    showToast(`Save error: ${err.message}`, 'error');
  }
}

async function toggleAuto(id) {
  const a = state.automations.find((x) => String(x.id) === String(id));
  if (!a) return;
  try {
    await api.updateModuleItem('automations', id, { active: a.active === false });
    await refreshAllFromServer();
  } catch (err) {
    showToast(`Update error: ${err.message}`, 'error');
  }
}

async function deleteAuto(id) {
  if (!confirm('Delete this automation schedule?')) return;
  try {
    await api.deleteModuleItem('automations', id);
    showToast('Schedule deleted.', 'info');
    await refreshAllFromServer();
  } catch (err) {
    showToast(`Delete error: ${err.message}`, 'error');
  }
}

function openModelModal() {
  const options = [];
  Object.entries(AVAILABLE_MODELS).forEach(([provider, models]) => {
    models.forEach((m) => options.push(`<option value="${escapeAttr(m.name)}">${escapeHtml(m.name)} (${provider.toUpperCase()})</option>`));
  });
  const html = options.join('');
  document.getElementById('cfg-thinking-model').innerHTML = html;
  document.getElementById('cfg-exec-model').innerHTML = html;
  document.getElementById('cfg-thinking-model').value = state.settings.thinkingModel;
  document.getElementById('cfg-thinking-effort').value = state.settings.thinkingEffort;
  document.getElementById('cfg-exec-model').value = state.settings.execModel;
  document.getElementById('cfg-exec-effort').value = state.settings.execEffort;
  document.getElementById('model-modal').classList.replace('hidden', 'flex');
}

function closeModelModal() {
  document.getElementById('model-modal').classList.replace('flex', 'hidden');
}

function saveModelSettings() {
  state.settings.thinkingModel = document.getElementById('cfg-thinking-model').value;
  state.settings.thinkingEffort = document.getElementById('cfg-thinking-effort').value;
  state.settings.execModel = document.getElementById('cfg-exec-model').value;
  state.settings.execEffort = document.getElementById('cfg-exec-effort').value;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
  updateModelBadges();
  closeModelModal();
  showToast('Dual-Model display settings saved.', 'success');
}

// Expose handlers used by inline HTML attributes
Object.assign(window, {
  navigate,
  toggleTestSubmenu,
  toggleMobileSidebar,
  startNewAgentTask: () => { resetAgentWorkspace(); navigate('agent'); },
  refreshAllFromServer,
  openModelModal,
  closeModelModal,
  saveModelSettings,
  resetAgentWorkspace,
  fillStarterPrompt,
  inspectReportFile,
  saveAgentTestToCases,
  renderTestCases,
  openCaseDrawer,
  closeCaseDrawer,
  openCaseModal,
  closeCaseModal,
  saveCaseModal,
  deleteCase,
  openSuiteModal,
  closeSuiteModal,
  saveSuiteModal,
  deleteSuite,
  openAutoModal,
  closeAutoModal,
  saveAutoModal,
  toggleAuto,
  deleteAuto
});

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('agent-form')?.addEventListener('submit', handleAgentSubmit);
  document.getElementById('agent-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleAgentSubmit(e);
    }
  });
  document.getElementById('agent-report-select')?.addEventListener('change', (e) => {
    inspectReportFile(e.target.value);
  });

  updateModelBadges();
  resetAgentWorkspace();
  navigate('dashboard');
  window.lucide?.createIcons();
  await checkServerHealth();
  await refreshAllFromServer();
});
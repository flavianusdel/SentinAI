import { api } from './api.js';

const MODULE_FIELDS = {
  testCases: [
    { key: 'TCID', label: 'TCID', type: 'text', placeholder: 'TC_0001' },
    { key: 'title', label: 'Title', type: 'text', placeholder: 'Verify homepage categories' },
    { key: 'precondition', label: 'Precondition', type: 'text', placeholder: 'Optional precondition' },
    { key: 'steps', label: 'Test Steps', type: 'textarea', placeholder: '1. Open homepage\n2. Verify categories' },
    { key: 'expectedResult', label: 'Expected Result', type: 'textarea', placeholder: 'Phones, Laptops, Monitors visible' }
  ],
  testSuites: [
    { key: 'title', label: 'Suite Name', type: 'text', placeholder: 'Smoke Tests' },
    { key: 'description', label: 'Description', type: 'textarea', placeholder: 'Suite scope' },
    { key: 'caseIds', label: 'Test Case IDs (comma-separated)', type: 'text', placeholder: 'TC_0001, TC_0002' }
  ],
  automations: [
    { key: 'title', label: 'Job Name', type: 'text', placeholder: 'Nightly Smoke Run' },
    { key: 'targetUrl', label: 'Target URL', type: 'text', placeholder: 'https://www.demoblaze.com/' },
    { key: 'schedule', label: 'Schedule (Cron or Note)', type: 'text', placeholder: '0 9 * * *' },
    { key: 'status', label: 'Status', type: 'text', placeholder: 'Active' }
  ]
};

export function initModules() {
  const modal = document.getElementById('module-modal');
  const modalTitle = document.getElementById('module-modal-title');
  const form = document.getElementById('module-modal-form');
  const saveBtn = document.getElementById('module-modal-save');
  const closeBtns = document.querySelectorAll('[data-close-modal]');

  let activeModule = 'testCases';
  let editingId = null;

  closeBtns.forEach((btn) =>
    btn.addEventListener('click', () => modal.classList.add('hidden'))
  );

  function buildFormFields(mod, item = {}, readOnly = false) {
    form.innerHTML = '';
    for (const field of MODULE_FIELDS[mod]) {
      const wrapper = document.createElement('div');
      const label = document.createElement('label');
      label.className = 'block text-xs text-slate-400 mb-1';
      label.textContent = field.label;

      const input =
        field.type === 'textarea'
          ? document.createElement('textarea')
          : document.createElement('input');
      if (field.type === 'textarea') input.rows = 3;
      else input.type = field.type;

      input.name = field.key;
      input.placeholder = field.placeholder || '';
      input.value = item[field.key] ?? '';
      input.readOnly = readOnly;
      input.className =
        'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none';

      wrapper.appendChild(label);
      wrapper.appendChild(input);
      form.appendChild(wrapper);
    }
  }

  function openModal(mod, item = null, readOnly = false) {
    activeModule = mod;
    editingId = item?.id || null;
    const modeLabel = readOnly ? 'View' : editingId ? 'Edit' : 'New';
    modalTitle.textContent = `${modeLabel} ${mod}`;
    buildFormFields(mod, item || {}, readOnly);
    saveBtn.classList.toggle('hidden', readOnly);
    modal.classList.remove('hidden');
  }

  saveBtn.addEventListener('click', async () => {
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      if (editingId) {
        await api.updateModuleItem(activeModule, editingId, data);
      } else {
        await api.createModuleItem(activeModule, data);
      }
      modal.classList.add('hidden');
      await renderModule(activeModule);
    } catch (err) {
      alert(`Save error: ${err.message}`);
    }
  });

  async function renderModule(mod) {
    activeModule = mod;
    const container = document.getElementById('module-list');
    if (!container) return;

    container.innerHTML = '<p class="text-xs text-slate-400">Loading...</p>';
    try {
      const { items = [] } = await api.listModule(mod);
      if (items.length === 0) {
        container.innerHTML = '<p class="text-xs text-slate-400">No items yet.</p>';
        return;
      }
      container.innerHTML = '';
      for (const item of items) {
        const row = document.createElement('div');
        row.className =
          'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3';

        const info = document.createElement('div');
        const heading = document.createElement('div');
        heading.className = 'text-xs font-semibold text-slate-100';
        heading.textContent = item.TCID
          ? `${item.TCID} - ${item.title || 'Untitled'}`
          : item.title || item.id;
        const sub = document.createElement('div');
        sub.className = 'text-xs text-slate-400 mt-0.5';
        sub.textContent = item.expectedResult || item.description || item.targetUrl || '';
        info.appendChild(heading);
        info.appendChild(sub);

        const actions = document.createElement('div');
        actions.className = 'flex items-center gap-1.5';

        const makeBtn = (text, cls, onClick) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = text;
          btn.className = `px-2.5 py-1 text-xs rounded ${cls}`;
          btn.addEventListener('click', onClick);
          return btn;
        };

        actions.appendChild(
          makeBtn('View', 'bg-slate-700 hover:bg-slate-600 text-slate-100', () =>
            openModal(mod, item, true)
          )
        );
        actions.appendChild(
          makeBtn('Edit', 'bg-indigo-600 hover:bg-indigo-500 text-white', () =>
            openModal(mod, item, false)
          )
        );
        actions.appendChild(
          makeBtn('Delete', 'bg-rose-600 hover:bg-rose-500 text-white', async () => {
            if (!confirm(`Delete "${heading.textContent}"?`)) return;
            try {
              await api.deleteModuleItem(mod, item.id);
              await renderModule(mod);
            } catch (err) {
              alert(`Delete error: ${err.message}`);
            }
          })
        );

        row.appendChild(info);
        row.appendChild(actions);
        container.appendChild(row);
      }
    } catch (err) {
      container.innerHTML = `<p class="text-xs text-rose-400">Error: ${err.message}</p>`;
    }
  }

  document.querySelectorAll('[data-module-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document
        .querySelectorAll('[data-module-tab]')
        .forEach((b) => b.classList.remove('bg-indigo-600', 'text-white'));
      btn.classList.add('bg-indigo-600', 'text-white');
      renderModule(btn.dataset.moduleTab);
    });
  });

  document.getElementById('module-add-btn')?.addEventListener('click', () => {
    openModal(activeModule, null, false);
  });

  renderModule('testCases');
}
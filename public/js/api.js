const API_BASE = '/api';

async function request(endpoint, options = {}) {
  const res = await fetch(`${API_BASE}${endpoint}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  health: () => request('/health'),
  listSummaries: () => request('/summaries'),
  getSummary: (file) => request(`/summaries/${encodeURIComponent(file)}`),
  runTest: (payload) =>
    request('/run', { method: 'POST', body: JSON.stringify(payload) }),

  listModule: (mod) => request(`/modules/${mod}`),
  getModuleItem: (mod, id) =>
    request(`/modules/${mod}/${encodeURIComponent(id)}`),
  createModuleItem: (mod, item) =>
    request(`/modules/${mod}`, { method: 'POST', body: JSON.stringify(item) }),
  updateModuleItem: (mod, id, item) =>
    request(`/modules/${mod}/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(item)
    }),
  deleteModuleItem: (mod, id) =>
    request(`/modules/${mod}/${encodeURIComponent(id)}`, { method: 'DELETE' })
};
const rawApiUrl = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
export const API_BASE = rawApiUrl
  ? rawApiUrl.endsWith('/api')
    ? rawApiUrl
    : `${rawApiUrl}/api`
  : '/api';

export function getToken() {
  return localStorage.getItem('locopulse_token');
}

export function setToken(token) {
  if (token) {
    localStorage.setItem('locopulse_token', token);
  } else {
    localStorage.removeItem('locopulse_token');
  }
}

async function request(path, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error(
      'Backend API returned HTML instead of JSON. Verify that your backend /api routes are deployed and running.'
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  getConfig: () => request('/meta/config'),
  getPersonnel: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/meta/personnel${qs ? `?${qs}` : ''}`);
  },
  getPersonnelWithStats: (params = {}) => {
    const qs = new URLSearchParams({ ...params, withStats: 'true' }).toString();
    return request(`/meta/personnel?${qs}`);
  },
  getBoardAnalytics: () => request('/maintenance/analytics'),
  getSlotAvailability: () => request('/auth/slot-availability'),
  getDemoAccounts: () => request('/auth/demo-accounts'),
  login: (body) => request('/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  signup: (body) => request('/auth/signup', { method: 'POST', body: JSON.stringify(body) }),
  me: () => request('/auth/me'),

  getLocomotives: () => request('/telemetry/locomotives'),
  getTelemetryHistory: (nodeId, subsystem, limit = 30) =>
    request(`/telemetry/history/${nodeId}?subsystem=${subsystem || ''}&limit=${limit}`),
  triggerFault: (body) => request('/telemetry/trigger-fault', { method: 'POST', body: JSON.stringify(body) }),
  ingestTelemetry: (body) => request('/telemetry/ingest', { method: 'POST', body: JSON.stringify(body) }),
  setSimulatorConfig: (body) =>
    request('/telemetry/simulator/config', { method: 'POST', body: JSON.stringify(body) }),

  getRequests: (scope) => request(`/maintenance${scope ? `?scope=${scope}` : ''}`),
  reserveRequest: (id, note) =>
    request(`/maintenance/${id}/reserve`, { method: 'POST', body: JSON.stringify({ note }) }),
  dispatchToAms: (id, body) =>
    request(`/maintenance/${id}/dispatch-ams`, { method: 'POST', body: JSON.stringify(body) }),
  assignEngineer: (id, body) =>
    request(`/maintenance/${id}/assign-engineer`, { method: 'POST', body: JSON.stringify(body) }),
  startRepair: (id, note) =>
    request(`/maintenance/${id}/start-repair`, { method: 'POST', body: JSON.stringify({ note }) }),
  completeRepair: (id, body) =>
    request(`/maintenance/${id}/complete-repair`, { method: 'POST', body: JSON.stringify(body) }),
  amsApprove: (id, body) =>
    request(`/maintenance/${id}/ams-approve`, { method: 'POST', body: JSON.stringify(body) }),
  supervisorAccept: (id, body) =>
    request(`/maintenance/${id}/supervisor-accept`, { method: 'POST', body: JSON.stringify(body) }),
  scheduleTrain: (id, body) =>
    request(`/maintenance/${id}/schedule-train`, { method: 'POST', body: JSON.stringify(body) }),

  getSchedules: () => request('/schedules'),
  createSchedule: (body) => request('/schedules', { method: 'POST', body: JSON.stringify(body) }),
};

export function connectWebSocket(onMessage, onStatusChange) {
  const configuredWs = import.meta.env.VITE_WS_URL;
  const isLocalHost =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

  // On Vercel serverless (no VITE_WS_URL configured), skip WebSocket and use HTTP live sync cleanly
  if (!configuredWs && !isLocalHost) {
    onStatusChange?.('polling');
    return null;
  }

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = configuredWs || `${proto}//${window.location.host}/ws`;
  const ws = new WebSocket(wsUrl);

  ws.onopen = () => onStatusChange?.('ws');
  ws.onclose = () => onStatusChange?.('polling');
  ws.onerror = () => onStatusChange?.('polling');
  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      onMessage?.(msg);
    } catch {
      // Ignore malformed messages
    }
  };

  return ws;
}

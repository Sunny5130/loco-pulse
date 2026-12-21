import { scrubLocoLabels } from './lib/fleet';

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
  // Strip bench/node wording from every locomotive label in one place, so no
  // screen has to repeat it.
  return scrubLocoLabels(data);
}

/**
 * Fetch an attachment with the auth header, save it through the browser, and
 * report what the server actually sent back (row count, covered window).
 */
async function downloadFile(path) {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Download failed (${res.status})`);
  }

  const disposition = res.headers.get('content-disposition') || '';
  const match = /filename="?([^"]+)"?/.exec(disposition);
  const filename = match ? match[1] : 'locopulse-export';

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);

  return {
    filename,
    rows: Number(res.headers.get('x-export-rows') || 0),
    printedRows: Number(res.headers.get('x-export-printed-rows') || 0),
    from: res.headers.get('x-export-from'),
    to: res.headers.get('x-export-to'),
    truncated: res.headers.get('x-export-truncated') === 'true',
    bytes: blob.size,
  };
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
  uploadAvatar: (body) => request('/auth/avatar', { method: 'POST', body: JSON.stringify(body) }),
  removeAvatar: () => request('/auth/avatar', { method: 'DELETE' }),
  changePassword: (body) =>
    request('/auth/change-password', { method: 'POST', body: JSON.stringify(body) }),

  getLocomotives: () => request('/telemetry/locomotives'),
  getTelemetryHistory: (nodeId, subsystem, limit = 30, range = 'live') =>
    request(
      `/telemetry/history/${nodeId}?${new URLSearchParams({
        subsystem: subsystem || '',
        limit: String(limit),
        range: range || 'live',
      }).toString()}`
    ),
  getHistoryRanges: () => request('/telemetry/history-ranges'),
  downloadTelemetryExport: ({ nodeId, subsystem, days = 10, format = 'pdf' }) =>
    downloadFile(
      `/telemetry/export/${nodeId}?${new URLSearchParams({
        subsystem: subsystem || 'all',
        days: String(days),
        format,
      }).toString()}`
    ),
  // The whole AWS alert feed — predictive, warning and critical together.
  // 60 is the API's page maximum, and the open incidents have to be in the page
  // we read, so the dashboard always asks for the full page.
  getAwsAlerts: ({ nodeId, limit = 60 } = {}) =>
    request(
      `/telemetry/aws-alerts?${new URLSearchParams({
        ...(nodeId ? { nodeId } : {}),
        limit: String(limit),
      }).toString()}`
    ),
  triggerFault: (body) => request('/telemetry/trigger-fault', { method: 'POST', body: JSON.stringify(body) }),
  ingestTelemetry: (body) => request('/telemetry/ingest', { method: 'POST', body: JSON.stringify(body) }),
  setSimulatorConfig: (body) =>
    request('/telemetry/simulator/config', { method: 'POST', body: JSON.stringify(body) }),

  getRequests: (scope) => request(`/maintenance${scope ? `?scope=${scope}` : ''}`),
  // Raise a ticket from an AWS incident the cloud filed none for — a predictive
  // alert. Only the incident id is sent: the server reads the incident back from
  // AWS so the ticket carries the cloud's own evidence, not the browser's.
  createTicketFromAlert: (incidentId) =>
    request('/maintenance/from-aws-alert', {
      method: 'POST',
      body: JSON.stringify({ incidentId }),
    }),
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

  // Unified Health API (contract 2.1.1), read through the server-side proxy
  // so the dashboard token never reaches browser code.
  getFleetHealth: () => request('/health/fleet'),
  getLocoHealth: (nodeId) => request(`/health/${encodeURIComponent(nodeId)}`),

  getChatChannels: () => request('/chat/channels'),
  getChatThreads: () => request('/chat/threads'),
  getChatMessages: (requestId, channel) =>
    request(`/chat/${requestId}/messages?channel=${encodeURIComponent(channel)}`),
  sendChatMessage: (requestId, body) =>
    request(`/chat/${requestId}/messages`, { method: 'POST', body: JSON.stringify(body) }),
  archiveChatThread: (requestId, channel, archived) =>
    request(`/chat/${requestId}/archive`, {
      method: 'POST',
      body: JSON.stringify({ channel, archived }),
    }),
  deleteChatThread: (requestId, channel) =>
    request(`/chat/${requestId}?channel=${encodeURIComponent(channel)}`, { method: 'DELETE' }),

  // A conversation belongs to a person, not a ticket: these act on everything
  // exchanged with that person in one channel.
  getConversation: (channel, peer) =>
    request(`/chat/conversation/messages?${new URLSearchParams({ channel, peer }).toString()}`),
  sendConversationMessage: (channel, peer, body) =>
    request('/chat/conversation/messages', {
      method: 'POST',
      body: JSON.stringify({ channel, peer, ...body }),
    }),
  archiveConversation: (channel, peer, archived) =>
    request('/chat/conversation/archive', {
      method: 'POST',
      body: JSON.stringify({ channel, peer, archived }),
    }),
  clearConversation: (channel, peer) =>
    request(`/chat/conversation?${new URLSearchParams({ channel, peer }).toString()}`, {
      method: 'DELETE',
    }),

  getSchedules: () => request('/schedules'),
  createSchedule: (body) => request('/schedules', { method: 'POST', body: JSON.stringify(body) }),
};

/**
 * Attachments sit behind the same Bearer auth as every other route, so they
 * cannot be loaded straight into <img src>. Fetch the bytes with the token and
 * hand back an object URL the caller is responsible for revoking.
 */
export async function fetchChatAttachmentUrl(attachmentId) {
  const token = getToken();
  const res = await fetch(`${API_BASE}/chat/attachments/${attachmentId}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Could not load attachment (${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

/**
 * Profile photos sit behind Bearer auth like every other stored file, so they
 * cannot go straight into <img src>. Returns an object URL to revoke later.
 */
export async function fetchAvatarUrl(userId, version = 0) {
  const token = getToken();
  const res = await fetch(`${API_BASE}/auth/avatar/${userId}?v=${version}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error(`No profile photo (${res.status})`);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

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
      const msg = scrubLocoLabels(JSON.parse(event.data));
      onMessage?.(msg);
    } catch {
      // Ignore malformed messages
    }
  };

  return ws;
}

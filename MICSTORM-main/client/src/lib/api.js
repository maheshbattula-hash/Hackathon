const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
const TOKEN_KEY = 'micstorm_admin_session_token';

export function getApiBase() {
  return API_BASE;
}

export function getPassPdfUrl(token) {
  return `${API_BASE}/pass/${encodeURIComponent(token)}.pdf`;
}

export function getQrPngUrl(token) {
  return `${API_BASE}/qr/${encodeURIComponent(token)}.png`;
}

export function getAdminToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAdminToken(token) {
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore storage restriction
  }
}

async function request(path, options = {}) {
  const token = options.auth ? getAdminToken() : '';
  const headers = { ...(options.headers || {}) };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (!(options.body instanceof FormData) && options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const resp = await fetch(`${API_BASE}${path}`, {
    method: options.method || 'GET',
    headers,
    credentials: 'include',
    cache: 'no-store',
    body:
      options.body instanceof FormData
        ? options.body
        : options.body
          ? JSON.stringify(options.body)
          : undefined,
  });

  if (options.rawResponse) {
    if (!resp.ok) {
      let msg = `Request failed (${resp.status})`;
      try {
        const data = await resp.json();
        msg = data.message || msg;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    return resp;
  }

  const data = await resp.json().catch(() => ({
    success: false,
    message: `Unexpected server response (HTTP ${resp.status}).`,
  }));

  if (!resp.ok || data.success === false) {
    const err = new Error(data.message || `Request failed with status ${resp.status}`);
    err.status = resp.status;
    err.code = data.code;
    err.errors = data.errors;
    err.data = data;
    throw err;
  }

  return data;
}

export async function downloadFileFromUrl(url, filename) {
  const resp = await fetch(url, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`Download failed (HTTP ${resp.status}).`);
  }
  const blob = await resp.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}

export const api = {
  getConfig: () => request('/config'),
  submitRegistration: (payload) =>
    request('/registrations', {
      method: 'POST',
      body: payload,
    }),
  verifyByToken: (token) => request(`/verify/${encodeURIComponent(token)}`),
  resendParticipantPassEmail: (token) =>
    request(`/pass/${encodeURIComponent(token)}/resend-email`, {
      method: 'POST',
    }),

  // Admin auth
  adminLogin: (credentials) =>
    request('/admin/login', {
      method: 'POST',
      body: credentials,
    }),
  adminLogout: () =>
    request('/admin/logout', {
      method: 'POST',
      auth: true,
    }),
  adminMe: () => request('/admin/me', { auth: true }),

  // Admin dashboard
  getStats: () => request('/admin/stats', { auth: true }),
  getRegistrations: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        qs.set(k, String(v));
      }
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/admin/registrations${suffix}`, { auth: true });
  },
  getRegistrationDetail: (id) =>
    request(`/admin/registrations/${encodeURIComponent(id)}`, { auth: true }),
  updateRegistrationStatus: (id, payload) =>
    request(`/admin/registrations/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: payload,
      auth: true,
    }),
  resendEmail: (id) =>
    request(`/admin/registrations/${encodeURIComponent(id)}/resend-email`, {
      method: 'POST',
      auth: true,
    }),
  lookupAttendance: (identifier) =>
    request(`/admin/attendance/lookup?identifier=${encodeURIComponent(identifier)}`, {
      auth: true,
    }),
  checkInAttendance: (payload) =>
    request('/admin/attendance/check-in', {
      method: 'POST',
      body: payload,
      auth: true,
    }),
  getSettings: () => request('/admin/settings', { auth: true }),
  updateSettings: (payload) =>
    request('/admin/settings', {
      method: 'PUT',
      body: payload,
      auth: true,
    }),
  getEmailLogs: () => request('/admin/email-logs', { auth: true }),
  downloadExport: async (format, params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== '') qs.set(k, String(v));
    });
    const resp = await request(`/admin/export/${format}?${qs.toString()}`, {
      auth: true,
      rawResponse: true,
    });
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MIC-HACKSTORM-2027-Registrations.${format === 'excel' ? 'xlsx' : 'csv'}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};

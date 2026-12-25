import { authHeaders } from './auth.js';

const BASE = import.meta.env.VITE_API_URL || '/server/go';

// Set VITE_SHORT_URL if short links use another domain than the API.
export const shortUrl = (alias) => new URL(`${import.meta.env.VITE_SHORT_URL || BASE}/${alias}`, window.location.origin).href;

export async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      ...(await authHeaders()),
      ...(body && { 'Content-Type': 'application/json' })
    },
    body: body && JSON.stringify(body)
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || `Request failed (${res.status})`), { status: res.status });
  return data;
}

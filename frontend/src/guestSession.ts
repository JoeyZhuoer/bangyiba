export const GUEST_SESSION_KEY = 'bangyiba.online.v1';
const GUEST_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readGuestSession(): Record<string, unknown> {
  try {
    const saved = JSON.parse(localStorage.getItem(GUEST_SESSION_KEY) ?? '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) return saved;
  } catch { /* A guest can still play with an in-memory identity. */ }
  return {};
}

export function existingGuestToken() {
  const { token } = readGuestSession();
  return typeof token === 'string' && GUEST_TOKEN.test(token) ? token : null;
}

export function newGuestToken() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function ensureGuestToken() {
  const current = existingGuestToken();
  if (current) return current;
  const token = newGuestToken();
  try {
    localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify({ token }));
    return token;
  } catch { return null; }
}

export function clearGuestToken(importedToken: string | null) {
  if (!importedToken || existingGuestToken() !== importedToken) return;
  try { localStorage.removeItem(GUEST_SESSION_KEY); } catch { /* The account is already active. */ }
}

export function guestHeaders(token: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Minimal in-memory API access-key client helper.
 * The optional SOCIO_ACCESS_KEY lives in memory, and in localStorage only if the person ticks
 * "Recordar en este dispositivo".
 * sent on HTTP requests via `x-socio-access-key` and on WebSocket handshakes via the
 * `socio-key.<base64url>` subprotocol.
 */

type UnauthorizedListener = () => void;

const STORAGE_KEY = 'socio_access_key';

function readStoredKey(): string {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) ?? '' : '';
  } catch {
    return '';
  }
}

// Optional "remember on this device": otherwise every reload / PWA relaunch asked again.
let inMemoryAccessKey = readStoredKey();
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function getSocioAccessKey(): string {
  return inMemoryAccessKey;
}

export function setSocioAccessKey(key: string, remember = false): void {
  inMemoryAccessKey = key.trim();
  try {
    if (remember && inMemoryAccessKey) localStorage.setItem(STORAGE_KEY, inMemoryAccessKey);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode): keep it in memory only
  }
}

export function clearSocioAccessKey(): void {
  inMemoryAccessKey = '';
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function onAccessKeyRequired(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  for (const listener of unauthorizedListeners) {
    listener();
  }
}

export function encodeBase64UrlUtf8(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function buildWsAccessProtocols(): string[] | undefined {
  if (!inMemoryAccessKey) return undefined;
  // 'socio.v1' first: the server echoes it instead of echoing the key back
  return ['socio.v1', `socio-key.${encodeBase64UrlUtf8(inMemoryAccessKey)}`];
}

// ---------------------------------------------------------------------------
// Sesión de usuario (login). Se guarda en el dispositivo para no pedirla cada vez.
// ---------------------------------------------------------------------------
export interface StoredAuthSession {
  token: string;
  memberId: string;
  username: string | null;
  displayName: string;
  expiresAt: string;
}

const AUTH_STORAGE_KEY = 'socio_auth_session';
const ACTIVE_MEMBER_KEY = 'socio_active_member';

function readStoredAuth(): StoredAuthSession | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(AUTH_STORAGE_KEY) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAuthSession;
    if (!parsed?.token || !parsed?.memberId) return null;
    if (parsed.expiresAt && Date.parse(parsed.expiresAt) <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

let authSession: StoredAuthSession | null = readStoredAuth();
const sessionExpiredListeners = new Set<() => void>();

export function getAuthSession(): StoredAuthSession | null {
  return authSession;
}

export function saveAuthSession(session: StoredAuthSession): void {
  authSession = session;
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    localStorage.setItem(ACTIVE_MEMBER_KEY, session.memberId);
    localStorage.removeItem(GROUP_MODE_KEY);
  } catch {
    // Storage unavailable: the session lives in memory until the tab closes
  }
}

// «Estamos en grupo»: nadie en concreto habla, se usa la memoria colectiva.
const GROUP_MODE_KEY = 'socio_group_mode';

export function isGroupMode(): boolean {
  try {
    return localStorage.getItem(GROUP_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setGroupMode(): void {
  clearAuthSession();
  try {
    localStorage.setItem(GROUP_MODE_KEY, '1');
  } catch {
    // ignore
  }
}

export function clearAuthSession(): void {
  authSession = null;
  try {
    localStorage.removeItem(GROUP_MODE_KEY);
    localStorage.removeItem(AUTH_STORAGE_KEY);
    localStorage.removeItem(ACTIVE_MEMBER_KEY);
  } catch {
    // ignore
  }
}

export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

const PUBLIC_AUTH_PATHS = ['/api/auth/login', '/api/auth/register'];

export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers ?? undefined);
  if (inMemoryAccessKey) {
    headers.set('x-socio-access-key', inMemoryAccessKey);
  }
  const isPublicAuthCall = PUBLIC_AUTH_PATHS.some((p) => input.startsWith(p));
  if (authSession?.token && !isPublicAuthCall && !headers.has('authorization')) {
    headers.set('authorization', `Bearer ${authSession.token}`);
  }
  const res = await fetch(input, { ...init, headers });
  if (res.status === 401 && input.startsWith('/api/') && !isPublicAuthCall) {
    let body: { accessKeyRequired?: boolean; sessionInvalid?: boolean } | null = null;
    try {
      body = await res.clone().json();
    } catch {
      body = null;
    }
    if (body?.sessionInvalid) {
      clearAuthSession();
      for (const listener of sessionExpiredListeners) listener();
    } else {
      notifyUnauthorized();
    }
  }
  return res;
}

/**
 * Minimal in-memory API access-key client helper.
 * The optional SOCIO_ACCESS_KEY is stored strictly in JS memory (never localStorage/sessionStorage),
 * sent on HTTP requests via `x-socio-access-key` and on WebSocket handshakes via the
 * `socio-key.<base64url>` subprotocol.
 */

type UnauthorizedListener = () => void;

let inMemoryAccessKey = '';
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function getSocioAccessKey(): string {
  return inMemoryAccessKey;
}

export function setSocioAccessKey(key: string): void {
  inMemoryAccessKey = key.trim();
}

export function clearSocioAccessKey(): void {
  inMemoryAccessKey = '';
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
  return [`socio-key.${encodeBase64UrlUtf8(inMemoryAccessKey)}`];
}

export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers ?? undefined);
  if (inMemoryAccessKey) {
    headers.set('x-socio-access-key', inMemoryAccessKey);
  }
  const res = await fetch(input, { ...init, headers });
  if (res.status === 401 && input.startsWith('/api/')) {
    notifyUnauthorized();
  }
  return res;
}

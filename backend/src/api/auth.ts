import crypto from 'node:crypto';
import type { Request } from 'express';
import type { AuthSessionInfo } from '../../../shared/types.ts';

const DEFAULT_INSECURE_SECRET = 'CHANGE_ME_FOR_PRODUCTION';
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export interface VerifiedSessionPayload {
  memberId: string | null;
  role: 'member' | 'admin' | 'guest';
  deviceId: string;
  iat: number;
  exp: number;
}

function getSessionSigningSecret(): string {
  const configured = process.env.SOCIO_SESSION_SECRET?.trim();
  if (configured && configured !== DEFAULT_INSECURE_SECRET && configured.length >= 16) {
    return configured;
  }
  // Serverless (Vercel) runs several instances: a per-instance random secret would log
  // people out at random. Derive a stable one from the Supabase server key when present.
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_KEY?.trim();
  if (supabaseKey) {
    return crypto.createHash('sha256').update(`socio-session:${supabaseKey}`).digest('hex');
  }
  return EPHEMERAL_SESSION_SECRET;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

export function createSessionToken(params: {
  memberId: string | null;
  role: 'member' | 'admin' | 'guest';
  deviceId: string;
  ttlSec?: number;
}): AuthSessionInfo {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(30 * 86400, params.ttlSec ?? 7 * 86400));
  const exp = nowSec + ttl;

  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'SOCIO' }));
  const payload: VerifiedSessionPayload = {
    memberId: params.memberId,
    role: params.role,
    deviceId: params.deviceId,
    iat: nowSec,
    exp,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(`${header}.${payloadB64}`)
    .digest();
  const sigB64 = base64UrlEncode(sig);

  return {
    token: `${header}.${payloadB64}.${sigB64}`,
    memberId: params.memberId,
    role: params.role,
    deviceId: params.deviceId,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifySessionToken(
  token: string
): { valid: true; payload: VerifiedSessionPayload } | { valid: false; reason: string } {
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'Formato de token inválido.' };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) {
    return { valid: false, reason: 'Token incompleto.' };
  }

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  let providedSig: Buffer;
  try {
    providedSig = base64UrlDecode(sigB64);
  } catch {
    return { valid: false, reason: 'Firma base64url inválida.' };
  }

  if (
    expectedSig.length !== providedSig.length ||
    !crypto.timingSafeEqual(expectedSig, providedSig)
  ) {
    return { valid: false, reason: 'Firma del token inválida.' };
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as VerifiedSessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || !parsed.deviceId) {
      return { valid: false, reason: 'Payload de sesión corrupto.' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp <= nowSec) {
      return { valid: false, reason: 'La sesión ha expirado.' };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, reason: 'No se pudo leer el token de sesión.' };
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const t = authHeader.slice(7).trim();
    if (t) return t;
  }
  const alt = req.headers['x-socio-session'];
  if (typeof alt === 'string' && alt.trim()) {
    return alt.trim();
  }
  return null;
}

export function isWaveshareSecretConfigured(): boolean {
  const configured = process.env.SOCIO_DEVICE_SHARED_SECRET?.trim();
  return Boolean(configured && configured !== DEFAULT_INSECURE_SECRET);
}

export function verifyWaveshareSecret(provided: unknown): { ok: boolean; reason?: string } {
  const configured = process.env.SOCIO_DEVICE_SHARED_SECRET?.trim();
  if (!configured || configured === DEFAULT_INSECURE_SECRET) {
    return {
      ok: false,
      reason: 'SOCIO_DEVICE_SHARED_SECRET no configurado en el servidor (o usa el valor por defecto inseguro).',
    };
  }
  if (typeof provided !== 'string' || !provided.trim()) {
    return {
      ok: false,
      reason: 'Falta la cabecera x-socio-device-secret del dispositivo Waveshare.',
    };
  }
  const expectedDigest = crypto.createHash('sha256').update(configured).digest();
  const providedDigest = crypto.createHash('sha256').update(provided.trim()).digest();
  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return {
      ok: false,
      reason: 'Secreto de dispositivo Waveshare inválido.',
    };
  }
  return { ok: true };
}

export function isSocioAccessKeyConfigured(): boolean {
  const configured = process.env.SOCIO_ACCESS_KEY?.trim();
  return Boolean(configured && configured !== DEFAULT_INSECURE_SECRET);
}

export function verifySocioAccessKey(provided: unknown): { ok: boolean; reason?: string } {
  const configured = process.env.SOCIO_ACCESS_KEY?.trim();
  if (!configured || configured === DEFAULT_INSECURE_SECRET) {
    return { ok: true };
  }
  if (typeof provided !== 'string' || !provided.trim()) {
    return {
      ok: false,
      reason: 'Clave de acceso requerida (SOCIO_ACCESS_KEY).',
    };
  }
  const expectedDigest = crypto.createHash('sha256').update(configured).digest();
  const providedDigest = crypto.createHash('sha256').update(provided.trim()).digest();
  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return {
      ok: false,
      reason: 'Clave de acceso inválida.',
    };
  }
  return { ok: true };
}

export function extractWsAccessKeyFromProtocols(
  protocolHeader: string | string[] | undefined
): { key: string | null; matchedProtocol: string | null } {
  if (!protocolHeader) return { key: null, matchedProtocol: null };
  const raw = Array.isArray(protocolHeader) ? protocolHeader.join(',') : protocolHeader;
  const entries = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  for (const proto of entries) {
    if (proto.startsWith('socio-key.')) {
      const encoded = proto.slice('socio-key.'.length).trim();
      if (!encoded) continue;
      try {
        const decoded = base64UrlDecode(encoded).toString('utf8');
        if (decoded) {
          return { key: decoded, matchedProtocol: proto };
        }
      } catch {
        // Ignore malformed base64url subprotocol
      }
    }
  }
  return { key: null, matchedProtocol: null };
}

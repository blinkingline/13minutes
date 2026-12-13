// Shared session cookie for all *.geeb.us games. The hub issues it after Google sign-in; game servers only verify it.
// Format: v1.<base64url JSON payload>.<base64url HMAC-SHA256>. No dependencies beyond node:crypto.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE = 'geeb_session';
export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
export interface SessionUser { sub: string; name: string }

const mac = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest('base64url');
const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Sign any small JSON payload (used for sessions and the OAuth state cookie). */
export function signToken(secret: string, payload: Record<string, unknown>, ttlMs: number, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: now + ttlMs })).toString('base64url');
  return `v1.${body}.${mac(secret, 'v1.' + body)}`;
}
export function verifyToken<T extends Record<string, unknown>>(secret: string, token: string | undefined, now = Date.now()): (T & { exp: number }) | null {
  if (!secret || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !safeEq(parts[2], mac(secret, `v1.${parts[1]}`))) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as T & { exp: number };
    return typeof p.exp === 'number' && p.exp > now ? p : null;
  } catch { return null; }
}

export const signSession = (secret: string, u: SessionUser, now = Date.now()) => signToken(secret, { sub: u.sub, name: u.name }, SESSION_TTL_MS, now);
export function verifySession(secret: string, token: string | undefined, now = Date.now()): SessionUser | null {
  const p = verifyToken<{ sub?: unknown; name?: unknown }>(secret, token, now);
  return p && typeof p.sub === 'string' && typeof p.name === 'string' ? { sub: p.sub, name: p.name } : null;
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}
export const userFromCookieHeader = (secret: string, header: string | undefined, now = Date.now()) => verifySession(secret, readCookie(header, COOKIE), now);

/** Only the signed-in account name is ever shown to others; strip control characters and cap the length. */
export const cleanName = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || 'Player';

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { AUTH_LIMITS } from '@fridge-chef/contracts';

/** Cookie веб-клиента; API-клиенты и Android используют Authorization: Bearer. */
export const SESSION_COOKIE = 'fc_session';
/** Гостевая cookie браузера: отдельный гостевой профиль для каждого браузера. */
export const GUEST_COOKIE = 'fc_guest';
/** Срок жизни гостевого профиля — 180 дней. */
export const GUEST_TTL_SECONDS = 180 * 24 * 60 * 60;
const GUEST_TOKEN_RE = /^[A-Za-z0-9_-]{24,128}$/;

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

/** Хеш пароля: scrypt с индивидуальной солью. Формат: scrypt$N$r$p$salt$hash. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  try {
    const salt = Buffer.from(parts[4]!, 'base64url');
    const expected = Buffer.from(parts[5]!, 'base64url');
    const actual = scryptSync(password, salt, expected.length, { N: n, r, p, maxmem: SCRYPT_MAXMEM });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Хеш-заглушка для выравнивания времени ответа при входе с несуществующим email:
 * scrypt выполняется в обоих случаях, поэтому по задержке нельзя понять, есть ли аккаунт.
 */
export const DUMMY_PASSWORD_HASH = hashPassword(randomBytes(32).toString('base64url'));

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function newGuestToken(): string {
  return randomBytes(24).toString('base64url');
}

export function isValidGuestToken(value: unknown): value is string {
  return typeof value === 'string' && GUEST_TOKEN_RE.test(value);
}

/**
 * Владелец гостевых данных выводится из токена через SHA-256: в БД не хранится сам токен,
 * поэтому утечка базы не даёт готового значения для cookie/заголовка.
 */
export function guestOwnerId(token: string): string {
  return `guest_${createHash('sha256').update(token).digest('hex').slice(0, 32)}`;
}

/** В БД храним только хеш токена сессии, а не сам токен. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(value);
    } catch {
      result[name] = value;
    }
  }
  return result;
}

export function bearerToken(header: string | string[] | undefined): string | null {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw) return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match?.[1]?.trim() || null;
}

export function sessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function guestCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  return [
    `${GUEST_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function clearGuestCookie(secure: boolean): string {
  return [
    `${GUEST_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function clearSessionCookie(secure: boolean): string {
  return [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export const SESSION_TTL_SECONDS = AUTH_LIMITS.sessionTtlDays * 24 * 60 * 60;


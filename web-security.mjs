import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual
} from 'node:crypto';
import { isIP } from 'node:net';

const SESSION_COOKIE = 'codepall_session';
const PASSWORD_BYTES = 64;
const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export function createPasswordRecord(password, salt = randomBytes(16).toString('base64url')) {
  if (typeof password !== 'string' || password.length < 16 || password.length > 256) {
    throw new Error('Password must be between 16 and 256 characters.');
  }
  return {
    algorithm: 'scrypt',
    salt,
    hash: scryptSync(password, salt, PASSWORD_BYTES).toString('base64url')
  };
}

export function verifyPassword(password, record) {
  if (typeof password !== 'string' || !record || record.algorithm !== 'scrypt'
    || typeof record.salt !== 'string' || typeof record.hash !== 'string') return false;
  try {
    const expected = Buffer.from(record.hash, 'base64url');
    const actual = scryptSync(password, record.salt, PASSWORD_BYTES);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createSessionStore({ ttlMs = DEFAULT_SESSION_TTL_MS, now = Date.now } = {}) {
  const sessions = new Map();
  return {
    create() {
      const token = randomBytes(32).toString('base64url');
      sessions.set(tokenDigest(token), now() + ttlMs);
      return token;
    },
    has(token) {
      if (typeof token !== 'string' || token.length < 40 || token.length > 128) return false;
      const digest = tokenDigest(token);
      const expiresAt = sessions.get(digest);
      if (!expiresAt) return false;
      if (expiresAt <= now()) {
        sessions.delete(digest);
        return false;
      }
      return true;
    },
    revoke(token) {
      if (typeof token !== 'string') return false;
      return sessions.delete(tokenDigest(token));
    },
    get size() { return sessions.size; }
  };
}

export function parseCookies(header = '') {
  const result = {};
  for (const part of String(header).split(';')) {
    const separator = part.indexOf('=');
    if (separator < 1) continue;
    const key = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();
    if (!key || Object.hasOwn(result, key)) continue;
    try { result[key] = decodeURIComponent(rawValue); }
    catch { result[key] = rawValue; }
  }
  return result;
}

export function getSessionCookie(header = '') {
  return parseCookies(header).codepall_session || '';
}

export function sessionCookie(token, maxAgeSeconds = DEFAULT_SESSION_TTL_MS / 1000) {
  return `codepall_session=${encodeURIComponent(token)}; Path=/; Max-Age=${Math.floor(maxAgeSeconds)}; HttpOnly; Secure; SameSite=Strict`;
}

export function clearedSessionCookie() {
  return 'codepall_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict';
}

export function isAllowedHttpsOrigin(origin, host, allowedHosts = []) {
  if (typeof origin !== 'string' || typeof host !== 'string') return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'https:'
      && parsed.origin === origin
      && parsed.host.toLowerCase() === host.toLowerCase()
      && allowedHosts.some(allowed => String(allowed).toLowerCase() === parsed.host.toLowerCase());
  } catch {
    return false;
  }
}

export function isAllowedSetupOrigin(origin, host) {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:'
      && ['localhost', '127.0.0.1'].includes(parsed.hostname.toLowerCase())
      && ['127.0.0.1'].includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function createLoginLimiter({ limit = 5, windowMs = 5 * 60 * 1000, now = Date.now } = {}) {
  const attempts = new Map();
  return {
    blocked(key) {
      const item = attempts.get(String(key));
      if (!item) return false;
      if (item.resetAt <= now()) {
        attempts.delete(String(key));
        return false;
      }
      return item.count >= limit;
    },
    fail(key) {
      const normalized = String(key);
      const item = attempts.get(normalized);
      if (!item || item.resetAt <= now()) {
        attempts.set(normalized, { count: 1, resetAt: now() + windowMs });
      } else {
        item.count += 1;
      }
    },
    success(key) { attempts.delete(String(key)); }
  };
}

export function isBlockedAndroidRoute(method, requestPath) {
  let pathname = String(requestPath || '').split(/[?#]/, 1)[0];
  try { pathname = decodeURIComponent(pathname).toLowerCase(); }
  catch { return true; }
  if (!/^\/api\/android(?:\/|$)/.test(pathname)) return false;
  const verb = String(method || '').toUpperCase();
  const allowed = (verb === 'GET' && pathname === '/api/android/status')
    || (verb === 'POST' && ['/api/android/pair', '/api/android/stop'].includes(pathname));
  return !allowed;
}

export function validatePairRequest(body, allowedAddresses = []) {
  const host = String(body?.host || '').trim();
  const pairPort = Number(body?.pairPort);
  const connectPort = Number(body?.connectPort);
  const code = String(body?.code || '');
  const allowed = new Set(allowedAddresses.filter(address => isIP(String(address)) === 4).map(String));
  if (isIP(host) !== 4 || !allowed.has(host)) return { ok: false, error: 'Alamat HP tidak cocok dengan alamat jaringan Codepall.' };
  if (!Number.isInteger(pairPort) || pairPort < 1024 || pairPort > 65535
    || !Number.isInteger(connectPort) || connectPort < 1024 || connectPort > 65535
    || pairPort === connectPort) {
    return { ok: false, error: 'Periksa port pairing dan port Wireless Debugging.' };
  }
  if (!/^\d{6}$/.test(code)) return { ok: false, error: 'Kode pairing harus 6 angka.' };
  return { ok: true, host, pairPort, connectPort, code };
}

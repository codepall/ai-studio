import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isIP } from 'node:net';
import { randomBytes } from 'node:crypto';
import {
  createLoginLimiter,
  createPasswordRecord,
  createSessionStore,
  getSessionCookie,
  isAllowedHttpsOrigin,
  sessionCookie,
  clearedSessionCookie,
  isBlockedAndroidRoute,
  verifyPassword
} from './web-security.mjs';

const HOME = process.env.HOME || '/root';
const APP_DIR = path.resolve('/root/ai-video-studio');
const AUTH_FILE = process.env.CODEPALL_AUTH_FILE || path.join(HOME, '.hermes', 'codepall', 'auth.json');
const TLS_DIR = process.env.CODEPALL_TLS_DIR || path.join(HOME, '.hermes', 'codepall-tls');
const TLS_PORT = Number(process.env.CODEPALL_HTTPS_PORT || 3443);
const REDIRECT_PORT = Number(process.env.CODEPALL_HTTP_PORT || 3030);
const BACKEND_PORT = Number(process.env.CODEPALL_BACKEND_PORT || 3031);
const HOST = process.env.CODEPALL_HOST || '0.0.0.0';
const LAN_IPS = [...new Set(Object.values(os.networkInterfaces()).flatMap(items => items || [])
  .filter(item => !item.internal && item.family === 'IPv4' && isIP(item.address) === 4)
  .map(item => item.address))].sort();
if (!LAN_IPS.length) throw new Error('Codepall secure gateway needs an active IPv4 LAN address.');
const PRIMARY_LAN_IP = LAN_IPS.find(ip => /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(ip)) || LAN_IPS[0];
const HTTPS_ALLOWED_HOSTS = [
  ...LAN_IPS.map(ip => `${ip}:${TLS_PORT}`),
  `127.0.0.1:${TLS_PORT}`,
  `localhost:${TLS_PORT}`
];
const HTTP_ALLOWED_HOSTS = [
  ...LAN_IPS.map(ip => `${ip}:${REDIRECT_PORT}`),
  `127.0.0.1:${REDIRECT_PORT}`,
  `localhost:${REDIRECT_PORT}`
];
function readAuthRecord() {
  let record;
  try { record = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('Codepall web password record cannot be read.');
  }
  if (!record || record.algorithm !== 'scrypt' || !record.salt || !record.hash) {
    throw new Error('Codepall web password record is invalid.');
  }
  return record;
}
let AUTH_RECORD = readAuthRecord();
const sessions = createSessionStore();
const loginLimiter = createLoginLimiter({ limit: 5, windowMs: 5 * 60 * 1000 });
const setupTokens = new Map();
const SETUP_TOKEN_TTL_MS = 10 * 60 * 1000;
const tlsOptions = {
  key: fs.readFileSync(path.join(TLS_DIR, 'server.key')),
  cert: fs.readFileSync(path.join(TLS_DIR, 'server.crt')),
  minVersion: 'TLSv1.2'
};

function writeJson(res, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders
  });
  res.end(body);
}

function writeText(res, status, text, extraHeaders = {}) {
  const body = String(text);
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders
  });
  res.end(body);
}

function isLoopbackAddress(address) {
  const normalized = String(address || '').replace(/^::ffff:/, '');
  return normalized === '127.0.0.1' || normalized === '::1';
}

function sendHtml(res, status, html) {
  const body = Buffer.from(html);
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  });
  res.end(body);
}

function sendSetupPage(res, token) {
  const file = path.join(APP_DIR, 'public', 'setup.html');
  const html = fs.readFileSync(file, 'utf8').replace('__SETUP_TOKEN__', token);
  sendHtml(res, 200, html);
}

function createSetupToken(remoteAddress) {
  const now = Date.now();
  for (const [token, entry] of setupTokens) {
    if (entry.expiresAt <= now) setupTokens.delete(token);
  }
  while (setupTokens.size >= 128) setupTokens.delete(setupTokens.keys().next().value);
  const token = randomBytes(32).toString('base64url');
  setupTokens.set(token, { remoteAddress: String(remoteAddress || ''), expiresAt: now + SETUP_TOKEN_TTL_MS });
  return token;
}

function hasSetupToken(token, remoteAddress) {
  const entry = setupTokens.get(token);
  return Boolean(entry && entry.expiresAt > Date.now() && entry.remoteAddress === String(remoteAddress || ''));
}

function consumeSetupToken(token, remoteAddress) {
  if (!hasSetupToken(token, remoteAddress)) return false;
  setupTokens.delete(token);
  return true;
}

function isAllowedLocalSetupOrigin(origin, host) {
  if (!HTTP_ALLOWED_HOSTS.includes(String(host || '').toLowerCase())) return false;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:'
      && parsed.origin === origin
      && ['localhost', '127.0.0.1'].includes(parsed.hostname.toLowerCase())
      && HTTP_ALLOWED_HOSTS.includes(parsed.host.toLowerCase());
  } catch {
    return false;
  }
}

function sendSetupComplete(res) {
  sendHtml(res, 200, `<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Selesai</title><body style="font:16px system-ui;background:#080b14;color:#edf2ff;padding:24px"><h1>Password tersimpan</h1><p>Hash password tersimpan di perangkat ini; teks password tidak disimpan.</p><p>Sekarang buka <a href="https://${PRIMARY_LAN_IP}:${TLS_PORT}/">https://${PRIMARY_LAN_IP}:${TLS_PORT}/</a> dari Redmi setelah memasang sertifikat Codepall.</p></body></html>`);
}

async function readFormBody(req, maxBytes = 8192) {
  const contentType = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/x-www-form-urlencoded') throw new Error('Form tidak valid.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Form terlalu besar.');
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function savePasswordRecord(password) {
  const record = createPasswordRecord(password);
  const directory = path.dirname(AUTH_FILE);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(directory, 0o700); } catch {}
  const fd = fs.openSync(AUTH_FILE, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(record));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try { fs.chmodSync(AUTH_FILE, 0o600); } catch {}
  return record;
}

function secureHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
}

function requestSession(req) {
  return sessions.has(getSessionCookie(req.headers.cookie));
}

function originAllowed(req) {
  return isAllowedHttpsOrigin(req.headers.origin, req.headers.host, HTTPS_ALLOWED_HOSTS);
}

async function readJsonBody(req, maxBytes = 8192) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Permintaan terlalu besar.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function proxyToApp(req, res) {
  const hopByHop = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect']);
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) =>
    !hopByHop.has(name) && !['cookie', 'authorization', 'referer', 'origin', 'host'].includes(name) && !name.startsWith('x-forwarded-')));
  headers.host = `127.0.0.1:${BACKEND_PORT}`;
  headers.origin = `http://127.0.0.1:${BACKEND_PORT}`;
  const upstream = http.request({
    hostname: '127.0.0.1',
    port: BACKEND_PORT,
    path: req.url,
    method: req.method,
    headers,
    timeout: 120000
  }, upstreamRes => {
    const responseHeaders = { ...upstreamRes.headers };
    for (const name of hopByHop) delete responseHeaders[name];
    responseHeaders['cache-control'] = 'no-store';
    responseHeaders['x-content-type-options'] = 'nosniff';
    responseHeaders['referrer-policy'] = 'no-referrer';
    res.writeHead(upstreamRes.statusCode || 502, responseHeaders);
    upstreamRes.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy(new Error('Waktu tunggu server Codepall habis.')));
  upstream.on('error', () => {
    if (!res.headersSent) writeJson(res, 502, { error: 'Server Codepall belum siap.' });
    else res.destroy();
  });
  req.pipe(upstream);
}

function sendLoginPage(res) {
  const file = path.join(APP_DIR, 'public', 'login.html');
  const body = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  });
  res.end(body);
}

async function handleHttps(req, res) {
  secureHeaders(res);
  if (!HTTPS_ALLOWED_HOSTS.includes(String(req.headers.host || '').toLowerCase())) {
    return writeJson(res, 421, { error: 'Nama host tidak diizinkan.' });
  }
  let pathname;
  try { pathname = new URL(req.url, `https://${req.headers.host}`).pathname; }
  catch { return writeJson(res, 400, { error: 'Alamat permintaan tidak valid.' }); }

  if (req.method === 'GET' && pathname === '/login') {
    if (!AUTH_RECORD) return writeText(res, 503, 'Atur password dari browser di HP Codepall: http://127.0.0.1:3030/setup');
    return sendLoginPage(res);
  }
  if (req.method === 'GET' && pathname === '/auth/status') {
    return writeJson(res, 200, { authenticated: requestSession(req) });
  }

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !originAllowed(req)) {
    return writeJson(res, 403, { error: 'Permintaan lintas situs ditolak.' });
  }

  if (req.method === 'POST' && pathname === '/auth/login') {
    if (!AUTH_RECORD) return writeJson(res, 503, { error: 'Password belum diatur di HP yang menjalankan Codepall.' });
    const contentType = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
    if (contentType !== 'application/json') return writeJson(res, 415, { error: 'Format login tidak valid.' });
    const ip = req.socket.remoteAddress || 'unknown';
    if (loginLimiter.blocked(ip)) return writeJson(res, 429, { error: 'Terlalu banyak percobaan. Coba lagi beberapa menit.' });
    let body;
    try { body = await readJsonBody(req); }
    catch { loginLimiter.fail(ip); return writeJson(res, 400, { error: 'Permintaan login tidak valid.' }); }
    if (!verifyPassword(body?.password, AUTH_RECORD)) {
      loginLimiter.fail(ip);
      return writeJson(res, 401, { error: 'Password tidak cocok.' });
    }
    loginLimiter.success(ip);
    const token = sessions.create();
    return writeJson(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(token) });
  }

  if (req.method === 'POST' && pathname === '/auth/logout') {
    sessions.revoke(getSessionCookie(req.headers.cookie));
    return writeJson(res, 200, { ok: true }, { 'Set-Cookie': clearedSessionCookie() });
  }

  if (!requestSession(req)) {
    if (pathname.startsWith('/api/')) return writeJson(res, 401, { error: 'Sesi berakhir. Masuk lagi ke Codepall.' });
    res.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' });
    return res.end();
  }

  if (isBlockedAndroidRoute(req.method, req.url)) {
    return writeJson(res, 403, { error: 'Pemantauan dan kendali aplikasi Android tidak tersedia dari Codepall web.' });
  }

  return proxyToApp(req, res);
}

async function handleLocalSetup(req, res, host) {
  if (AUTH_RECORD) return writeText(res, 410, 'Pengaturan password sudah selesai.');
  if (req.method === 'GET') return sendSetupPage(res, createSetupToken(req.socket.remoteAddress));
  if (req.method !== 'POST') return writeText(res, 405, 'Metode tidak diizinkan.');
  if (!isAllowedLocalSetupOrigin(req.headers.origin, host)) return writeText(res, 403, 'Asal permintaan tidak cocok.');
  let form;
  try { form = await readFormBody(req); }
  catch { return writeText(res, 400, 'Form setup tidak valid.'); }
  const setupTokensInForm = form.getAll('setupToken');
  const setupToken = setupTokensInForm.length === 1 ? setupTokensInForm[0] : '';
  if (!hasSetupToken(setupToken, req.socket.remoteAddress)) return writeText(res, 403, 'Token setup tidak valid atau kedaluwarsa. Muat ulang halaman.');
  const passwords = form.getAll('password');
  const confirmations = form.getAll('confirm');
  const password = passwords.length === 1 ? passwords[0] : '';
  const confirm = confirmations.length === 1 ? confirmations[0] : '';
  if (password.length < 16 || password.length > 256 || password !== confirm) {
    return writeText(res, 400, 'Password harus sama dan panjangnya 16–256 karakter.');
  }
  if (!consumeSetupToken(setupToken, req.socket.remoteAddress)) return writeText(res, 403, 'Token setup sudah dipakai. Muat ulang halaman.');
  try {
    const record = savePasswordRecord(password);
    AUTH_RECORD = record;
    return sendSetupComplete(res);
  } catch (error) {
    if (error.code === 'EEXIST') AUTH_RECORD = readAuthRecord();
    return writeText(res, 409, 'Password sudah diatur atau penyimpanan gagal.');
  }
}

const httpsServer = https.createServer(tlsOptions, (req, res) => {
  handleHttps(req, res).catch(() => {
    if (!res.headersSent) writeJson(res, 500, { error: 'Terjadi kesalahan saat memproses permintaan.' });
    else res.destroy();
  });
});

const httpRedirectServer = http.createServer((req, res) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (!HTTP_ALLOWED_HOSTS.includes(host)) return writeText(res, 421, 'Host tidak diizinkan.');
  let requestPath = '';
  try { requestPath = new URL(req.url, `http://${host}`).pathname; } catch {}
  const setupHost = host.split(':')[0];
  if (requestPath === '/setup' && isLoopbackAddress(req.socket.remoteAddress)
    && ['localhost', '127.0.0.1'].includes(setupHost)) {
    handleLocalSetup(req, res, host).catch(() => {
      if (!res.headersSent) writeText(res, 500, 'Tidak bisa memproses setup.');
      else res.destroy();
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return writeText(res, 426, 'Gunakan HTTPS untuk permintaan ini.');
  const bareHost = host.replace(/:\d+$/, '');
  const targetHost = ['localhost', '127.0.0.1'].includes(bareHost) ? bareHost : PRIMARY_LAN_IP;
  res.writeHead(308, {
    Location: `https://${targetHost}:${TLS_PORT}/login`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end();
});

httpsServer.listen(TLS_PORT, HOST, () => {
  console.log(`Codepall HTTPS gateway ready at https://${PRIMARY_LAN_IP}:${TLS_PORT}`);
});
httpRedirectServer.listen(REDIRECT_PORT, HOST, () => {
  console.log(`HTTP redirects to the protected HTTPS gateway on port ${REDIRECT_PORT}`);
});

for (const server of [httpsServer, httpRedirectServer]) {
  server.on('error', error => {
    console.error(`Codepall secure gateway error: ${error.code || error.message}`);
    process.exitCode = 1;
  });
}

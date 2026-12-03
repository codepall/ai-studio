import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function request({ secure, port, hostname = '127.0.0.1', path: requestPath, method = 'GET', headers = {}, body }) {
  const client = secure ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request({
      hostname,
      port,
      path: requestPath,
      method,
      headers,
      rejectUnauthorized: false
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function getLanIp() {
  const addresses = Object.values(os.networkInterfaces()).flatMap(items => items || [])
    .filter(item => !item.internal && item.family === 'IPv4')
    .map(item => item.address);
  return addresses.find(ip => /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(ip)) || addresses[0];
}

test('secure gateway confines setup to loopback, authenticates the app, and blocks unknown Android routes', { timeout: 15000 }, async t => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const tempRoot = process.env.TMPDIR || '/root/.hermes/cache/scratch';
  fs.mkdirSync(tempRoot, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(tempRoot, 'codepall-gateway-test-'));
  const authFile = path.join(tempDir, 'auth.json');
  const tlsPort = await freePort();
  const httpPort = await freePort();
  let upstreamHeaders;
  const upstream = http.createServer((req, res) => {
    upstreamHeaders = req.headers;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('mock-codepall-app');
  });
  const backendPort = await listen(upstream);
  let gateway;
  let stderr = '';
  const startGateway = () => {
    gateway = spawn(process.execPath, ['secure-gateway.mjs'], {
      cwd: root,
      env: {
        ...process.env,
        CODEPALL_HOST: '127.0.0.1',
        CODEPALL_HTTPS_PORT: String(tlsPort),
        CODEPALL_HTTP_PORT: String(httpPort),
        CODEPALL_BACKEND_PORT: String(backendPort),
        CODEPALL_AUTH_FILE: authFile,
        CODEPALL_TLS_DIR: '/root/.hermes/codepall-tls'
      },
      stdio: ['ignore', 'ignore', 'pipe']
    });
    gateway.stderr.on('data', chunk => { stderr += chunk.toString(); });
  };
  const stopGateway = async () => {
    if (!gateway || gateway.exitCode !== null) return;
    gateway.kill('SIGTERM');
    await new Promise(resolve => {
      const timeout = setTimeout(() => { gateway.kill('SIGKILL'); resolve(); }, 1500);
      gateway.once('exit', () => { clearTimeout(timeout); resolve(); });
    });
  };

  t.after(async () => {
    await stopGateway();
    await new Promise(resolve => upstream.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  startGateway();
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (gateway.exitCode !== null) throw new Error(`Gateway exited early: ${stderr}`);
    try {
      await request({ secure: true, port: tlsPort, path: '/login', headers: { Host: `127.0.0.1:${tlsPort}` } });
      ready = true;
      break;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  assert.equal(ready, true, `Gateway did not become ready: ${stderr}`);

  const lanIp = getLanIp();
  assert.ok(lanIp, 'test needs an active LAN IPv4 address');
  const loopbackHost = `127.0.0.1:${httpPort}`;
  const localSetup = await request({ secure: false, port: httpPort, path: '/setup', headers: { Host: loopbackHost } });
  assert.equal(localSetup.status, 200);
  assert.match(localSetup.body, /Atur password Codepall/);
  const setupToken = localSetup.body.match(/name="setupToken" value="([A-Za-z0-9_-]+)"/)?.[1];
  assert.ok(setupToken, 'local setup page must contain a one-time CSRF token');

  const lanSetup = await request({ secure: false, port: httpPort, path: '/setup', headers: { Host: `${lanIp}:${httpPort}` } });
  assert.equal(lanSetup.status, 308);
  assert.equal(lanSetup.headers.location, `https://${lanIp}:${tlsPort}/login`);
  assert.doesNotMatch(lanSetup.body, /Atur password Codepall/);

  const preAuthApi = await request({ secure: true, port: tlsPort, path: '/api/projects', headers: { Host: `127.0.0.1:${tlsPort}` } });
  assert.equal(preAuthApi.status, 401);
  const preAuthAndroid = await request({ secure: true, port: tlsPort, path: '/api/android/status', headers: { Host: `127.0.0.1:${tlsPort}` } });
  assert.equal(preAuthAndroid.status, 401);
  const preAuthMain = await request({ secure: true, port: tlsPort, path: '/', headers: { Host: `127.0.0.1:${tlsPort}` } });
  assert.equal(preAuthMain.status, 302);
  assert.equal(preAuthMain.headers.location, '/login');

  const password = randomBytes(20).toString('base64url');
  const crossSiteForm = new URLSearchParams({ password, confirm: password, setupToken }).toString();
  const crossSiteSetup = await request({
    secure: false, port: httpPort, path: '/setup', method: 'POST',
    headers: { Host: loopbackHost, Origin: 'https://untrusted.example', 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(crossSiteForm) },
    body: crossSiteForm
  });
  assert.equal(crossSiteSetup.status, 403);
  assert.equal(fs.existsSync(authFile), false);

  const invalidForm = new URLSearchParams({ password, confirm: `${password}wrong`, setupToken }).toString();
  const invalidSetup = await request({
    secure: false, port: httpPort, path: '/setup', method: 'POST',
    headers: { Host: loopbackHost, Origin: `http://${loopbackHost}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(invalidForm) },
    body: invalidForm
  });
  assert.equal(invalidSetup.status, 400);
  assert.equal(fs.existsSync(authFile), false);

  const form = new URLSearchParams({ password, confirm: password, setupToken }).toString();
  const setup = await request({
    secure: false, port: httpPort, path: '/setup', method: 'POST',
    headers: { Host: loopbackHost, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form) },
    body: form
  });
  assert.equal(setup.status, 200);
  assert.match(setup.body, /Password tersimpan/);
  const recordText = fs.readFileSync(authFile, 'utf8');
  assert.equal(recordText.includes(password), false);
  assert.equal(fs.statSync(authFile).mode & 0o777, 0o600);
  assert.equal((await request({ secure: false, port: httpPort, path: '/setup', headers: { Host: loopbackHost } })).status, 410);

  const httpsHost = `${lanIp}:${tlsPort}`;
  const loginHeaders = { Host: httpsHost, Origin: `https://${httpsHost}`, 'Content-Type': 'application/json' };
  const badOrigin = await request({ secure: true, port: tlsPort, path: '/auth/login', method: 'POST', headers: { ...loginHeaders, Origin: 'https://untrusted.example' }, body: JSON.stringify({ password }) });
  assert.equal(badOrigin.status, 403);
  const badPassword = await request({ secure: true, port: tlsPort, path: '/auth/login', method: 'POST', headers: loginHeaders, body: JSON.stringify({ password: 'not-the-password' }) });
  assert.equal(badPassword.status, 401);
  const login = await request({ secure: true, port: tlsPort, path: '/auth/login', method: 'POST', headers: loginHeaders, body: JSON.stringify({ password }) });
  assert.equal(login.status, 200);
  const cookie = String(login.headers['set-cookie']?.[0] || '').split(';', 1)[0];
  assert.match(login.headers['set-cookie']?.[0] || '', /HttpOnly/);
  assert.match(login.headers['set-cookie']?.[0] || '', /Secure/);
  assert.match(login.headers['set-cookie']?.[0] || '', /SameSite=Strict/);
  assert.ok(cookie.startsWith('codepall_session='));

  const main = await request({ secure: true, port: tlsPort, path: '/', headers: { Host: httpsHost, Cookie: cookie } });
  assert.equal(main.status, 200);
  assert.equal(main.body, 'mock-codepall-app');
  assert.equal(upstreamHeaders.cookie, undefined);
  assert.equal(upstreamHeaders.origin, `http://127.0.0.1:${backendPort}`);

  const unknownAndroid = await request({ secure: true, port: tlsPort, path: '/api/android/apps', headers: { Host: httpsHost, Cookie: cookie } });
  assert.equal(unknownAndroid.status, 403);
  const androidStatus = await request({ secure: true, port: tlsPort, path: '/api/android/status', headers: { Host: httpsHost, Cookie: cookie } });
  assert.equal(androidStatus.status, 200);
  assert.equal(androidStatus.body, 'mock-codepall-app');
  const pair = await request({ secure: true, port: tlsPort, path: '/api/android/pair', method: 'POST', headers: { ...loginHeaders, Cookie: cookie }, body: JSON.stringify({ host: lanIp, pairPort: 37000, connectPort: 41000, code: '123456' }) });
  assert.equal(pair.status, 200);
  const stop = await request({ secure: true, port: tlsPort, path: '/api/android/stop', method: 'POST', headers: { ...loginHeaders, Cookie: cookie }, body: JSON.stringify({ packageName: 'com.example.app' }) });
  assert.equal(stop.status, 200);

  const logout = await request({ secure: true, port: tlsPort, path: '/auth/logout', method: 'POST', headers: { ...loginHeaders, Cookie: cookie } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers['set-cookie']?.[0] || '', /Max-Age=0/);
  const afterLogout = await request({ secure: true, port: tlsPort, path: '/', headers: { Host: httpsHost, Cookie: cookie } });
  assert.equal(afterLogout.status, 302);
});

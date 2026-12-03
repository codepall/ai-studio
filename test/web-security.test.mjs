import test from 'node:test';
import assert from 'node:assert/strict';

let security;
try {
  security = await import('../web-security.mjs');
} catch {
  security = {};
}

test('password records verify only the matching password', () => {
  assert.equal(typeof security.createPasswordRecord, 'function');
  const record = security.createPasswordRecord('correct horse battery');
  assert.ok(record.salt);
  assert.ok(record.hash);
  assert.equal(security.verifyPassword('correct horse battery', record), true);
  assert.equal(security.verifyPassword('wrong password', record), false);
});

test('session store issues opaque expiring sessions and supports revocation', () => {
  assert.equal(typeof security.createSessionStore, 'function');
  let now = 1_000;
  const store = security.createSessionStore({ ttlMs: 500, now: () => now });
  const token = store.create();
  assert.equal(typeof token, 'string');
  assert.ok(token.length >= 40);
  assert.equal(store.has(token), true);
  now += 501;
  assert.equal(store.has(token), false);
  const second = store.create();
  assert.equal(store.revoke(second), true);
  assert.equal(store.has(second), false);
});

test('cookie parsing preserves a single opaque session token', () => {
  assert.equal(typeof security.parseCookies, 'function');
  assert.deepEqual(security.parseCookies('theme=dark; cp_session=abc123'), {
    theme: 'dark',
    cp_session: 'abc123'
  });
  assert.deepEqual(security.parseCookies('cp_session=bad%ZZ'), { cp_session: 'bad%ZZ' });
});

test('secure-origin validation requires HTTPS, matching host, and allowlisted host', () => {
  assert.equal(typeof security.isAllowedHttpsOrigin, 'function');
  const hosts = ['192.168.18.30:3443', '127.0.0.1:3443'];
  assert.equal(security.isAllowedHttpsOrigin('https://192.168.18.30:3443', '192.168.18.30:3443', hosts), true);
  assert.equal(security.isAllowedHttpsOrigin('http://192.168.18.30:3443', '192.168.18.30:3443', hosts), false);
  assert.equal(security.isAllowedHttpsOrigin('https://evil.example', '192.168.18.30:3443', hosts), false);
  assert.equal(security.isAllowedHttpsOrigin('https://192.168.18.30', '192.168.18.30:3443', hosts), false);
});

test('login throttling blocks repeated failures and resets after window', () => {
  assert.equal(typeof security.createLoginLimiter, 'function');
  let now = 10_000;
  const limiter = security.createLoginLimiter({ limit: 2, windowMs: 1000, now: () => now });
  assert.equal(limiter.blocked('192.168.18.44'), false);
  limiter.fail('192.168.18.44');
  limiter.fail('192.168.18.44');
  assert.equal(limiter.blocked('192.168.18.44'), true);
  now += 1001;
  assert.equal(limiter.blocked('192.168.18.44'), false);
});

test('pair request validation accepts only six digits and the configured server address', () => {
  assert.equal(typeof security.validatePairRequest, 'function');
  const addresses = ['192.168.18.30'];
  assert.deepEqual(security.validatePairRequest({ host: '192.168.18.30', pairPort: 37000, connectPort: 41000, code: '123456' }, addresses), {
    ok: true,
    host: '192.168.18.30',
    pairPort: 37000,
    connectPort: 41000,
    code: '123456'
  });
  assert.equal(security.validatePairRequest({ host: '192.168.18.99', pairPort: 37000, connectPort: 41000, code: '123456' }, addresses).ok, false);
  assert.equal(security.validatePairRequest({ host: '192.168.18.30', pairPort: 37000, connectPort: 41000, code: '12345x' }, addresses).ok, false);
  assert.equal(security.validatePairRequest({ host: '192.168.18.30', pairPort: 0, connectPort: 41000, code: '123456' }, addresses).ok, false);
});

test('remote gateway permits only authenticated Android status, pair, and single-app stop routes', () => {
  assert.equal(typeof security.isBlockedAndroidRoute, 'function');
  assert.equal(security.isBlockedAndroidRoute('GET', '/api/android/status'), false);
  assert.equal(security.isBlockedAndroidRoute('POST', '/api/android/pair'), false);
  assert.equal(security.isBlockedAndroidRoute('POST', '/api/android/stop'), false);
  assert.equal(security.isBlockedAndroidRoute('POST', '/api/android/stop?x=1'), false);
  assert.equal(security.isBlockedAndroidRoute('GET', '/api/android/stop'), true);
  assert.equal(security.isBlockedAndroidRoute('POST', '/api/android/apps'), true);
  assert.equal(security.isBlockedAndroidRoute('GET', '/api/android/apps'), true);
  assert.equal(security.isBlockedAndroidRoute('GET', '/api/android'), true);
  assert.equal(security.isBlockedAndroidRoute('POST', '/api/render-start'), false);
});

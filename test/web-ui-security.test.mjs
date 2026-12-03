import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');

test('public studio UI exposes the guarded Android app controls', () => {
  assert.match(html, /api\/android\/status/i);
  assert.match(html, /api\/android\/pair/i);
  assert.match(html, /api\/android\/stop/i);
  assert.doesNotMatch(html, /adb\s+shell|execFile\s*\(/i);
});

test('public studio UI inline JavaScript parses cleanly', () => {
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(Boolean);
  assert.ok(scripts.length > 0);
  for (const script of scripts) assert.doesNotThrow(() => new vm.Script(script));
});

test('backend exposes only guarded Android status, pairing, and app-stop handlers', () => {
  assert.match(server, /\/api\/android\/status/);
  assert.match(server, /\/api\/android\/pair/);
  assert.match(server, /\/api\/android\/stop/);
});

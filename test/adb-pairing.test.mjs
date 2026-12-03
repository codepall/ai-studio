import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

let pairing;
try {
  pairing = await import('../adb-pairing.mjs');
} catch {
  pairing = {};
}

function fakeSpawnFactory(observed, exitCode = 0, output = 'Successfully paired') {
  return (command, args, options) => {
    observed.command = command;
    observed.args = args;
    observed.options = options;
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    const chunks = [];
    child.stdin.on('data', chunk => chunks.push(chunk.toString()));
    child.stdin.on('finish', () => { observed.stdin = chunks.join(''); });
    queueMicrotask(() => {
      child.stdout.write(`${output}\n`);
      child.stdout.end();
      child.stderr.end();
      setImmediate(() => child.emit('close', exitCode));
    });
    return child;
  };
}

test('ADB pairing keeps the six-digit code off argv and passes it through stdin', async () => {
  assert.equal(typeof pairing.runAdbPairing, 'function');
  const observed = {};
  const execCalls = [];
  const result = await pairing.runAdbPairing({
    host: '192.168.18.30', pairPort: 37000, connectPort: 41000, code: '123456'
  }, {
    spawnImpl: fakeSpawnFactory(observed),
    execFileImpl: async (command, args) => {
      execCalls.push({ command, args });
      return { stdout: 'connected to 192.168.18.30:41000', stderr: '' };
    }
  });
  assert.equal(observed.command, 'adb');
  assert.deepEqual(observed.args, ['pair', '192.168.18.30:37000']);
  assert.equal(observed.stdin, '123456\n');
  assert.equal(JSON.stringify(observed.args).includes('123456'), false);
  assert.deepEqual(execCalls[0], { command: 'adb', args: ['connect', '192.168.18.30:41000'] });
  assert.equal(result.connected, true);
});

test('ADB pairing rejects malformed codes before starting a process', async () => {
  let spawned = false;
  await assert.rejects(() => pairing.runAdbPairing({
    host: '192.168.18.30', pairPort: 37000, connectPort: 41000, code: '12x456'
  }, { spawnImpl: () => { spawned = true; } }), /kode pairing/i);
  assert.equal(spawned, false);
});

test('ADB pairing redacts the code from returned command errors', async () => {
  await assert.rejects(() => pairing.runAdbPairing({
    host: '192.168.18.30', pairPort: 37000, connectPort: 41000, code: '123456'
  }, {
    spawnImpl: fakeSpawnFactory({}, 1, 'bad code 123456'),
    execFileImpl: async () => ({ stdout: '', stderr: '' })
  }), error => !error.message.includes('123456'));
});

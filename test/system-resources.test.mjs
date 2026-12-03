import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourceSnapshot } from '../system-resources.mjs';

test('resource view reports only system memory, Codepall memory, and its own active renders', () => {
  const snapshot = createResourceSnapshot({
    totalMemory: 1000,
    freeMemory: 250,
    pid: 42,
    uptimeSeconds: 12,
    processMemory: { rss: 100, heapUsed: 40, heapTotal: 60 },
    activeRenders: [{ projectId: 'p1', title: 'Preview', progress: 30, message: 'Frame 3/10' }]
  });
  assert.deepEqual(snapshot.systemMemory, { totalBytes: 1000, freeBytes: 250, usedBytes: 750 });
  assert.deepEqual(snapshot.codepall, { pid: 42, uptimeSeconds: 12, rssBytes: 100, heapUsedBytes: 40, heapTotalBytes: 60 });
  assert.deepEqual(snapshot.activeRenders, [{ projectId: 'p1', title: 'Preview', progress: 30, message: 'Frame 3/10' }]);
  assert.equal('runningApps' in snapshot, false);
});

test('resource view handles unknown memory values without negative numbers', () => {
  const snapshot = createResourceSnapshot({
    totalMemory: 0,
    freeMemory: 0,
    processMemory: {},
    activeRenders: []
  });
  assert.equal(snapshot.systemMemory.usedBytes, 0);
  assert.equal(snapshot.codepall.rssBytes, 0);
});

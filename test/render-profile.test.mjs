import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getRenderProfile, normalizeRenderSpeed, RENDER_SPEED_MODES } from '../render-profile.mjs';

test('balanced mode uses standard frame concurrency and encoder speed', () => {
  assert.deepEqual(getRenderProfile('balanced'), {
    mode: 'balanced',
    frameBatch: 4,
    ffmpegPreset: 'veryfast',
    svgSimplification: 'none',
    encoderArgs: ['-crf', '23']
  });
});

test('extreme mode uses available CPU workers without lowering the quality target', () => {
  const balanced = getRenderProfile('balanced');
  const extreme = getRenderProfile('extreme', 6);
  assert.deepEqual(extreme, {
    mode: 'extreme',
    frameBatch: 6,
    ffmpegPreset: balanced.ffmpegPreset,
    svgSimplification: balanced.svgSimplification,
    encoderArgs: balanced.encoderArgs
  });
  assert.deepEqual(getRenderProfile('extreme', 99).frameBatch, 8);
  assert.deepEqual(getRenderProfile('extreme', 2).frameBatch, 2);
  assert.deepEqual(getRenderProfile('extreme', 0).frameBatch, 6);
});

test('the render speed menu exposes exactly two modes', () => {
  assert.deepEqual(RENDER_SPEED_MODES, ['balanced', 'extreme']);
  assert.deepEqual(normalizeRenderSpeed('balanced'), 'balanced');
  assert.deepEqual(normalizeRenderSpeed('extreme'), 'extreme');
  assert.deepEqual(normalizeRenderSpeed('speed'), 'balanced');
  assert.deepEqual(normalizeRenderSpeed('unknown'), 'balanced');
  assert.deepEqual(normalizeRenderSpeed(null), 'balanced');
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const start = html.indexOf('<select id="setRenderSpeed"');
  const end = html.indexOf('</select>', start);
  const select = html.slice(start, end);
  const options = Array.from(select.matchAll(/<option value="([^"]+)"/g), match => match[1]);
  assert.deepEqual(options, [...RENDER_SPEED_MODES]);
});

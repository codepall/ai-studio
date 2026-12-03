import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCameraMotionToSvg,
  addCrayonTexture,
  syncSubtitleToNarration,
  captionMarginV,
  captionFontName,
  getStoryboardVisualGuardrails
} from '../render-visuals.mjs';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><rect width="1080" height="1920" fill="#24192b"/></svg>';

function cameraTransform(markup) {
  return markup.match(/data-codepall-camera="[^"]+" transform="([^"]+)"/)?.[1] || '';
}

test('local SVG camera motion changes the whole-scene transform over time', () => {
  const start = applyCameraMotionToSvg(svg, 'pan_right', 0, 1080, 1920);
  const end = applyCameraMotionToSvg(svg, 'pan_right', 1, 1080, 1920);
  assert.match(start, /data-codepall-camera="pan_right"/);
  assert.notEqual(cameraTransform(start), cameraTransform(end));
  assert.match(start, /<g[^>]*data-codepall-camera/);
  assert.match(end, /<\/g><\/svg>$/);
});

test('camera progress is clamped and unknown camera names get a safe motion', () => {
  const before = applyCameraMotionToSvg(svg, 'zoom_in', -2, 1080, 1920);
  const start = applyCameraMotionToSvg(svg, 'zoom_in', 0, 1080, 1920);
  const after = applyCameraMotionToSvg(svg, 'zoom_in', 3, 1080, 1920);
  const end = applyCameraMotionToSvg(svg, 'zoom_in', 1, 1080, 1920);
  assert.equal(cameraTransform(before), cameraTransform(start));
  assert.equal(cameraTransform(after), cameraTransform(end));
  assert.match(applyCameraMotionToSvg(svg, 'unknown', 0.5, 1080, 1920), /data-codepall-camera="static_breathe"/);
});

test('crayon texture is deterministic, varied, and limited to crayon styles', () => {
  const style = 'Buku Gambar Krayon (Crayon Picture Book)';
  const textured = addCrayonTexture(svg, style, 'scene-2');
  const sameScene = addCrayonTexture(svg, style, 'scene-2');
  const otherScene = addCrayonTexture(svg, style, 'scene-3');
  assert.match(textured, /<pattern id="codepall_crayon_scene-2"[^>]*width="280" height="280"/);
  assert.match(textured, /fill="url\(#codepall_crayon_scene-2\)"/);
  const strokes = Array.from(textured.matchAll(/<path\b[^>]*d="([^"]+)"/g), match => match[1]);
  assert.equal(strokes.length, 44);
  assert.equal(new Set(strokes).size, 44);
  assert.equal(textured, sameScene);
  assert.notEqual(textured, otherScene);
  assert.doesNotMatch(textured, /feTurbulence/);
  assert.equal(addCrayonTexture(svg, 'Drama Sinematik', 'scene-2'), svg);
});

test('caption layout keeps bottom subtitles clear of the frame edge', () => {
  assert.equal(captionMarginV('bottom', 1920), 307);
  assert.equal(captionMarginV('top', 1920), 307);
  assert.equal(captionMarginV('center', 1920), 20);
});

test('thin caption styles use a sturdy font with filled glyphs', () => {
  assert.equal(captionFontName('pastel_vlog', 'Coming Soon'), 'Droid Sans');
  assert.equal(captionFontName('comic_punch', 'Coming Soon'), 'Droid Sans');
  assert.equal(captionFontName('tiktok_yellow', 'Droid Sans'), 'Droid Sans');
});

test('storyboard rules anchor chat UI and exact subtitles while preserving crayon texture', () => {
  const rules = getStoryboardVisualGuardrails('Buku Gambar Krayon (Crayon Picture Book)');
  assert.match(rules, /UI chat.*layar fisik HP/i);
  assert.match(rules, /subtitle.*sama persis.*narration/i);
  assert.match(rules, /tekstur.*krayon/i);
  assert.doesNotMatch(getStoryboardVisualGuardrails('Drama Sinematik'), /tekstur.*krayon/i);
});

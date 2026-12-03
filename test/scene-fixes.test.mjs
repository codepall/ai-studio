import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPhoneChatFix } from '../scene-fixes.mjs';

const original = {
  id: 3,
  headline: 'Layar Ramai, Hati Sunyi',
  narration: 'Sampai di kamar sepi, grup HP terus bunyi... tapi gak ada yang nyariin dia.',
  subtitle: 'Ringkasan lama.',
  visual_prompt: 'A group chat floating above a phone.',
  render_code: 'return "old";'
};

test('phone-chat fix keeps story text and moves every chat bubble inside the phone screen', () => {
  const fixed = applyPhoneChatFix(original);
  assert.equal(fixed.narration, original.narration);
  assert.equal(fixed.subtitle, original.subtitle);
  assert.match(fixed.visual_prompt, /inside the phone screen/i);
  assert.match(fixed.render_code, /<clipPath id="phoneScreen_3"/);
  assert.match(fixed.render_code, /clip-path="url\(#phoneScreen_3\)"/);
  assert.match(fixed.render_code, /Besok ke kantin\?/);
  assert.doesNotMatch(fixed.visual_prompt, /floating above/i);
  assert.equal(original.visual_prompt, 'A group chat floating above a phone.');
});

test('phone-chat scene code evaluates at start, middle, and end without leaving SVG or malformed structure', () => {
  const fixed = applyPhoneChatFix(original);
  const render = new Function('p','t','w','h','scene','lerp','clamp','easeOut','easeInOut','esc', fixed.render_code);
  const helpers = {
    lerp: (a,b,x) => a+(b-a)*x,
    clamp: (x,a,b) => Math.max(a,Math.min(b,x)),
    easeOut: x => 1-Math.pow(1-x,3),
    easeInOut: x => x<0.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2,
    esc: s => String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  };
  for (const p of [0, 0.5, 1]) {
    const svg = render(p, p*6, 1080, 1920, original, helpers.lerp, helpers.clamp, helpers.easeOut, helpers.easeInOut, helpers.esc);
    assert.match(svg, /^<svg\b/);
    assert.match(svg, /<\/svg>$/);
    assert.match(svg, /phoneScreen_3/);
    assert.match(svg, /Besok ke kantin\?/);
  }
});

const CAMERA_PRESETS = new Set([
  'zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'tilt_up', 'tilt_down',
  'diagonal_dr', 'diagonal_ul', 'handheld_shake', 'static_breathe'
]);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min));
}

function fmt(value) {
  return Number(value).toFixed(2).replace(/\.00$/, '');
}

export function cameraTransform(camera, progress, width, height) {
  const p = clamp(progress, 0, 1);
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const mode = CAMERA_PRESETS.has(camera) ? camera : 'static_breathe';
  let scale = 1.07;
  let tx = 0;
  let ty = 0;
  let angle = 0;

  switch (mode) {
    case 'zoom_in': scale = 1.015 + 0.055 * p; break;
    case 'zoom_out': scale = 1.07 - 0.055 * p; break;
    case 'pan_right': tx = -w * 0.035 * p; break;
    case 'pan_left': tx = w * 0.035 * p; break;
    case 'tilt_up': ty = h * 0.035 * p; break;
    case 'tilt_down': ty = -h * 0.035 * p; break;
    case 'diagonal_dr': tx = -w * 0.025 * p; ty = -h * 0.025 * p; break;
    case 'diagonal_ul': tx = w * 0.025 * p; ty = h * 0.025 * p; break;
    case 'handheld_shake':
      tx = Math.sin(p * Math.PI * 10) * w * 0.004;
      ty = Math.cos(p * Math.PI * 8) * h * 0.003;
      angle = Math.sin(p * Math.PI * 10) * 0.45;
      break;
    case 'static_breathe': scale = 1.055 + 0.012 * Math.sin(p * Math.PI); break;
  }

  const cx = w / 2;
  const cy = h / 2;
  return `translate(${fmt(tx)} ${fmt(ty)}) translate(${fmt(cx)} ${fmt(cy)}) rotate(${fmt(angle)}) scale(${fmt(scale)}) translate(${fmt(-cx)} ${fmt(-cy)})`;
}

export function applyCameraMotionToSvg(svg, camera, progress, width, height) {
  if (typeof svg !== 'string') return svg;
  const rootMatch = svg.match(/<svg\b[^>]*>/i);
  const closeIndex = svg.toLowerCase().lastIndexOf('</svg>');
  if (!rootMatch || closeIndex < rootMatch.index + rootMatch[0].length) return svg;
  const mode = CAMERA_PRESETS.has(camera) ? camera : 'static_breathe';
  const transform = cameraTransform(mode, progress, width, height);
  const openEnd = rootMatch.index + rootMatch[0].length;
  return `${svg.slice(0, openEnd)}<g data-codepall-camera="${mode}" transform="${transform}">${svg.slice(openEnd, closeIndex)}</g>${svg.slice(closeIndex)}`;
}

function seededRandom(text) {
  let state = 2166136261;
  for (const char of String(text)) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export function addCrayonTexture(svg, style, sceneId = 'scene') {
  if (typeof svg !== 'string' || !/(?:crayon|krayon)/i.test(String(style || ''))) return svg;
  const closeIndex = svg.toLowerCase().lastIndexOf('</svg>');
  if (closeIndex < 0) return svg;
  const safeId = String(sceneId).replace(/[^a-zA-Z0-9_-]/g, '_') || 'scene';
  const id = `codepall_crayon_${safeId}`;
  const random = seededRandom(safeId);
  const strokes = Array.from({ length: 44 }, () => {
    const x = 8 + random() * 220;
    const y = 8 + random() * 264;
    const length = 6 + random() * 34;
    const curve = (random() - 0.5) * 4.5;
    const drift = (random() - 0.5) * 3.5;
    const color = random() < 0.68 ? '#fff7d6' : '#24192b';
    const opacity = (0.20 + random() * 0.18).toFixed(2);
    const width = (0.55 + random() * 0.9).toFixed(2);
    const d = `M${x.toFixed(1)} ${y.toFixed(1)}q${(length * 0.42).toFixed(1)} ${curve.toFixed(1)} ${(length * 0.55).toFixed(1)} ${drift.toFixed(1)}t${(length * 0.45).toFixed(1)} ${(-curve * 0.35).toFixed(1)}`;
    return `<path d="${d}" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${width}" stroke-linecap="round"/>`;
  }).join('');
  const texture = `<defs><pattern id="${id}" patternUnits="userSpaceOnUse" width="280" height="280" patternTransform="rotate(-4 140 140)">${strokes}</pattern></defs><rect x="0" y="0" width="100%" height="100%" fill="url(#${id})" opacity=".4" pointer-events="none"/>`;
  return `${svg.slice(0, closeIndex)}${texture}${svg.slice(closeIndex)}`;
}

export function syncSubtitleToNarration(scene, spokenText) {
  const text = String(spokenText ?? scene?.narration ?? scene?.subtitle ?? '').trim();
  return { ...scene, subtitle: text };
}

export function captionMarginV(position, height) {
  const h = Math.max(1, Number(height) || 1);
  return position === 'center' ? 20 : Math.round(h * 0.16);
}

export function captionFontName(style, requestedFont) {
  if (style === 'pastel_vlog' || style === 'comic_punch') return 'Droid Sans';
  return requestedFont || 'Droid Sans';
}

export function getStoryboardVisualGuardrails(style = '') {
  const base = [
    '- Jika adegan memuat HP/chat, UI chat harus berada di layar fisik HP; jangan mengambangkan panel chat terpisah kecuali diminta.',
    '- Jelaskan posisi tokoh, benda, dan layar secara eksplisit agar hubungan visual terbaca; jangan memotong tokoh tanpa alasan komposisi.',
    '- Field "subtitle" harus sama persis dengan narration setelah pembersihan arahan panggung, bukan ringkasan, agar cocok dengan suara.'
  ].join(String.fromCharCode(10));
  const crayon = /crayon|krayon/i.test(String(style || ''))
    ? String.fromCharCode(10) + '- Tekstur krayon harus terlihat lewat goresan wax/pensil, serat kertas, dan outline organik; jangan hanya mengandalkan bentuk vektor datar atau filter distorsi.'
    : '';
  return `${base}${crayon}`;
}

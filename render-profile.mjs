export const RENDER_SPEED_MODES = Object.freeze(['balanced', 'extreme']);

const RENDER_PROFILES = {
  balanced: {
    mode: 'balanced',
    frameBatch: 4,
    ffmpegPreset: 'veryfast',
    svgSimplification: 'none',
    encoderArgs: ['-crf', '23']
  },
  extreme: {
    mode: 'extreme',
    frameBatch: 8,
    ffmpegPreset: 'veryfast',
    svgSimplification: 'none',
    encoderArgs: ['-crf', '23']
  }
};

export function normalizeRenderSpeed(mode) {
  return RENDER_SPEED_MODES.includes(mode) ? mode : 'balanced';
}

export function getRenderProfile(mode, parallelism = 6) {
  const normalized = normalizeRenderSpeed(mode);
  const profile = RENDER_PROFILES[normalized];
  const availableWorkers = Math.floor(Number(parallelism)) || 6;
  const frameBatch = normalized === 'extreme'
    ? Math.max(1, Math.min(8, availableWorkers))
    : profile.frameBatch;
  return { ...profile, frameBatch, encoderArgs: [...profile.encoderArgs] };
}

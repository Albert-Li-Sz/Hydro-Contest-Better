import { playbackPace } from './playback-model.js';

export const PLAYBACK_SPEEDS = [
  { value: 2, label: '慢' }, { value: 4, label: '中' }, { value: 8, label: '快' },
];

export function playbackSpeedOption(speed) {
  const pace = playbackPace(speed);
  return PLAYBACK_SPEEDS.find(option => playbackPace(option.value) === pace) ?? PLAYBACK_SPEEDS[1];
}

export const PLAYBACK_DEFAULTS = Object.freeze({ autoplay: false, autoplaySpeed: 4, autoStopAtMedals: true });

function boolean(value, fallback) {
  if (value == null || value === '') return fallback;
  if (typeof value === 'string') return ['true', '1', 'yes', 'on'].includes(value.trim().toLowerCase());
  return Boolean(value);
}

export function normalizePlaybackOptions(raw = {}) {
  const speed = Number(raw.autoplaySpeed);
  return {
    autoplay: boolean(raw.autoplay, PLAYBACK_DEFAULTS.autoplay),
    autoplaySpeed: raw.autoplaySpeed != null && raw.autoplaySpeed !== '' && Number.isFinite(speed) && speed > 0
      ? Math.max(0.25, Math.min(16, speed)) : PLAYBACK_DEFAULTS.autoplaySpeed,
    autoStopAtMedals: boolean(raw.autoStopAtMedals, PLAYBACK_DEFAULTS.autoStopAtMedals),
  };
}

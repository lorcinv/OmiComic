import { holdDisplaySampling } from './displaySampling';

// Adapted to Omi's persistent web/native surfaces from EhViewer's SmoothScaler
// and SmoothScroller timing. Copyright 2016 Hippo Seven, Apache-2.0.
// Source and license: licenses/reader-motion-EhViewer-NOTICE.txt.
export function zoomRestoreProgress(progress: number) {
  if (progress <= 0 || progress >= 1) return progress;
  // LinearOutSlowInInterpolator: cubic-bezier(0, 0, .2, 1).
  let low = 0, high = 1;
  for (let i = 0; i < 16; i++) {
    const t = (low + high) / 2;
    if (.6 * t * t + .4 * t * t * t < progress) low = t;
    else high = t;
  }
  const t = (low + high) / 2;
  return t * t * (3 - 2 * t);
}

export const pageSettleProgress = (progress: number) => 1 - (1 - progress) ** 5;

export const pageTurnProgress = (t: number) => 1 - (1 - t) ** 3;

export function pageTurnMotion(remaining: number, width: number, velocity: number) {
  const fraction = Math.min(1, Math.abs(remaining) / Math.max(1, width));
  const base = 220 + 120 * fraction;
  const vDuration = remaining * velocity > 0 && Math.abs(velocity) > .3
    ? 3 * Math.abs(remaining) / Math.abs(velocity) : base;
  return { duration: Math.max(180, Math.min(340, base, vDuration)), progress: pageTurnProgress };
}

/** Positions are fractions of the width. Velocity is in CSS pixels/ms. */
export function pageSettleDuration(from: number, to: number, width: number, velocity: number) {
  const distance = Math.abs(to - from) * width;
  const influence = width / 2 * (1 + Math.sin((Math.min(1, distance / width) - .5) * .47123894));
  const follows = (to - from) * velocity > 0 && Math.abs(velocity) > .4;
  return Math.max(120, Math.min(360, follows ? 4 * influence / Math.abs(velocity) : (distance / width + 1) * 160));
}

export function pageSettleFrames(from: number, to: number) {
  return Array.from({ length: 33 }, (_, i) => from + (to - from) * pageSettleProgress(i / 32));
}

/** Each frame updates real geometry, including Android's separate Canvas.
 * Cancelling leaves the last presented position available to the next gesture. */
export function animateReaderMotion(duration: number, update: (progress: number) => void, complete = () => {}) {
  const release = holdDisplaySampling(), started = performance.now();
  let frame = 0, running = true;
  const cancel = () => {
    if (!running) return;
    running = false; cancelAnimationFrame(frame); release();
  };
  const tick = (now: number) => {
    if (!running) return;
    const progress = Math.min(1, Math.max(0, (now - started) / duration));
    update(progress);
    if (progress < 1) frame = requestAnimationFrame(tick);
    else { cancel(); complete(); }
  };
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    update(1); cancel(); complete();
  } else frame = requestAnimationFrame(tick);
  return cancel;
}

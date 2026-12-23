export const DESKTOP_PREVIEW_MAX_EDGE = 360;
export const DESKTOP_COVER_MIN_EDGE = 576;
export const DESKTOP_COVER_MAX_EDGE = 720;

export function coverSampleSize(width: number, height: number, minEdge = DESKTOP_COVER_MIN_EDGE): number {
  const max = Math.max(width, height);
  let sample = 1;
  while (Math.floor(max / (sample * 2)) >= minEdge) sample *= 2;
  return sample;
}

export function coverTargetSize(
  width: number,
  height: number,
  maxEdge = DESKTOP_COVER_MAX_EDGE,
): { width: number; height: number } {
  const max = Math.max(width, height);
  if (max <= maxEdge) return { width, height };
  const scale = maxEdge / max;
  return {
    width: Math.min(maxEdge, Math.max(1, Math.round(width * scale))),
    height: Math.min(maxEdge, Math.max(1, Math.round(height * scale))),
  };
}

export function resolveDesktopCoverSize(
  width: number,
  height: number,
  minEdge = DESKTOP_COVER_MIN_EDGE,
  maxEdge = DESKTOP_COVER_MAX_EDGE,
): { width: number; height: number } {
  const sample = coverSampleSize(width, height, minEdge);
  const sampledWidth = Math.max(1, Math.floor(width / sample));
  const sampledHeight = Math.max(1, Math.floor(height / sample));
  if (Math.max(sampledWidth, sampledHeight) <= maxEdge) {
    return { width: sampledWidth, height: sampledHeight };
  }
  return coverTargetSize(width, height, maxEdge);
}

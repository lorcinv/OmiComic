export type PanoramaBatch = { id: number, due: number };
type Timer = { current: PanoramaBatch | null };

export function cancelPanoramaBatch(timer: Timer) {
  if (!timer.current) return;
  window.clearTimeout(timer.current.id);
  timer.current = null;
}

// Far results share one batch. A newly visible neighbour can advance its deadline.
export function schedulePanoramaBatch(timer: Timer, moving: boolean, center: number,
  pages: Iterable<number>, flush: () => void, immediateVisible = true) {
  const now = performance.now();
  if (!immediateVisible && timer.current && timer.current.due <= now + 16) return;
  let delay = 16;
  if (moving) {
    delay = 80;
    for (const index of pages) {
      const distance = Math.abs(index - center);
      if (immediateVisible && distance <= 1) { delay = 0; break; }
      if (distance <= 2) delay = 16;
    }
  }
  if (timer.current && timer.current.due <= now + delay) return;
  cancelPanoramaBatch(timer);
  const batch = { due: now + delay, id: window.setTimeout(() => {
    if (timer.current !== batch) return;
    timer.current = null;
    flush();
  }, delay) };
  timer.current = batch;
}

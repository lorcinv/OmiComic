type DisplayPageSource = { url: string; width: number; height: number };
type Source = HTMLImageElement | HTMLCanvasElement | DisplayPageSource;
type Task = { id: number; source: Source; url: string; width: number; height: number; desktop: boolean; urgent: boolean; cancelled: boolean; parallelPixels: number; discard?: () => void; shortenDeadline?: () => void; finish: (bitmap: ImageBitmap) => void; failed?: (useImage?: boolean) => void };
type Lane = { worker: Worker | null; task: Task | null; timer: number };
const lanes: Lane[] = Array.from({ length: 2 }, () => ({ worker: null, task: null, timer: 0 }));
let sequence = 0, resume = 0;
const queue: Task[] = [];
// Count both original pixel buffers, independently of the reader's cache.
const PARALLEL_SOURCE_PIXELS = 48_000_000;
const WORKER_IDLE_MS = 15_000;
export function warmDisplaySampling() {
  if (typeof Worker === 'undefined') return;
  for (const lane of lanes) {
    if (lane.worker) continue;
    let worker: Worker;
    try { worker = lane.worker = new Worker(new URL('./displaySampling.worker.ts', import.meta.url), { type: 'module' }); }
    catch { return; } // The actual page request can still fall back to its image.
    worker.onerror = () => { if (lane.worker === worker && !lane.task) { worker.terminate(); lane.worker = null; clearTimeout(lane.timer); lane.timer = 0; } };
    lane.timer = window.setTimeout(() => { if (!lane.task) { lane.worker?.terminate(); lane.worker = null; lane.timer = 0; } }, WORKER_IDLE_MS);
  }
}
const commits: Array<{ run: () => void; urgent: boolean }> = [];
let commitFrame = 0;

export function queueDisplayRasterCommit(run: () => void, urgent = true) {
  const commit = { run, urgent };
  const later = urgent ? commits.findIndex(item => !item.urgent) : -1;
  if (later < 0) commits.push(commit);
  else commits.splice(later, 0, commit);
  if (!commitFrame) commitFrame = requestAnimationFrame(flushDisplayCommit);
  return () => {
    const index = commits.indexOf(commit);
    if (index < 0) return false;
    commits.splice(index, 1);
    return true;
  };
}

function flushDisplayCommit() {
  commitFrame = 0;
  const commit = commits.shift();
  try { commit?.run(); }
  finally { if (commits.length) commitFrame = requestAnimationFrame(flushDisplayCommit); }
}

// Decode image URLs in the worker even during long drags. Layout reads, canvas
// snapshots and parent cache accounting still wait for motion to settle.
const REST_MS = 160;
let holds = 0, restAt = 0, restTimer = 0;
const resting = new Set<() => void>();
function settle() {
  restTimer = 0;
  const wait = restAt - performance.now();
  if (wait > 0) { restTimer = window.setTimeout(settle, wait); return; }
  if (holds) return;
  restAt = 0;
  const runs = [...resting]; resting.clear();
  for (const run of runs) run();
  next();
}
export function displaySamplingMoving() { return holds > 0 || restTimer !== 0; }
export function noteDisplaySamplingMotion(quietMs = REST_MS) {
  restAt = Math.max(restAt, performance.now() + quietMs);
  if (!restTimer) restTimer = window.setTimeout(settle, REST_MS);
}
export function holdDisplaySampling() {
  holds++; noteDisplaySamplingMotion();
  let held = true;
  return () => { if (!held) return; held = false; holds--; noteDisplaySamplingMotion(); };
}
export function afterDisplaySamplingMotion(run: () => void) {
  if (!displaySamplingMoving()) { run(); return () => {}; }
  resting.add(run);
  return () => { resting.delete(run); };
}

export function displaySamplingSize(width: number, height: number, shownWidth: number, shownHeight: number, dpr: number) {
  const targetWidth = Math.max(1, Math.round(shownWidth * dpr)), targetHeight = Math.max(1, Math.round(shownHeight * dpr));
  // Never freeze an enlargement into a low-resolution display copy. Long pages
  // outside this bounded working surface keep the original/tiled renderer.
  if (![width,height,shownWidth,shownHeight,dpr].every(n => Number.isFinite(n) && n > 0)
    || targetWidth * targetHeight > 4_000_000 || targetWidth >= width || targetHeight >= height) return null;
  return { width: targetWidth, height: targetHeight };
}

function next() {
  if (resume) return;
  for (const lane of lanes) {
    if (lane.task) continue;
    const index = queue.findIndex(task => !displaySamplingMoving() || Boolean(task.url) && (task.urgent || !('url' in task.source)));
    const task = queue[index];
    const running = lanes.find(other => other.task)?.task;
    if (task && (!running || task.parallelPixels && running.parallelPixels
      && task.parallelPixels + running.parallelPixels <= PARALLEL_SOURCE_PIXELS)) {
      queue.splice(index, 1);
      start(lane, task);
    } else if (lane.worker && !lane.timer) {
      lane.timer = window.setTimeout(() => { lane.worker?.terminate(); lane.worker = null; lane.timer = 0; }, WORKER_IDLE_MS);
    }
  }
}

function start(lane: Lane, task: Task) {
  clearTimeout(lane.timer);
  lane.task = task;
  let worker: Worker;
  try { worker = lane.worker ??= new Worker(new URL('./displaySampling.worker.ts', import.meta.url), { type: 'module' }); }
  catch { lane.task = null; task.failed?.(); next(); return; }
  const done = () => {
    if (lane.task !== task) return;
    clearTimeout(lane.timer); lane.timer = 0; lane.task = null; task.shortenDeadline = undefined;
    // Let the completed page paint before another offscreen upload competes
    // with the compositor. Long drags still prepare the approaching pages.
    if (displaySamplingMoving()) {
      if (!resume) resume = window.setTimeout(() => { resume = 0; next(); }, 16);
    }
    else next();
  };
  const fail = () => {
    if (lane.task !== task) return;
    worker.terminate(); lane.worker = null;
    try { if (!task.cancelled) task.failed?.(); } finally { done(); }
  };
  worker.onmessage = (event: MessageEvent<{ id: number; bitmap?: ImageBitmap; recreate?: boolean; useImage?: boolean }>) => {
    const bitmap = event.data.bitmap;
    if (event.data.id !== task.id || lane.task !== task) { bitmap?.close(); return; }
    try {
      if (task.cancelled) bitmap?.close();
      else if (bitmap) {
        const deliver = () => { if (task.cancelled) bitmap.close(); else task.finish(bitmap); };
        if (task.url || !displaySamplingMoving()) deliver();
        else {
          const remove = afterDisplaySamplingMotion(() => { task.discard = undefined; deliver(); });
          task.discard = () => { remove(); bitmap.close(); };
        }
      } else task.failed?.(event.data.useImage);
    } finally {
      if (event.data.recreate) { worker.terminate(); lane.worker = null; }
      done();
    }
  };
  worker.onerror = fail;
  // A stalled visible fit must fall back before the entry handoff times out.
  // Offscreen work may still be waiting on a slow archive or storage device.
  if (task.desktop && !task.urgent) {
    task.shortenDeadline = () => {
      task.shortenDeadline = undefined;
      clearTimeout(lane.timer);
      lane.timer = window.setTimeout(fail, 3000);
    };
  }
  lane.timer = window.setTimeout(fail, task.desktop && task.urgent ? 3000 : 60000);
  // A full-resolution ImageBitmap upload can stall the UI for large desktop
  // pages even after img.decode(). Decode that authorized URL in the worker.
  const source = task.source;
  if ('url' in source) {
    if (!task.desktop || !task.url.startsWith('omicomic-image://page/')) { fail(); return; }
    try {
      worker.postMessage({ id: task.id, url: task.url, width: task.width, height: task.height, desktop: true,
        originalWidth: source.width, originalHeight: source.height });
    } catch { fail(); }
    return;
  }
  if (task.url && (task.desktop || displaySamplingMoving() || task.source instanceof HTMLImageElement && (!task.source.complete || !task.source.naturalWidth))) { worker.postMessage({ id: task.id, url: task.url, width: task.width, height: task.height, desktop:task.desktop }); return; }
  void (async () => {
    if (task.source instanceof HTMLImageElement) await task.source.decode();
    if (task.cancelled || lane.task !== task) { done(); return; }
    if (task.url && displaySamplingMoving()) { worker.postMessage({ id: task.id, url: task.url, width: task.width, height: task.height, desktop:task.desktop }); return; }
    // ImageBitmap can share the already-decoded source; no full-size Canvas or
    // PNG/data-URL encoding is introduced for large pages.
    const bitmap = await createImageBitmap(source,{premultiplyAlpha:'premultiply'});
    if (task.cancelled || lane.task !== task) { bitmap.close(); done(); return; }
    try { worker.postMessage({ id: task.id, bitmap, width: task.width, height: task.height, desktop:task.desktop }, [bitmap]); }
    catch (error) { bitmap.close(); throw error; }
  })().catch(() => { if (lane.task === task) { try { if (!task.cancelled) task.failed?.(); } finally { done(); } } });
}

export function queueDisplaySampling(source: Source, width: number, height: number, finish: Task['finish'], urgent = true, failed?: Task['failed'], desktop = false, parallelPixels = 0, serial = false) {
  const url = 'url' in source ? source.url : source instanceof HTMLImageElement ? source.currentSrc || source.src : '';
  const task: Task = {
    id: ++sequence, source, url: /^(?:omicomic-image:|blob:|data:image\/|https?:)/i.test(url) ? url : '',
    width, height, desktop, urgent, finish, failed, cancelled: false,
    parallelPixels: desktop && !serial ? parallelPixels || (source instanceof HTMLImageElement ? source.naturalWidth * source.naturalHeight : source.width * source.height) || width * height : 0,
  };
  // Pages on screen go ahead of pages prepared just outside it.
  const later = urgent ? queue.findIndex(queued => !queued.urgent) : -1;
  if (later >= 0) queue.splice(later, 0, task); else queue.push(task);
  next();
  const cancel = () => {
    if (task.cancelled) return;
    task.cancelled = true;
    task.shortenDeadline?.();
    task.discard?.(); task.discard = undefined;
    const index = queue.indexOf(task); if (index >= 0) queue.splice(index, 1);
    // Keep the source pixels charged until the worker has closed its bitmap.
    const lane = lanes.find(item => item.task === task);
    lane?.worker?.postMessage({ cancel: task.id });
    if (index >= 0) next();
  };
  return Object.assign(cancel, { prioritize(value: boolean) {
    task.urgent = value;
    if (value) task.shortenDeadline?.();
    const index = queue.indexOf(task);
    if (index < 0) return;
    queue.splice(index, 1);
    const later = value ? queue.findIndex(queued => !queued.urgent) : -1;
    if (later < 0) queue.push(task); else queue.splice(later, 0, task);
    next();
  } });
}

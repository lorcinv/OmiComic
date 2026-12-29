import { isAndroid } from '../platform';
import { afterDisplaySamplingMotion, displaySamplingMoving } from './displaySampling';

export interface ImageProcessingResult {
  bitmap?: ImageBitmap;
  blob?: Blob;
  error?: string;
}

export interface ImageProcessingOptions {
  urgent?: boolean;
  rank?: number;
  url?: string;
  targetWidth?: number;
  targetHeight?: number;
  cropX?: number;
  cropY?: number;
  cropWidth?: number;
  cropHeight?: number;
  cacheKey?: string;
}

export type ImageProcessingHandle = (() => void) & {
  prioritize?: (urgent: boolean, rank?: number) => void;
};

interface Work {
  id: number;
  cancelled: boolean;
  prepare: (() => Promise<ImageBitmap>) | null;
  url?: string;
  targetWidth?: number;
  targetHeight?: number;
  cropX?: number;
  cropY?: number;
  cropWidth?: number;
  cropHeight?: number;
  cacheKey?: string;
  denoise: number;
  sharpen: number;
  urgent: boolean;
  rank: number;
  discard?: () => void;
  finish: (result: ImageProcessingResult) => void;
}

interface Lane {
  worker: Worker | null;
  task: Work | null;
  idleTimer: number;
  deadlineTimer: number;
  cooldown: number;
  lastUrl: string;
  cachedKey: string;
}

const WORKER_IDLE_MS = 20_000;
const WORKER_DEADLINE_MS = 30_000;

function desiredLaneCount(): number {
  if (isAndroid()) return 1;
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  return Math.min(4, Math.max(2, Math.floor(cores / 2)));
}

let lanes: Lane[] = [];
const waiting: Work[] = [];
let sequence = 0;
let motionWake: (() => void) | null = null;
let motionCooldown = 0;

function scheduleMotionWake(): void {
  if (motionWake) return;
  motionWake = afterDisplaySamplingMotion(() => {
    motionWake = null;
    next();
  });
}

function ensureLanes(): Lane[] {
  const count = desiredLaneCount();
  while (lanes.length < count) {
    lanes.push({ worker: null, task: null, idleTimer: 0, deadlineTimer: 0, cooldown: 0, lastUrl: '', cachedKey: '' });
  }
  return lanes;
}

function compareWork(a: Work, b: Work): number {
  if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
  return (a.rank - b.rank) || (a.id - b.id);
}

function sortWaiting(): void {
  waiting.sort(compareWork);
}

function scheduleIdleShutdown(lane: Lane): void {
  window.clearTimeout(lane.idleTimer);
  lane.idleTimer = window.setTimeout(() => {
    if (!lane.task && lane.worker) {
      window.clearTimeout(lane.cooldown);
      lane.cooldown = 0;
      lane.worker.terminate();
      lane.worker = null;
      lane.lastUrl = '';
      lane.cachedKey = '';
      lane.idleTimer = 0;
    }
  }, WORKER_IDLE_MS);
}

export function warmImageProcessing(): void {
  if (typeof Worker === 'undefined') return;
  for (const lane of ensureLanes()) {
    if (lane.worker) continue;
    try {
      const worker = new Worker(new URL('./imageProcessing.worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = () => {
        if (lane.worker === worker && !lane.task) {
          worker.terminate();
          lane.worker = null;
          lane.lastUrl = '';
          lane.cachedKey = '';
          window.clearTimeout(lane.idleTimer);
          lane.idleTimer = 0;
        }
      };
      lane.worker = worker;
      scheduleIdleShutdown(lane);
    } catch {
      return;
    }
  }
}

function start(lane: Lane, task: Work): void {
  window.clearTimeout(lane.idleTimer);
  lane.idleTimer = 0;
  lane.task = task;

  const finish = (result: ImageProcessingResult, recreate = false) => {
    if (lane.task !== task) {
      result.bitmap?.close();
      return;
    }
    window.clearTimeout(lane.deadlineTimer);
    lane.deadlineTimer = 0;
    lane.task = null;
    if (recreate && lane.worker) {
      window.clearTimeout(lane.cooldown);
      lane.cooldown = 0;
      lane.worker.terminate();
      lane.worker = null;
      lane.lastUrl = '';
      lane.cachedKey = '';
    }
    if (task.cancelled) {
      result.bitmap?.close();
    } else if (result.bitmap && !task.url && displaySamplingMoving()) {
      const bitmap = result.bitmap;
      const remove = afterDisplaySamplingMotion(() => {
        task.discard = undefined;
        if (task.cancelled) { bitmap.close(); return; }
        task.finish(result);
      });
      task.discard = () => { remove(); bitmap.close(); };
    } else {
      task.finish(result);
    }
    if (displaySamplingMoving()) {
      if (!motionCooldown) {
        motionCooldown = window.setTimeout(() => {
          motionCooldown = 0;
          next();
        }, 32);
      }
      if (!lane.cooldown) {
        lane.cooldown = window.setTimeout(() => {
          lane.cooldown = 0;
          next();
        }, 32);
      }
      if (waiting.length > 0) scheduleMotionWake();
    } else {
      if (motionCooldown) {
        window.clearTimeout(motionCooldown);
        motionCooldown = 0;
      }
      next();
    }
  };

  let worker = lane.worker;
  if (!worker) {
    lane.lastUrl = '';
    lane.cachedKey = '';
    try {
      worker = lane.worker = new Worker(new URL('./imageProcessing.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      finish({ error: '图像处理失败，已显示原图。' });
      return;
    }
  }
  lane.lastUrl = task.url || '';
  const activeWorker = worker;
  const runPrepare = () => {
    if (!task.prepare) {
      finish({ error: '无法处理此页，已显示原图。' });
      return;
    }
    void task.prepare().then(bitmap => {
      if (lane.task !== task || task.cancelled) {
        bitmap.close();
        finish({});
        return;
      }
      try {
        activeWorker.postMessage({
          id: task.id,
          bitmap,
          width: task.targetWidth,
          height: task.targetHeight,
          cropX: task.cropX,
          cropY: task.cropY,
          cropWidth: task.cropWidth,
          cropHeight: task.cropHeight,
          cacheKey: task.cacheKey,
          denoise: task.denoise,
          sharpen: task.sharpen,
          ...(!task.urgent ? { cache: false } : {}),
        }, [bitmap]);
      } catch {
        bitmap.close();
        finish({ error: '无法处理此页，已显示原图。' });
      }
    }).catch(() => finish({ error: '无法处理此页，已显示原图。' }));
  };
  activeWorker.onmessage = (event: MessageEvent<{ id: number; bitmap?: ImageBitmap; blob?: Blob; error?: string; cancelled?: boolean; recreate?: boolean; cacheMiss?: boolean; cachedKey?: string }>) => {
    if (event.data.id !== task.id || lane.task !== task) {
      event.data.bitmap?.close();
      return;
    }
    if (event.data.cacheMiss) {
      lane.cachedKey = '';
      if (task.prepare && !task.cancelled) {
        runPrepare();
        return;
      }
      finish({ error: '无法处理此页，已显示原图。' }, Boolean(event.data.recreate));
      return;
    }
    if (event.data.cancelled) {
      event.data.bitmap?.close();
      finish({}, Boolean(event.data.recreate));
      return;
    }
    lane.cachedKey = event.data.cachedKey || '';
    finish(
      event.data.error ? { error: '图像处理失败，已显示原图。' } : { bitmap: event.data.bitmap, blob: event.data.blob },
      Boolean(event.data.recreate),
    );
  };
  activeWorker.onerror = () => {
    if (lane.task !== task) return;
    finish({ error: '图像处理失败，已显示原图。' }, true);
  };
  lane.deadlineTimer = window.setTimeout(() => {
    if (lane.task !== task) return;
    finish({ error: '图像处理超时，已显示原图。' }, true);
  }, WORKER_DEADLINE_MS);

  if (task.url && !task.prepare) {
    try {
      activeWorker.postMessage({
        id: task.id,
        url: task.url,
        width: task.targetWidth,
        height: task.targetHeight,
        denoise: task.denoise,
        sharpen: task.sharpen,
        ...(!task.urgent ? { cache: false } : {}),
      });
    } catch {
      finish({ error: '无法处理此页，已显示原图。' });
    }
    return;
  }

  if (!task.prepare) {
    finish({ error: '无法处理此页，已显示原图。' });
    return;
  }

  if (task.cacheKey && lane.cachedKey === task.cacheKey && task.urgent && task.cropWidth === undefined) {
    try {
      activeWorker.postMessage({
        id: task.id,
        cacheKey: task.cacheKey,
        width: task.targetWidth,
        height: task.targetHeight,
        denoise: task.denoise,
        sharpen: task.sharpen,
      });
      return;
    } catch {
      lane.cachedKey = '';
    }
  }

  runPrepare();
}

function next(): void {
  const pool = ensureLanes();
  const limit = desiredLaneCount();
  for (let i = waiting.length - 1; i >= 0; i--) {
    if (waiting[i].cancelled) waiting.splice(i, 1);
  }
  const moving = displaySamplingMoving();
  if (!moving && motionCooldown) {
    window.clearTimeout(motionCooldown);
    motionCooldown = 0;
  }
  let activeCount = 0;
  for (let i = 0; i < limit; i++) {
    if (pool[i].task) activeCount++;
  }
  while (true) {
    if (moving && (activeCount >= 1 || motionCooldown)) {
      if (waiting.length > 0) scheduleMotionWake();
      break;
    }
    const index = moving
      ? waiting.findIndex(item => item.urgent && Boolean(item.url) && !item.prepare)
      : waiting.length > 0 ? 0 : -1;
    if (index < 0) {
      if (moving && waiting.length > 0) scheduleMotionWake();
      break;
    }
    const task = waiting[index];
    let lane: Lane | undefined;
    if (task.cacheKey || task.url) {
      for (let i = 0; i < limit; i++) {
        if (!pool[i].task && !pool[i].cooldown && pool[i].worker && ((task.cacheKey && pool[i].cachedKey === task.cacheKey) || (task.url && pool[i].lastUrl === task.url))) {
          lane = pool[i];
          break;
        }
      }
    }
    if (!lane) {
      for (let i = 0; i < limit; i++) {
        if (!pool[i].task && !pool[i].cooldown) {
          lane = pool[i];
          break;
        }
      }
    }
    if (!lane) break;
    waiting.splice(index, 1);
    activeCount++;
    start(lane, task);
  }
  for (let i = 0; i < limit; i++) {
    const lane = pool[i];
    if (!lane.task && lane.worker && !lane.idleTimer) scheduleIdleShutdown(lane);
  }
}

export function queueImageProcessing(
  prepare: Work['prepare'],
  denoise: number,
  sharpen: number,
  finish: Work['finish'],
  options?: ImageProcessingOptions,
): ImageProcessingHandle {
  const task: Work = {
    id: ++sequence,
    cancelled: false,
    prepare,
    url: options?.url,
    targetWidth: options?.targetWidth,
    targetHeight: options?.targetHeight,
    cropX: options?.cropX,
    cropY: options?.cropY,
    cropWidth: options?.cropWidth,
    cropHeight: options?.cropHeight,
    cacheKey: options?.cacheKey,
    denoise,
    sharpen,
    urgent: options?.urgent ?? true,
    rank: options?.rank ?? 0,
    finish,
  };
  waiting.push(task);
  sortWaiting();
  next();
  const cancel = () => {
    if (task.cancelled) return;
    task.cancelled = true;
    task.discard?.();
    task.discard = undefined;
    const index = waiting.indexOf(task);
    if (index >= 0) {
      waiting.splice(index, 1);
      return;
    }
    const lane = lanes.find(item => item.task === task);
    if (lane?.worker) {
      try { lane.worker.postMessage({ cancel: task.id }); } catch {}
    }
  };
  return Object.assign(cancel, {
    prioritize(urgent: boolean, rank?: number) {
      const nextRank = rank ?? task.rank;
      if (task.urgent === urgent && task.rank === nextRank) return;
      task.urgent = urgent;
      task.rank = nextRank;
      if (waiting.includes(task)) {
        sortWaiting();
        next();
      }
    },
  });
}

export const processingPreviewPixels = 4_000_000;
export const processingPreviewEdge = 8192;
export function processingPreviewSize(width: number, height: number, shownWidth: number, shownHeight: number, dpr: number) {
  const scale = Math.min(1, Math.max(shownWidth * dpr / width, shownHeight * dpr / height), Math.sqrt(processingPreviewPixels / (width * height)), processingPreviewEdge / Math.max(width, height));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

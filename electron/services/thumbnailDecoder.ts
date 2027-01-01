import { BrowserWindow, ipcMain } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { readerBodyBusy, onReaderIdle } from './foregroundWork';
import { DESKTOP_COVER_MAX_EDGE, DESKTOP_PREVIEW_MAX_EDGE } from '../shared/coverSizing';
import { rasterDimensions } from './documentImageSafety';
import { imageAnimation, probeImageAnimation } from '../shared/imageAnimation';

const NORMAL_ARCHIVE_MAX_BYTES = 64 * 1024 * 1024;
const NORMAL_PREVIEW_MAX_PIXELS = 100_000_000;
const ULTRA_LARGE_MAX_BYTES = 256 * 1024 * 1024;
const ULTRA_LARGE_MAX_PIXELS = 400_000_000;
const ULTRA_LARGE_MAX_EDGE = 65536;

export interface ThumbnailSizeOptions {
  minEdge?: number;
  maxEdge?: number;
  ultraLarge?: boolean;
  sourceWidth?: number;
  sourceHeight?: number;
}
type Thumbnail = { url: string; width: number; height: number };
type Request = {
  file: string; data?: Buffer; signal?: AbortSignal; maxEdge: number; minEdge?: number;
  ultraLarge?: boolean; sourceWidth?: number; sourceHeight?: number; cancel: () => void;
  resolve: (result: Thumbnail) => void; reject: (error: Error) => void;
};
type Timer = ReturnType<typeof setTimeout>;
const CANCEL_DESTROY_MS = 1000;
let sequence = 0, listening = false;
const waiting: Request[] = [];

class DecoderLane {
  worker?: BrowserWindow;
  private boot?: Promise<BrowserWindow>;
  private idle?: Timer;
  private active?: { id: number; task: Request; timer: Timer };
  private activeUltraLarge = false;
  private orphaned = new Map<number, Timer>();
  busy = false;
  isUltraLarge() { return this.activeUltraLarge; }

  constructor(private readonly idleMs: number) {}

  scheduleIdle() {
    const worker = this.worker;
    if (!worker || this.busy || this.orphaned.size) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (!this.busy && !this.orphaned.size && !worker.isDestroyed()) worker.destroy();
    }, this.idleMs);
    this.idle.unref();
  }

  async start() {
    if (this.boot) return this.boot;
    if (typeof BrowserWindow !== 'function' || !ipcMain) throw Error('Thumbnail decoder unavailable');
    if (!listening) {
      ipcMain.on('omi:thumbnail-result', (event, result) => {
        const lane = lanes.find(item => item.worker?.webContents === event.sender);
        if (lane && result && Number.isSafeInteger(result.id)) lane.receive(result);
      });
      listening = true;
    }
    const owner = BrowserWindow.getAllWindows().find(win => !lanes.some(lane => lane.worker === win));
    const created = new BrowserWindow({ show: false, parent: owner, webPreferences: {
      preload: path.join(__dirname, 'thumbnailPreload.js'), contextIsolation: true,
      nodeIntegration: false, sandbox: false, backgroundThrottling: false,
    } });
    this.worker = created;
    const destroy = () => { if (!created.isDestroyed()) created.destroy(); };
    owner?.once('closed', destroy);
    created.webContents.on('render-process-gone', () => {
      if (this.worker === created && this.active) this.workerFailed(Error('Thumbnail renderer exited'));
      destroy();
    });
    created.once('closed', () => {
      owner?.removeListener('closed', destroy);
      if (this.worker !== created) return;
      this.worker = this.boot = undefined;
      clearTimeout(this.idle);
      for (const timer of this.orphaned.values()) clearTimeout(timer);
      this.orphaned.clear();
      if (this.active) this.finish(Error('Thumbnail decoder closed'));
    });
    try {
      this.boot = created.loadURL('data:text/html,' + encodeURIComponent('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><title>Omi thumbnail decoder</title>')).then(() => created);
      return await this.boot;
    } catch (error) { destroy(); throw error; }
  }

  private receive(result: Thumbnail & { id: number; error?: boolean }) {
    const watchdog = this.orphaned.get(result.id);
    if (watchdog !== undefined) {
      clearTimeout(watchdog);
      this.orphaned.delete(result.id);
      this.scheduleIdle();
      return;
    }
    if (this.active?.id !== result.id) return;
    const { width, height, url } = result;
    if (result.error) this.finish(Error('Thumbnail decode failed'));
    else if (Number.isInteger(width) && Number.isInteger(height) && Math.min(width,height) > 0 &&
        Math.max(width,height) <= this.active.task.maxEdge && typeof url === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/.test(url)) {
      this.finish(undefined, { width, height, url });
    } else this.finish(Error('Invalid thumbnail result'));
  }

  private finish(error?: Error, image?: Thumbnail) {
    const { task, timer } = this.active!;
    clearTimeout(timer);
    this.active = undefined;
    task.signal?.removeEventListener('abort', task.cancel);
    if (error) task.reject(error); else task.resolve(image!);
    this.release();
  }

  private release() {
    this.busy = false;
    this.activeUltraLarge = false;
    this.scheduleIdle();
    queueMicrotask(pump);
  }

  private workerFailed(error: Error) {
    if (this !== lanes[1]) { this.finish(error); return; }
    // A broken secondary renderer loses its slot. Keep the authorized bytes
    // and retry on the primary without issuing another archive read.
    capacity = 1;
    this.retryActive();
  }

  private retryActive() {
    const { task, timer } = this.active!;
    this.active = undefined;
    clearTimeout(timer);
    task.signal?.removeEventListener('abort', task.cancel);
    enqueueReady(task, true);
    this.release();
  }

  async run(task: Request) {
    this.busy = true;
    this.activeUltraLarge = Boolean(task.ultraLarge);
    clearTimeout(this.idle);
    let worker: BrowserWindow;
    try {
      worker = await this.start();
      if (worker.isDestroyed()) throw Error('Thumbnail decoder closed');
    } catch (error) {
      if (this === lanes[1]) {
        capacity = 1;
        if (!task.signal?.aborted) waiting.unshift(task);
      } else {
        task.signal?.removeEventListener('abort', task.cancel);
        task.reject(error as Error);
      }
      this.release();
      return;
    }
    if (task.signal?.aborted) { this.release(); return; }
    if (readerBodyBusy()) { waiting.unshift(task); this.release(); return; }
    const id = ++sequence;
    task.signal?.removeEventListener('abort', task.cancel);
    task.cancel = () => {
      if (this.active?.id !== id) return;
      const watchdog = setTimeout(() => {
        if (this.orphaned.has(id) && !worker.isDestroyed()) {
          // The lane may already be decoding a replacement. Preserve that
          // request and its authorized bytes across the watchdog restart.
          if (this.worker === worker && this.active) this.retryActive();
          worker.destroy();
        }
      }, CANCEL_DESTROY_MS);
      watchdog.unref();
      this.orphaned.set(id, watchdog);
      this.finish(task.signal?.reason ?? new DOMException('Thumbnail decode aborted', 'AbortError'));
    };
    task.signal?.addEventListener('abort', task.cancel, { once: true });
    const timer = setTimeout(() => {
      if (this.active?.id !== id) return;
      this.workerFailed(Error('Thumbnail decode timed out'));
      if (!worker.isDestroyed()) worker.destroy();
    }, task.ultraLarge ? 45000 : 30000);
    this.active = { id, task, timer };
    try {
      const payload: { id: number; file?: string; data?: Buffer; maxEdge?: number; minEdge?: number; ultraLarge?: boolean; sourceWidth?: number; sourceHeight?: number } = {
        id,
        file: task.data ? undefined : task.file,
        data: task.data,
      };
      if (task.maxEdge !== DESKTOP_PREVIEW_MAX_EDGE) payload.maxEdge = task.maxEdge;
      if (task.minEdge !== undefined) payload.minEdge = task.minEdge;
      if (task.ultraLarge) {
        payload.ultraLarge = true;
        if (task.sourceWidth && task.sourceWidth > 0) payload.sourceWidth = task.sourceWidth;
        if (task.sourceHeight && task.sourceHeight > 0) payload.sourceHeight = task.sourceHeight;
      }
      worker.webContents.send('omi:thumbnail-decode', payload);
    } catch (error) {
      this.workerFailed(error as Error);
      if (!worker.isDestroyed()) worker.destroy();
    }
  }
}

const lanes = [new DecoderLane(30000), new DecoderLane(18000)];
let capacity = os.totalmem() <= 8 * 1024 ** 3 ? 1 : 2;
export function thumbnailConcurrency() { return capacity; }

function pump() {
  if (!waiting.length) return;
  if (readerBodyBusy()) { onReaderIdle(pump); return; }
  if (lanes.some(lane => lane.busy && lane.isUltraLarge())) return;
  for (let index = 0; index < capacity && waiting.length; index++) {
    if (waiting[0].ultraLarge) {
      if (lanes.every(lane => !lane.busy)) void lanes[0].run(waiting.shift()!);
      return;
    }
    if (!lanes[index].busy) void lanes[index].run(waiting.shift()!);
  }
}

/** No speculative second renderer. The other lane needs a second ready page. */
export function warmThumbnailDecoder() {
  void lanes[0].start().then(() => lanes[0].scheduleIdle()).catch(() => undefined);
}

export async function decodeThumbnail(file: string, load?: () => Promise<Buffer>, signal?: AbortSignal, options?: ThumbnailSizeOptions): Promise<Thumbnail> {
  signal?.throwIfAborted();
  const maxEdge = typeof options?.maxEdge === 'number' && Number.isInteger(options.maxEdge) && options.maxEdge >= 1 && options.maxEdge <= DESKTOP_COVER_MAX_EDGE
    ? options.maxEdge
    : DESKTOP_PREVIEW_MAX_EDGE;
  const minEdge = typeof options?.minEdge === 'number' && Number.isInteger(options.minEdge) && options.minEdge >= 1 && options.minEdge <= maxEdge
    ? options.minEdge
    : undefined;
  let ultraLarge = options?.ultraLarge === true;
  let sourceWidth = typeof options?.sourceWidth === 'number' && Number.isInteger(options.sourceWidth) && options.sourceWidth > 0 ? options.sourceWidth : undefined;
  let sourceHeight = typeof options?.sourceHeight === 'number' && Number.isInteger(options.sourceHeight) && options.sourceHeight > 0 ? options.sourceHeight : undefined;
  const data = await load?.();
  signal?.throwIfAborted();
  if (data && !ultraLarge) {
    const dims = rasterDimensions(data);
    if (data.length > NORMAL_ARCHIVE_MAX_BYTES || dims.width * dims.height > NORMAL_PREVIEW_MAX_PIXELS) {
      if (
        data.length > ULTRA_LARGE_MAX_BYTES
        || dims.width <= 0 || dims.height <= 0
        || Math.max(dims.width, dims.height) > ULTRA_LARGE_MAX_EDGE
        || dims.width * dims.height > ULTRA_LARGE_MAX_PIXELS
        || imageAnimation(data) !== false
      ) {
        throw Error('PREVIEW_TOO_LARGE');
      }
      ultraLarge = true;
      sourceWidth = dims.width;
      sourceHeight = dims.height;
    }
  } else if (!data && !ultraLarge && path.isAbsolute(file)) {
    let stat: Awaited<ReturnType<typeof fs.stat>> | null = null;
    try { stat = await fs.stat(file); } catch { stat = null; }
    signal?.throwIfAborted();
    if (stat?.isFile()) {
      if (stat.size > ULTRA_LARGE_MAX_BYTES) throw Error('PREVIEW_TOO_LARGE');
      if (stat.size > NORMAL_ARCHIVE_MAX_BYTES || stat.size > 0) {
        const handle = await fs.open(file, 'r');
        let header: Buffer;
        let animated: boolean;
        try {
          const buffer = Buffer.alloc(Math.min(stat.size, 256 * 1024));
          const res = await handle.read(buffer, 0, buffer.length, 0);
          header = buffer.subarray(0, res.bytesRead);
          animated = imageAnimation(header) ?? await probeImageAnimation(async (offset, readSize) => {
            const chunk = Buffer.alloc(readSize);
            const r = await handle.read(chunk, 0, readSize, offset);
            return chunk.subarray(0, r.bytesRead);
          }, stat.size);
        } finally {
          await handle.close();
        }
        signal?.throwIfAborted();
        const dims = rasterDimensions(header);
        if (dims.width > 0 && dims.height > 0) {
          const pixels = dims.width * dims.height;
          if (Math.max(dims.width, dims.height) > ULTRA_LARGE_MAX_EDGE || pixels > ULTRA_LARGE_MAX_PIXELS) {
            throw Error('PREVIEW_TOO_LARGE');
          }
          if (animated && pixels > NORMAL_PREVIEW_MAX_PIXELS) {
            throw Error('PREVIEW_TOO_LARGE');
          }
          if (pixels > NORMAL_PREVIEW_MAX_PIXELS || stat.size > NORMAL_ARCHIVE_MAX_BYTES) {
            ultraLarge = true;
            sourceWidth = dims.width;
            sourceHeight = dims.height;
          }
        }
      }
    }
  }
  return new Promise((resolve, reject) => enqueueReady({ file, data, signal, maxEdge, minEdge, ultraLarge, sourceWidth, sourceHeight, resolve, reject }));
}

function enqueueReady(request: Omit<Request, 'cancel'>, retry = false) {
  const task: Request = { ...request, cancel() {
    const index = waiting.indexOf(task);
    if (index >= 0) waiting.splice(index, 1);
    task.reject(task.signal?.reason);
  } };
  task.signal?.addEventListener('abort', task.cancel, { once: true });
  if (retry) waiting.unshift(task); else waiting.push(task);
  pump();
}

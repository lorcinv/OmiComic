import { decodeThumbnail, thumbnailConcurrency, type ThumbnailSizeOptions } from './thumbnailDecoder';
import { onReaderIdle, readerBodyBusy } from './foregroundWork';
import { readThumbnailDisk, writeThumbnailDisk } from './thumbnailDiskCache';
import { imageAnimation } from '../shared/imageAnimation';

const NORMAL_PREVIEW_MAX_PIXELS = 100_000_000;
const ULTRA_LARGE_PREVIEW_MAX_BYTES = 256 * 1024 * 1024;
const ULTRA_LARGE_PREVIEW_MAX_PIXELS = 400_000_000;
const ULTRA_LARGE_PREVIEW_MAX_EDGE = 65536;

// Bound the number of source buffers in flight, including archive reads.
// Covers alone never open a second renderer during library startup.
let active = 0;
const waiting: Array<{ priority: number; run: () => void }> = [];
function pump() {
  if (!waiting.length) return;
  waiting.sort((a,b) => a.priority - b.priority);
  while (waiting.length && active < thumbnailConcurrency()) {
    // A load may synchronously admit a foreground request. Recheck at each
    // cold dispatch, including the second lane after a scrub release.
    if (readerBodyBusy()) { onReaderIdle(pump); return; }
    if (active && waiting[0].priority > 0) return;
    active++;
    waiting.shift()!.run();
  }
}
type Thumbnail = Awaited<ReturnType<typeof decodeThumbnail>>;
type Preview = { controller: AbortController; users: number; result: Promise<Thumbnail> };
const pending = new Map<string, Preview>();
const cache = new Map<string, Thumbnail>();
const namespace = 'page-preview-v1';
const version = '360:native-orientation';
let generation = 0;
export function clearPagePreviewCache() { generation++; cache.clear(); }
function remember(key: string, image: Thumbnail) {
  cache.delete(key);
  cache.set(key, image);
  while (cache.size > 160) cache.delete(cache.keys().next().value!);
  return image;
}

/** Full-size pixels stay in the decoder process; the queue retains small URLs. */
export function nativePageThumbnail(sourcePath: string, load?: () => Promise<Buffer>, priority = 1, signal?: AbortSignal, size?: ThumbnailSizeOptions): Promise<Thumbnail> {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      const index = waiting.indexOf(task);
      if (index >= 0) waiting.splice(index, 1);
      reject(signal?.reason);
    };
    const task = { priority, run() {
      signal?.removeEventListener('abort', cancel);
      void (size ? decodeThumbnail(sourcePath, load, signal, size) : decodeThumbnail(sourcePath, load, signal))
        .then(resolve, reject).finally(() => { active--; pump(); });
    } };
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    waiting.push(task);
    queueMicrotask(pump);
  });
}

export async function pagePreview(sourceKey: string, sourcePath: string, dimensions: (bytes: Buffer) => {width:number;height:number}|null,
  load?: (signal: AbortSignal) => Promise<Buffer>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const epoch = generation;
  const key = JSON.stringify([namespace, version, sourceKey]);
  const saved = cache.get(key);
  if (saved) return remember(key, saved);
  const disk = await readThumbnailDisk(key, version, namespace);
  signal?.throwIfAborted();
  if (epoch === generation && disk?.url && disk.width && disk.height) {
    return remember(key, { url: disk.url, width: disk.width, height: disk.height });
  }
  // Another caller may have finished decoding while this lookup was in flight.
  const current = cache.get(key);
  if (current) return remember(key, current);
  let task = pending.get(key);
  if (!task) {
    const controller = new AbortController();
    const result = nativePageThumbnail(sourcePath, load ? async () => {
      const data = await load(controller.signal);
      controller.signal.throwIfAborted();
      const size = dimensions(data);
      if (
        data.length > ULTRA_LARGE_PREVIEW_MAX_BYTES
        || !size
        || size.width <= 0 || size.height <= 0
        || Math.max(size.width, size.height) > ULTRA_LARGE_PREVIEW_MAX_EDGE
        || size.width * size.height > ULTRA_LARGE_PREVIEW_MAX_PIXELS
        || (imageAnimation(data) !== false && size.width * size.height > NORMAL_PREVIEW_MAX_PIXELS)
      ) throw Error('PREVIEW_TOO_LARGE');
      return data;
    } : undefined, 0, controller.signal).then(image => {
      controller.signal.throwIfAborted();
      if (generation === epoch) {
        remember(key, image);
        void writeThumbnailDisk(key, version, image, namespace);
      }
      return image;
    }).finally(() => {
      if (pending.get(key)?.controller === controller) pending.delete(key);
    });
    task = { controller, result, users: 0 };
    pending.set(key, task);
  }
  // The same page can be visible in multiple views. Only the last subscriber
  // cancels the queued decode or in-flight archive read.
  const shared = task;
  shared.users++;
  if (!signal) return shared.result;
  return new Promise<Thumbnail>((resolve, reject) => {
    const cancel = () => {
      if (--shared.users === 0 && pending.get(key) === shared) {
        pending.delete(key);
        shared.controller.abort();
      }
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    void shared.result.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

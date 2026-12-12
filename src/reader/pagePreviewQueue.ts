import type { 阅读页面项 } from '../types';
import { abortable } from './abortable';

interface Task {
  priority: () => number;
  run: (signal: AbortSignal) => Promise<void>;
  controller: AbortController;
}

// Shared by details, the filmstrip and the outline. Never borrow body slots.
const waiting = new Set<Task>();
let running = 0;
function pump() {
  while (running < 2 && waiting.size) {
    const task = [...waiting].sort((a, b) => a.priority() - b.priority())[0];
    waiting.delete(task);
    running++;
    const signal = task.controller.signal;
    void abortable(() => task.run(signal), signal).catch(() => undefined).finally(() => {
      running--;
      pump();
    });
  }
}

export function queuePagePreview(run: Task['run'], priority: Task['priority']) {
  const task = { run, priority, controller: new AbortController() };
  waiting.add(task);
  queueMicrotask(pump);
  return () => {
    waiting.delete(task);
    task.controller.abort();
  };
}

// Negative IPC ids keep cancellation separate from foreground reader ids.
let nextPreviewId = 0;
export async function readDesktopPreview(page: 阅读页面项, signal: AbortSignal) {
  const readerRequestId = --nextPreviewId;
  const cancel = () => window.omicomic.cancelPageImage?.(readerRequestId);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const { sourcePath, virtualPath, archiveInnerPath, type } = page;
    const result = await window.omicomic.getPageImage({ sourcePath, virtualPath, archiveInnerPath, type, preview: true, readerRequestId });
    signal.throwIfAborted();
    if (!result.ok || !result.data.url) throw new Error('Preview unavailable');
    return result.data.url;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

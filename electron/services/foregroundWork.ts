let active = 0, quietAfter = 0;
export const foregroundMetrics = { operations: 0, stat: 0, readdir: 0 };
export function foregroundBusy() { return active > 0 || Date.now() < quietAfter; }
export function foregroundActivity(milliseconds = 180) { quietAfter = Math.max(quietAfter, Date.now() + milliseconds); }
export async function foregroundWork<T>(action: () => Promise<T>): Promise<T> {
  active++; foregroundMetrics.operations++;
  try { return await action(); } finally { active--; foregroundActivity(); }
}

// Catalog throttling also counts covers and background archive reads. Waiting
// for that counter here would make a thumbnail wait for its own completion.
let readerJobs = 0;
let rendererTimeout: ReturnType<typeof setTimeout> | undefined;
const waiting = new Set<() => void>();
export function readerBodyBusy() { return readerJobs > 0 || rendererTimeout !== undefined; }
function resumePreviews() {
  if (readerBodyBusy()) return;
  for (const resume of waiting) queueMicrotask(resume);
  waiting.clear();
}
// The renderer still has to decode and sample the page after receiving its URL.
// A lost completion (reload/crash) must never stall the preview queue indefinitely.
export function setReaderDecoding(busy: boolean) {
  clearTimeout(rendererTimeout);
  rendererTimeout = busy ? setTimeout(() => setReaderDecoding(false), 15000) : undefined;
  rendererTimeout?.unref();
  resumePreviews();
}
export function onReaderIdle(resume: () => void) {
  if (readerBodyBusy()) waiting.add(resume);
  else queueMicrotask(resume);
  return () => waiting.delete(resume);
}
export async function readerBodyWork<T>(action: () => Promise<T>): Promise<T> {
  readerJobs++;
  try { return await action(); }
  finally { readerJobs--; resumePreviews(); }
}

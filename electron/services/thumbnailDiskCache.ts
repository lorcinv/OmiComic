import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { 缩略图结果 } from './thumbnailService';

let directory: string | undefined, generation = 0, writes = 0;
let pruning: Promise<void> | undefined;
const pendingWrites = new Set<Promise<void>>();
const limit = 128 * 1024 * 1024, entryLimit = 16 * 1024 * 1024;
const cacheName = /^[a-f0-9]{64}\.json$/;
export const thumbnailDiskMetrics = { hits: 0, writes: 0, bytes: 0 };
export const thumbnailDependencies = new WeakMap<缩略图结果, Array<{ path: string; signature: string }>>();
export async function validThumbnailDependencies(result: 缩略图结果) {
  const dependencies = thumbnailDependencies.get(result);
  if (!dependencies) return true;
  return (await Promise.all(dependencies.map(async entry => {
    try { const stat = await fs.stat(entry.path); return entry.signature === `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.isDirectory() ? 'd' : 'f'}`; }
    catch { return false; }
  }))).every(Boolean);
}
export function configureThumbnailDiskCache(folder: string) { directory = folder; generation++; }
type Namespace = 'cover-v1' | 'page-preview-v1';
type DiskResult = 缩略图结果 & { width?: number; height?: number };
const fileFor = (key: string, version: string, namespace: Namespace) => path.join(directory!, createHash('sha256').update(namespace + '\n' + key + '\n' + version).digest('hex') + '.json');
export async function readThumbnailDisk(key: string, version: string, namespace: Namespace = 'cover-v1'): Promise<DiskResult | undefined> {
  if (!directory) return;
  try {
    const file = fileFor(key, version, namespace), stat = await fs.stat(file);
    if (stat.size > entryLimit) return;
    const saved = JSON.parse(await fs.readFile(file, 'utf8')) as DiskResult;
    if (typeof saved.url !== 'string' || !/^data:image\/(png|jpeg|gif|webp|bmp);base64,/.test(saved.url)) return;
    if (namespace === 'page-preview-v1') {
      const { url, width, height } = saved;
      if (!url.startsWith('data:image/png;base64,') || !width || !height ||
          !Number.isInteger(width) || !Number.isInteger(height) || Math.min(width,height) < 1 || Math.max(width,height) > 360) return;
      thumbnailDiskMetrics.hits++;
      return { url, width, height };
    }
    const result: 缩略图结果 = { url: saved.url };
    const record = saved as 缩略图结果 & { dependencies?: Array<{ path: string; signature: string }> };
    if (record.dependencies) {
      if (!Array.isArray(record.dependencies) || record.dependencies.length > 16 || record.dependencies.some(d => !d || typeof d.path !== 'string' || !path.isAbsolute(d.path) || typeof d.signature !== 'string')) return;
      thumbnailDependencies.set(result, record.dependencies);
      if (!await validThumbnailDependencies(result)) return;
    }
    for (const key of ['itemCount','childFolderCount'] as const) if (Number.isSafeInteger(saved[key]) && saved[key]! >= 0) result[key] = saved[key];
    if (saved.folderSummary && ['folders','books','images','unsupported'].every(key => Number.isSafeInteger((saved.folderSummary as Record<string,number>)[key]) && (saved.folderSummary as Record<string,number>)[key] >= 0)) result.folderSummary = saved.folderSummary;
    thumbnailDiskMetrics.hits++; return result;
  } catch { return; }
}
export function writeThumbnailDisk(key: string, version: string, result: DiskResult, namespace: Namespace = 'cover-v1') {
  const task = write(key, version, result, namespace); pendingWrites.add(task);
  void task.then(() => pendingWrites.delete(task), () => pendingWrites.delete(task));
  return task;
}
async function write(key: string, version: string, result: DiskResult, namespace: Namespace) {
  if (!directory || !result.url?.startsWith('data:image/')) return;
  const text = JSON.stringify({ url: result.url, width: result.width, height: result.height, itemCount: result.itemCount, childFolderCount: result.childFolderCount, folderSummary: result.folderSummary, dependencies: thumbnailDependencies.get(result) }), bytes = Buffer.byteLength(text);
  if (bytes > entryLimit) return;
  const epoch = generation, folder = directory, file = fileFor(key, version, namespace), temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(temporary, text);
    if (generation !== epoch) return;
    await fs.rename(temporary, file); thumbnailDiskMetrics.writes++; thumbnailDiskMetrics.bytes += bytes;
    if (++writes % 16 === 1) await prune(folder);
  } catch { /* Derived cache failure never prevents reading a comic. */ }
  finally { await fs.unlink(temporary).catch(() => {}); }
}
async function prune(folder: string) {
  if (pruning) return pruning;
  pruning = (async () => {
    const files = (await fs.readdir(folder)).filter(name => cacheName.test(name));
    const entries: { file: string; bytes: number; modified: number }[] = [];
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, files.length) }, async () => {
      while (cursor < files.length) {
        const file = path.join(folder, files[cursor++]);
        try { const stat = await fs.stat(file); entries.push({ file, bytes: stat.size, modified: stat.mtimeMs }); } catch {}
      }
    }));
    entries.sort((a,b) => b.modified-a.modified);
    let bytes = 0;
    for (let index=0;index<entries.length;index++) {
      const entry=entries[index]; bytes+=entry.bytes;
      if (index>=2048 || bytes>limit) await fs.unlink(entry.file).catch(()=>{});
    }
  })().finally(() => { pruning = undefined; });
  return pruning;
}
export async function clearThumbnailDiskCache() {
  generation++;
  await Promise.allSettled([...pendingWrites]);
  if (!directory) return;
  await pruning?.catch(()=>{});
  for (const name of await fs.readdir(directory).catch(()=>[])) {
    if (cacheName.test(name)) await fs.unlink(path.join(directory,name)).catch(()=>{});
  }
}

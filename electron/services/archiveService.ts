import yauzl from "yauzl";
import path from "node:path";
import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import type { FileHandle } from 'node:fs/promises';
import os from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { indexStoredEntry, invalidateStoredZip, readStoredZip, statSignature, zipCrc32 } from './storedZipReader';
export { closeStoredZipHandles } from './storedZipReader';
import { ARCHIVE_LIMITS, createEntryGuard, failLimit, isImage, normalizeArchiveError, validateEntryName, validateReadLimit, 压缩包服务错误, type ArchiveEntry, type 压缩包错误代码 } from "./archiveSafety";
import { copySevenZip, listSevenZip, readSevenZip } from "./archiveSevenZip";
import { isNestedArchive, nestedVirtualPath, withNestedArchive } from './nestedArchiveCache';
import { foregroundWork } from './foregroundWork';
import { createComicPagePathComparator, firstComicArchivePage, type ComicArchivePage } from '../shared/comicPageSort';
export { 压缩包服务错误, type 压缩包错误代码 } from "./archiveSafety";
export type 压缩包图片条目 = ArchiveEntry;
export const 压缩包单张图片最大字节数 = ARCHIVE_LIMITS.imageBytes;

// Desktop ZIP work scales to the host. Keep two lanes available for a requested
// page even while thumbnails and read-ahead fill their background allowance.
const concurrency = Math.max(3, Math.min(12, os.availableParallelism(), Math.floor(os.totalmem() / 1024 ** 3 / 2)));
let active = 0, activeSeven = 0;
type Priority = 'foreground' | 'background';
const waiting: Array<{ priority: Priority; seven: boolean; signal?: AbortSignal; run: () => void }> = [];
const promoted = new WeakSet<AbortSignal>();
export function promoteArchiveRead(signal: AbortSignal) {
  promoted.add(signal);
  const job = waiting.find(item => item.signal === signal);
  if (job) { job.priority = 'foreground'; drain(); }
}
export const archiveMetrics = { zipIndexes: 0, zipMetadataBlocks: 0, zipReads: 0, storedReads: 0, sevenIndexes: 0, sevenReads: 0, queued: 0, foregroundWaitMs: 0, backgroundWaitMs: 0 };
function drain() {
  waiting.sort((a, b) => Number(a.priority === 'background') - Number(b.priority === 'background'));
  for (;;) {
    const index = waiting.findIndex(job => active < (job.priority === 'foreground' ? concurrency : concurrency - 2) && (!job.seven || activeSeven < 2));
    if (index < 0) return;
    const [job] = waiting.splice(index, 1); active++; if (job.seven) activeSeven++; job.run();
  }
}
async function bounded<T>(action: () => Promise<T>, priority: Priority = 'background', seven = false, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  if (waiting.length >= 128) failLimit();
  const queued = Date.now(); archiveMetrics.queued++;
  await new Promise<void>((resolve,reject) => {
    const abort = () => { const index=waiting.indexOf(job); if(index>=0)waiting.splice(index,1); reject(signal?.reason); drain(); };
    const job = { priority: signal && promoted.has(signal) ? 'foreground' as const : priority, seven, signal, run: () => {
      priority = job.priority;
      signal?.removeEventListener('abort', abort);
      resolve();
    } };
    signal?.addEventListener('abort',abort,{once:true}); waiting.push(job); drain();
  });
  archiveMetrics[priority === 'foreground' ? 'foregroundWaitMs' : 'backgroundWaitMs'] += Date.now() - queued;
  try { signal?.throwIfAborted(); return await foregroundWork(action); }
  finally { active--; if (seven) activeSeven--; drain(); }
}
type ZipSlice = { file: string; offset: number; length: number };
type ArchiveSource = string | ZipSlice;
const sourceFile = (source: ArchiveSource) => typeof source === 'string' ? source : source.file;
const sourceId = (source: ArchiveSource) => typeof source === 'string' ? source : JSON.stringify([source.file, source.offset, source.length]);

class ZipRangeReader extends yauzl.RandomAccessReader {
  private block?: { start: number; bytes: Buffer };
  constructor(private readonly slice: ZipSlice, private readonly handle: FileHandle) { super(); }

  override read(buffer: Buffer, offset: number, length: number, position: number, done: (err: Error | null) => void) {
    void this.readMetadata(buffer, offset, length, position).then(() => done(null), error => done(error));
  }

  private async readMetadata(target: Buffer, offset: number, length: number, position: number) {
    if (!Number.isSafeInteger(position) || position < 0 || position > this.slice.length - length) throw new Error('Invalid ZIP range');
    let block = this.block;
    if (!block || position < block.start || position + length > block.start + block.bytes.length) {
      // ZIP's end record and central directory usually share this small window.
      // Reusing it avoids opening a new file stream for every entry header.
      archiveMetrics.zipMetadataBlocks++;
      const start = Math.min(position, Math.max(0, this.slice.length - 128 * 1024));
      const bytes = Buffer.allocUnsafe(Math.min(this.slice.length - start, Math.max(128 * 1024, position - start + length)));
      let read = 0;
      while (read < bytes.length) {
        const result = await this.handle.read(bytes, read, bytes.length - read, this.slice.offset + start + read);
        if (!result.bytesRead) throw new Error('Unexpected EOF in ZIP');
        read += result.bytesRead;
      }
      block = this.block = { start, bytes };
    }
    block.bytes.copy(target, offset, position - block.start, position - block.start + length);
  }

  override close(done: (err: Error | null) => void) {
    this.block = undefined;
    void this.handle.close().then(() => done(null), error => done(error));
  }

  _readStreamForRange(start: number, end: number) {
    const { file, offset, length } = this.slice;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > length || end <= start) throw new Error('Invalid ZIP range');
    return createReadStream(file, { start: offset + start, end: offset + end - 1 });
  }
}

function format(file: ArchiveSource): "zip" | "rar" | "7z" {
  if (typeof file !== 'string') return 'zip';
  const ext = path.extname(file).toLowerCase();
  if (ext === ".rar" || ext === ".cbr") return "rar";
  if (ext === ".7z" || ext === ".cb7") return "7z";
  if (ext === ".zip" || ext === ".cbz" || ext === ".epub") return "zip";
  throw new Error("Unsupported archive format");
}
async function openZip(file: ArchiveSource) {
  const options = { autoClose: true, decodeStrings: true, validateEntrySizes: true, strictFileNames: false };
  if (typeof file === 'string') return yauzl.openPromise(file, options);
  const handle = await fs.open(file.file, 'r');
  try { return await yauzl.fromRandomAccessReaderPromise(new ZipRangeReader(file, handle), file.length, options); }
  catch (error) { await handle.close(); throw error; }
}
function checkZip(entry: yauzl.Entry, guard: ReturnType<typeof createEntryGuard>) {
  guard({ virtualPath: entry.fileName, size: entry.uncompressedSize }, entry.compressedSize);
  if (entry.isEncrypted() || (entry.generalPurposeBitFlag & 0x2040)) throw new 压缩包服务错误("ARCHIVE_ENCRYPTED", "暂不支持加密压缩包。");
  if (!entry.canDecodeFileData()) throw new Error("Unsupported ZIP compression");
  if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) throw new 压缩包服务错误("ARCHIVE_UNSAFE_ENTRY", "压缩包包含不支持的链接。");
}
const zipDirectories = new Map<string, { signature: string; entries: Map<string, yauzl.Entry> }>();
async function listZip(file: ArchiveSource): Promise<ArchiveEntry[]> {
  archiveMetrics.zipIndexes++;
  const stat = await fs.stat(sourceFile(file));
  const id = sourceId(file), signature = statSignature(stat);
  if (typeof file === 'string') invalidateStoredZip(file, signature);
  // Cache central-directory blocks for top-level ZIPs as well as stored child ZIPs.
  const zip = await openZip(typeof file === 'string' ? { file, offset: 0, length: stat.size } : file);
  try {
    if (zip.entryCount > ARCHIVE_LIMITS.entries) failLimit();
    const result: ArchiveEntry[] = [];
    const directory = new Map<string, yauzl.Entry>();
    // yauzl starts the lazy cursor at the central directory (typed as boolean
    // in @types/yauzl). Only use positioned reads with a known payload bound.
    const directoryStart = Number(zip.readEntryCursor);
    const deadline = Date.now() + ARCHIVE_LIMITS.timeoutMs;
    const guard = createEntryGuard();
    for await (const entry of zip.eachEntry()) {
      if (Date.now() > deadline) failLimit();
      checkZip(entry, guard);
      if (!entry.fileName.endsWith("/") && (isImage(entry.fileName) || isNestedArchive(entry.fileName))) {
        const modifiedAt = entry.getLastModDate().getTime();
        result.push({ virtualPath: entry.fileName, size: entry.uncompressedSize, modifiedAt: Number.isFinite(modifiedAt) ? modifiedAt : undefined });
        // ZIP64 offsets are already resolved; drop optional raw fields/comments so
        // malicious 64 KiB extra fields per entry cannot inflate the cache.
        if (typeof file === 'string' && isImage(entry.fileName)) indexStoredEntry(entry, stat.size, directoryStart);
        entry.extraFields = [];
        entry.fileComment = "";
        entry.fileNameRaw = Buffer.alloc(0);
        entry.extraFieldRaw = Buffer.alloc(0);
        entry.fileCommentRaw = Buffer.alloc(0);
        directory.set(entry.fileName, entry);
      }
    }
    if (signature !== statSignature(await fs.stat(sourceFile(file)))) throw new Error("Archive changed while indexing");
    zipDirectories.delete(id);
    zipDirectories.set(id, { signature, entries: directory });
    while (zipDirectories.size > 16) zipDirectories.delete(zipDirectories.keys().next().value!);
    return result;
  } finally { zip.close(); }
}
// yauzl validates sizes, but intentionally does not validate CRC32. Do it incrementally.
async function* zipEntryChunks(file: ArchiveSource, name: string, limit: number, signal?: AbortSignal): AsyncGenerator<Buffer> {
  signal?.throwIfAborted();
  const cachedEntry = await zipDirectoryEntry(file, name);
  const zip = await openZip(file);
  try {
    if (zip.entryCount > ARCHIVE_LIMITS.entries) failLimit();
    const guard = createEntryGuard();
    // A validated central directory entry can be read directly on a fresh file handle.
    // This avoids O(page count) directory scans every time the reader changes a page.
    const entries = cachedEntry ? [cachedEntry] : zip.eachEntry();
    for await (const entry of entries) {
      signal?.throwIfAborted();
      checkZip(entry, guard);
      if (entry.fileName !== name || !(isImage(name) || isNestedArchive(name))) continue;
      if (entry.uncompressedSize > limit) throw new 压缩包服务错误("ARCHIVE_IMAGE_TOO_LARGE", "当前图片过大，暂时无法安全读取。");
      const stream = await zip.openReadStreamPromise(entry);
      const abort = () => stream.destroy(new Error('Image read cancelled'));
      signal?.addEventListener('abort',abort,{once:true});
      let size = 0;
      let crc = 0;
      const timer = setTimeout(() => stream.destroy(new Error("Archive read timed out")), ARCHIVE_LIMITS.timeoutMs);
      try {
        signal?.throwIfAborted();
        for await (const raw of stream) {
          const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
          size += chunk.length;
          if (size > limit) throw new 压缩包服务错误("ARCHIVE_IMAGE_TOO_LARGE", "当前图片过大，暂时无法安全读取。");
          crc = zipCrc32(chunk, crc);
          yield chunk;
        }
        if (size !== entry.uncompressedSize || crc !== entry.crc32) throw new Error("ZIP CRC mismatch");
        return;
      } finally { signal?.removeEventListener('abort',abort); clearTimeout(timer); stream.destroy(); }
    }
    throw new 压缩包服务错误("ARCHIVE_ENTRY_NOT_FOUND", "压缩包中没有找到当前图片。");
  } finally { zip.close(); }
}
async function zipDirectoryEntry(source: ArchiveSource, name: string) {
  const directory = zipDirectories.get(sourceId(source));
  if (directory?.signature === statSignature(await fs.stat(sourceFile(source)))) return directory.entries.get(name);
  return undefined;
}

const cache = new Map<string, { signature: string; entries: ArchiveEntry[] }>();
const indexing = new Map<string, Promise<ArchiveEntry[]>>();
const rawDirectories = new Map<string, { signature: string; entries: ArchiveEntry[] }>();
const rawIndexing = new Map<string, Promise<ArchiveEntry[]>>();
const metadataWeights = new WeakMap<object, number>();
function trimMetadata() {
  const maps = [zipDirectories, rawDirectories, cache] as Array<Map<string, { entries: Map<string, yauzl.Entry> | ArchiveEntry[] }>>;
  const weight = (value: { entries: Map<string, yauzl.Entry> | ArchiveEntry[] }) => {
    let bytes = metadataWeights.get(value);
    if (bytes === undefined) {
      bytes = 128;
      if (Array.isArray(value.entries)) for (const item of value.entries) bytes += 160 + item.virtualPath.length * 2 + (item.archiveChain?.join('/').length ?? 0) * 2;
      else for (const [name, entry] of value.entries) bytes += 384 + name.length * 2 + entry.fileNameLength;
      metadataWeights.set(value, bytes);
    }
    return bytes;
  };
  let total = maps.reduce((sum, map) => sum + [...map.values()].reduce((n, value) => n + weight(value), 0), 0);
  while (total > 32 * 1024 * 1024) {
    const largest = maps.reduce((a, b) => a.size >= b.size ? a : b);
    const first = largest.keys().next().value; if (first === undefined) break;
    total -= weight(largest.get(first)!); largest.delete(first);
  }
}
async function rawList(file: ArchiveSource): Promise<ArchiveEntry[]> {
  const id = sourceId(file), signature = statSignature(await fs.stat(sourceFile(file))), saved = rawDirectories.get(id);
  if (saved?.signature === signature) return saved.entries;
  const key = JSON.stringify([id,signature]);
  let task = rawIndexing.get(key);
  if (!task) {
    task = (typeof file === 'string' && format(file) !== 'zip' ? listSevenZip(file) : listZip(file)).finally(() => rawIndexing.delete(key));
    rawIndexing.set(key,task);
  }
  const entries = await task;
  rawDirectories.delete(id); rawDirectories.set(id, { signature, entries });
  while (rawDirectories.size > 32) rawDirectories.delete(rawDirectories.keys().next().value!);
  trimMetadata();
  return entries;
}
async function rawRead(file: ArchiveSource, entry: ArchiveEntry, limit: number, signal?: AbortSignal): Promise<Buffer> {
  archiveMetrics[format(file) === 'zip' ? 'zipReads' : 'sevenReads']++;
  if (typeof file === 'string' && format(file) !== 'zip') return readSevenZip(file, entry, limit, signal);
  const chunks = await Readable.from(zipEntryChunks(file, entry.virtualPath, limit, signal), { objectMode: false }).toArray();
  return Buffer.concat(chunks);
}

async function copyNested(file: ArchiveSource, entry: ArchiveEntry, destination: string): Promise<void> {
  if (typeof file === 'string' && format(file) !== 'zip') {
    archiveMetrics.sevenReads++;
    await copySevenZip(file, entry, ARCHIVE_LIMITS.nestedBytes, destination);
    return;
  }
  archiveMetrics.zipReads++;
  const stream = Readable.from(zipEntryChunks(file, entry.virtualPath, ARCHIVE_LIMITS.nestedBytes), { objectMode: false });
  await pipeline(stream, createWriteStream(destination, { flags: 'wx' }));
}
async function withArchiveChild<T>(parent: ArchiveSource, child: ArchiveEntry, action: (source: ArchiveSource) => Promise<T>, priority: Priority): Promise<T> {
  if (format(parent) === 'zip' && format(child.virtualPath) === 'zip') {
    let entry = await zipDirectoryEntry(parent, child.virtualPath);
    if (!entry) { await listZip(parent); entry = await zipDirectoryEntry(parent, child.virtualPath); }
    if (entry?.compressionMethod === 0 && !entry.isEncrypted() && entry.uncompressedSize === child.size && entry.compressedSize === child.size) {
      if (child.size > ARCHIVE_LIMITS.totalBytes) failLimit();
      const file = sourceFile(parent);
      const fileStat = await fs.stat(file);
      const parentLength = typeof parent === 'string' ? fileStat.size : parent.length;
      const outer = await openZip(parent);
      let offset: number;
      try {
        const header = await outer.readLocalFileHeaderPromise(entry);
        offset = header.fileDataStart + (typeof parent === 'string' ? 0 : parent.offset);
        if (header.compressionMethod !== 0 || (header.generalPurposeBitFlag & 0x2041) ||
            !Number.isSafeInteger(header.fileDataStart) || header.fileDataStart < 0 ||
            child.size > parentLength - header.fileDataStart ||
            child.size > Number(outer.readEntryCursor) - header.fileDataStart ||
            !Number.isSafeInteger(offset) || offset < 0 || offset > fileStat.size - child.size) {
          throw new Error('Invalid stored ZIP range');
        }
      } finally { outer.close(); }
      // A stored member is a contiguous ZIP. Its own index and page CRCs still
      // go through the normal ZIP reader, inside the bounds of that member.
      return action({ file, offset, length: child.size });
    }
  }
  // Only staged containers consume the 512 MiB extraction budget.
  return withNestedArchive(sourceFile(parent), child, destination => copyNested(parent, child, destination), action, priority, sourceId(parent));
}

// Entries stay private to this service. Only public list results cross the copy boundary.
async function catalog(file: ArchiveSource, depth = 0, priority: Priority = 'background'): Promise<readonly Readonly<ArchiveEntry>[]> {
  const stat = await fs.stat(sourceFile(file));
  if (!stat.isFile()) throw new Error("Not a regular archive");
  const id = sourceId(file), signature = statSignature(stat);
  const cached = cache.get(id);
  if (cached?.signature === signature) return cached.entries;
  const key = JSON.stringify([id, signature]);
  let pending = indexing.get(key);
  if (!pending) {
    pending = (async () => {
      const raw = await rawList(file), result = raw.filter(entry => isImage(entry.virtualPath));
      for (const entry of raw.filter(entry => isNestedArchive(entry.virtualPath))) {
        if (depth >= 3) throw new 压缩包服务错误('ARCHIVE_LIMIT_EXCEEDED', '压缩包嵌套超过 3 层，请解压一层后打开。');
        const inner = await withArchiveChild(file, entry, child => catalog(child, depth + 1, priority), priority);
        for (const page of inner) {
          const chain = [entry.virtualPath, ...(page.archiveChain ?? [page.virtualPath])];
          result.push({ ...page, virtualPath: nestedVirtualPath(chain), archiveChain: chain });
        }
      }
      const guard = createEntryGuard(); for (const entry of result) guard(entry);
      const ordered = result.map(entry => ({ entry, path: entry.archiveChain?.join('/') ?? entry.virtualPath, archive: false }));
      const comparePaths = createComicPagePathComparator(ordered);
      return ordered.sort((a, b) => comparePaths(a.path, b.path)).map(({ entry }) => entry);
    })().finally(() => indexing.delete(key));
    indexing.set(key, pending);
  }
  const entries = await pending;
  cache.delete(id);
  cache.set(id, { signature, entries });
  while (cache.size > 16) cache.delete(cache.keys().next().value!);
  trimMetadata();
  return entries;
}
function copyEntry(entry: Readonly<ArchiveEntry>): ArchiveEntry {
  return entry.archiveChain ? { ...entry, archiveChain: [...entry.archiveChain] } : { ...entry };
}
export async function 读取压缩包图片列表(file: string): Promise<ArchiveEntry[]> {
  try { return (await bounded(() => catalog(file, 0, 'foreground'), 'foreground', format(file) !== 'zip')).map(copyEntry); } catch (error) { throw normalizeArchiveError(error); }
}
async function firstArchivePage(file: ArchiveSource, depth = 0): Promise<ComicArchivePage<ArchiveEntry> | undefined> {
  return firstComicArchivePage(await rawList(file), entry => entry.virtualPath, entry => {
    if (depth >= 3) throw new 压缩包服务错误('ARCHIVE_LIMIT_EXCEEDED', '压缩包嵌套超过 3 层，请解压一层后打开。');
    return withArchiveChild(file, entry, child => firstArchivePage(child, depth + 1), 'background');
  });
}

async function coverCandidates(file: string): Promise<ArchiveEntry[]> {
  const saved = cache.get(file);
  if (saved?.signature === statSignature(await fs.stat(file))) return saved.entries.slice(0, 1);
  const first = await firstArchivePage(file);
  if (!first) return [];
  return [first.chain.length === 1 ? first.entry : { ...first.entry, virtualPath: nestedVirtualPath(first.chain), archiveChain: first.chain }];
}
export async function 读取压缩包封面列表(file: string): Promise<ArchiveEntry[]> {
  try { return (await bounded(() => coverCandidates(file), 'background', format(file) !== 'zip')).map(copyEntry); } catch (error) { throw normalizeArchiveError(error); }
}
/** Metadata work must never decompress containers ahead of visible covers. */
export async function 读取压缩包快速页数(file: string): Promise<number | null> {
  try { return await bounded(async () => {
    const saved = cache.get(file);
    if (saved?.signature === statSignature(await fs.stat(file))) return saved.entries.length;
    const entries = await rawList(file);
    return entries.some(entry => isNestedArchive(entry.virtualPath)) ? null : entries.filter(entry => isImage(entry.virtualPath)).length;
  }, 'background', format(file) !== 'zip'); } catch (error) { throw normalizeArchiveError(error); }
}
export async function 读取压缩包单张图片(file: string, name: string, maxBytes: number = ARCHIVE_LIMITS.imageBytes, priority: Priority = 'background', coverOnly = false, signal?: AbortSignal): Promise<Buffer> {
  try {
    validateEntryName(name);
    validateReadLimit(maxBytes);
    return await bounded(async () => {
      // Validate the entire directory first, including entries after the requested page.
      const entries = coverOnly ? await coverCandidates(file) : await catalog(file, 0, priority);
      signal?.throwIfAborted();
      const entry = entries.find(item => item.virtualPath === name);
      if (!entry) throw new 压缩包服务错误("ARCHIVE_ENTRY_NOT_FOUND", "压缩包中没有找到当前图片。");
      if (entry.size > maxBytes) throw new 压缩包服务错误("ARCHIVE_IMAGE_TOO_LARGE", "当前图片过大，暂时无法安全读取。");
      async function readChain(current: ArchiveSource, parts: string[], depth: number): Promise<Buffer> {
        const entries = await rawList(current), selected = entries.find(item => item.virtualPath === parts[depth]);
        if (!selected) throw new 压缩包服务错误('ARCHIVE_ENTRY_NOT_FOUND', '内层压缩包中没有找到当前图片。');
        signal?.throwIfAborted();
        if (depth === parts.length - 1) return rawRead(current, selected, maxBytes, signal);
        return withArchiveChild(current, selected, child => readChain(child, parts, depth + 1), priority);
      }
      if (entry.archiveChain) return readChain(file, entry.archiveChain, 0);
      const directory = zipDirectories.get(file);
      const indexed = directory?.entries.get(name);
      if (directory && indexed && indexed.uncompressedSize === entry.size) {
        const bytes = await readStoredZip(file, indexed, directory.signature, signal);
        if (bytes) {
          archiveMetrics.zipReads++;
          archiveMetrics.storedReads++;
          return bytes;
        }
      }
      return rawRead(file, entry, maxBytes, signal);
    }, priority, format(file) !== 'zip', signal);
  } catch (error) { throw normalizeArchiveError(error); }
}
export function 是压缩包服务错误(error: unknown): error is 压缩包服务错误 { return error instanceof 压缩包服务错误; }

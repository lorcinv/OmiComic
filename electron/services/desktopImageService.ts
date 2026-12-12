import { net, protocol } from 'electron';
import { promises as fs } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { SharedImageRead } from './sharedImageRead';
import { promoteArchiveRead } from './archiveService';
import { statSignature } from './storedZipReader';
import { readerBodyWork } from './foregroundWork';
import { imageAnimation, probeImageAnimation } from '../shared/imageAnimation';
import { epubImageResponse } from './epubImageStreams';

type Dimensions = { width?: number; height?: number; staticJpeg?: boolean };
type Priority = 'foreground' | 'background';
type ArchivePage = { innerPath: string; load: (signal: AbortSignal, priority: Priority) => Promise<Buffer> };
type Entry = Dimensions & { token: string; key: string; file: string; signature: string; mime: string; bytes: number; animated?: boolean;
  buffer?: Buffer; load?: ArchivePage['load']; read: SharedImageRead; header?: Promise<void>; priority?: Priority };
const entries = new Map<string, Entry>(), tokens = new Map<string, Entry>();
const buffered = new Map<string, Entry>();
// Compressed/source bytes are independent from the reader's decoded-image window.
const byteLimit = Math.min(256 * 1024 ** 2, Math.max(64 * 1024 ** 2, os.totalmem() / 128));
let bytes = 0;
const serialSampling = os.totalmem() <= 8 * 1024 ** 3;
const result = (entry: Entry) => ({ url: `omicomic-image://page/${entry.token}`, width: entry.width, height: entry.height,
  encodedBytes: entry.bytes, animated: entry.animated, staticJpeg: entry.staticJpeg, serialSampling });
function probe(entry: Entry, data: Buffer, dimensions: (data: Buffer) => Dimensions | null) {
  Object.assign(entry, dimensions(data));
  // A filename alone is not enough: archives can contain renamed animations.
  entry.staticJpeg = entry.mime === 'image/jpeg' && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
}

function remember(entry: Entry) {
  entries.set(entry.key, entry); tokens.set(entry.token, entry);
  while (entries.size > 4096) {
    const oldest = entries.values().next().value!;
    entries.delete(oldest.key); tokens.delete(oldest.token); release(oldest);
  }
}
function release(entry: Entry) {
  if (buffered.delete(entry.token)) bytes -= entry.buffer?.length ?? 0;
  entry.buffer = undefined;
}
function keep(entry: Entry, buffer: Buffer) {
  if (buffer.length > byteLimit || entries.get(entry.key) !== entry) return;
  release(entry); entry.buffer = buffer; buffered.set(entry.token, entry); bytes += buffer.length;
  while (bytes > byteLimit && buffered.size > 1) release(buffered.values().next().value!);
}
async function read(entry: Entry, priority: Priority, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (entry.buffer) { buffered.delete(entry.token); buffered.set(entry.token, entry); return entry.buffer; }
  if (!entry.load) throw new Error('No archive loader');
  const shared = entry.read.activeSignal;
  if (shared && !shared.aborted && priority === 'foreground') promoteArchiveRead(shared);
  return entry.read.read(async active => {
    const buffer = await entry.load!(active, priority);
    if (statSignature(await fs.stat(entry.file)) !== entry.signature) throw Error('Archive changed while reading');
    active.throwIfAborted();
    keep(entry, buffer);
    return buffer;
  }, signal);
}

function getEntry(file: string, mime: string, stamp: string, size: number, archive?: ArchivePage) {
  const key = JSON.stringify([file, stamp, archive?.innerPath ?? '']);
  let entry = entries.get(key);
  if (!entry) {
    entry = { token: randomUUID(), key, file, signature: stamp, mime, bytes: size, load: archive?.load, read: new SharedImageRead() };
    remember(entry);
  } else { entries.delete(key); entries.set(key, entry); }
  return entry;
}

/** Preview callers have already authorized the archive. Recheck the signature
 * after waiting for capacity, before borrowing even a warm buffer. */
export async function readCachedDesktopArchiveBytes(file: string, mime: string, stamp: string, archive: ArchivePage, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const stat = await fs.stat(file);
  if (!stat.isFile() || statSignature(stat) !== stamp) throw Error('Archive changed while waiting');
  return read(getEntry(file, mime, stamp, stat.size, archive), 'background', signal);
}

/** Only called after the IPC path authorization. URLs contain an opaque capability,
 * never a filesystem path. File signatures prevent reuse after external edits. */
export function prepareDesktopImage(file: string, mime: string, dimensions: (data: Buffer) => Dimensions | null,
  archive?: ArchivePage, signal?: AbortSignal, priority: Priority = 'foreground') {
  const prepare = () => prepareImage(file, mime, dimensions, archive, signal, priority);
  return priority === 'foreground' ? readerBodyWork(prepare) : prepare();
}

async function prepareImage(file: string, mime: string, dimensions: (data: Buffer) => Dimensions | null,
  archive: ArchivePage | undefined, signal: AbortSignal | undefined, priority: Priority) {
  signal?.throwIfAborted();
  const stat = await fs.stat(file), stamp = statSignature(stat);
  signal?.throwIfAborted();
  if (!stat.isFile() || (!archive && stat.size > 256 * 1024 ** 2)) throw new Error('IMAGE_TOO_LARGE');
  const entry = getEntry(file, mime, stamp, stat.size, archive);
  entry.priority = priority;
  if (archive) {
    const buffer = await read(entry, priority, signal);
    signal?.throwIfAborted();
    probe(entry, buffer, dimensions); entry.bytes = buffer.length; entry.animated = imageAnimation(buffer) === true;
  } else {
    const current = entry;
    current.header ??= (async () => {
      const handle = await fs.open(file, 'r');
      try {
        const header = Buffer.alloc(Math.min(stat.size, 256 * 1024)); await handle.read(header, 0, header.length, 0); probe(current, header, dimensions);
        current.animated = imageAnimation(header) ?? await probeImageAnimation(async (offset, size) => {
          const buffer = Buffer.alloc(size), result = await handle.read(buffer, 0, size, offset);
          return buffer.subarray(0, result.bytesRead);
        }, stat.size);
      }
      finally { await handle.close(); }
    })().catch(error => { current.header = undefined; throw error; });
    await current.header;
  }
  signal?.throwIfAborted(); return result(entry);
}

export function registerDesktopImageProtocol() {
  protocol.handle('omicomic-image', async request => {
    try {
      const url = new URL(request.url);
      if (url.hostname === 'epub' && request.method === 'GET') return await epubImageResponse(url, request.signal);
      const entry = url.hostname === 'page' ? tokens.get(url.pathname.slice(1)) : undefined;
      if (!entry || request.method !== 'GET') return new Response(null, { status: 404 });
      // Recheck the source for every fetch. Replacing a file never serves stale bytes.
      if (statSignature(await fs.stat(entry.file)) !== entry.signature) return new Response(null, { status: 410 });
      const headers = { 'Content-Type': entry.mime, 'Content-Length': String(entry.bytes),
        'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
      if (entry.load) {
        const fetchBytes = () => read(entry, entry.priority ?? 'foreground', request.signal);
        const bytes = await (entry.priority === 'background' ? fetchBytes() : readerBodyWork(fetchBytes));
        return new Response(new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.length), { headers });
      }
      const response = await net.fetch(pathToFileURL(entry.file).href, { signal: request.signal });
      return new Response(response.body, { status: response.status, headers });
    } catch { return new Response(null, { status: 404 }); }
  });
}

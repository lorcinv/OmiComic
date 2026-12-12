import { promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { crc32 as nativeCrc32 } from 'node:zlib';
import type { Entry } from 'yauzl';
import { ARCHIVE_LIMITS } from './archiveSafety';

export const statSignature = (stat: { size: number; mtimeMs: number; ctimeMs: number }) =>
  `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;

let table: Uint32Array | undefined;
export function zipCrc32(data: Buffer, previous = 0) {
  if (typeof nativeCrc32 === 'function') return nativeCrc32(data, previous);
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  let crc = previous ^ 0xffffffff;
  for (const byte of data) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Indexed entries are replaced with the central directory on a signature change.
// Keep only a bounded copy of the raw name, never its entire extra-field buffer.
type Stored = { name: Buffer; end: number; offset?: number };
const stored = new WeakMap<Entry, Stored>();
export function indexStoredEntry(entry: Entry, fileSize: number, end: number) {
  if (!Number.isSafeInteger(end) || end < 30 || end > fileSize ||
      fileSize >= 0xffffffff || entry.versionNeededToExtract >= 45 ||
      entry.extraFields.some(field => field.id === 1) || entry.compressionMethod !== 0 ||
      entry.isEncrypted() || entry.generalPurposeBitFlag & 0x2040 ||
      entry.compressedSize !== entry.uncompressedSize || entry.fileNameRaw.length > 4096) return;
  stored.set(entry, { name: Buffer.from(entry.fileNameRaw), end });
}

type Handle = {
  opening: Promise<FileHandle>; signature: string; users: number;
  retired: boolean; idle?: ReturnType<typeof setTimeout>;
};
const handles = new Map<string, Handle>();
function retire(file: string, slot: Handle) {
  if (handles.get(file) === slot) handles.delete(file);
  clearTimeout(slot.idle);
  slot.retired = true;
  if (!slot.users) void slot.opening.then(handle => handle.close()).catch(() => {});
}
export function closeStoredZipHandles() {
  for (const [file, slot] of handles) retire(file, slot);
}
export function invalidateStoredZip(file: string, signature: string) {
  const slot = handles.get(file);
  if (slot && slot.signature !== signature) retire(file, slot);
}

function acquire(file: string, signature: string) {
  invalidateStoredZip(file, signature);
  const slot = handles.get(file) ?? { opening: fs.open(file, 'r'), signature, users: 0, retired: false };
  clearTimeout(slot.idle);
  slot.users++;
  handles.delete(file);
  handles.set(file, slot);
  while (handles.size > 8) {
    const [oldest, handle] = handles.entries().next().value!;
    retire(oldest, handle);
  }
  return slot;
}

export async function readStoredZip(file: string, entry: Entry, signature: string, signal?: AbortSignal) {
  const info = stored.get(entry);
  if (!info) return;
  signal?.throwIfAborted();
  const slot = acquire(file, signature);
  const deadline = Date.now() + ARCHIVE_LIMITS.timeoutMs;
  try {
    const handle = await slot.opening;
    // An open descriptor can continue to point at a replaced file.
    const verify = async () => {
      const [opened, current] = await Promise.all([handle.stat(), fs.stat(file)]);
      if (statSignature(opened) !== signature || statSignature(current) !== signature) throw Error('Archive changed while reading');
      return current.size;
    };
    const size = Math.min(info.end, await verify());
    const readAt = async (start: number, length: number) => {
      signal?.throwIfAborted();
      if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) || length < 0 ||
          length > ARCHIVE_LIMITS.imageBytes || start > size - length) throw Error('Invalid ZIP range');
      const buffer = Buffer.allocUnsafe(length);
      let cursor = 0;
      while (cursor < length) {
        signal?.throwIfAborted();
        if (Date.now() > deadline) throw Error('Archive read timed out');
        const { bytesRead } = await handle.read(buffer, cursor, Math.min(length - cursor, 2 * 1024 ** 2), start + cursor);
        if (!bytesRead) throw Error('Unexpected EOF in ZIP');
        cursor += bytesRead;
      }
      return buffer;
    };

    if (info.offset === undefined) {
      const start = entry.relativeOffsetOfLocalHeader;
      const header = await readAt(start, 30);
      if (header.readUInt32LE(0) !== 0x04034b50 || header.readUInt16LE(8) !== 0 ||
          header.readUInt16LE(6) !== entry.generalPurposeBitFlag) throw Error('Invalid ZIP local header');
      if (header.readUInt16LE(4) >= 45 || header.readUInt32LE(18) === 0xffffffff || header.readUInt32LE(22) === 0xffffffff) return;
      const nameLength = header.readUInt16LE(26), extraLength = header.readUInt16LE(28);
      if (nameLength !== info.name.length) throw Error('ZIP filename mismatch');
      const fields = await readAt(start + 30, nameLength + extraLength);
      if (!fields.subarray(0, nameLength).equals(info.name)) throw Error('ZIP filename mismatch');
      for (let pos = nameLength; pos < fields.length;) {
        if (fields.length - pos < 4) throw Error('Truncated ZIP extra field');
        const id = fields.readUInt16LE(pos);
        pos += 4 + fields.readUInt16LE(pos + 2);
        if (pos > fields.length) throw Error('Invalid ZIP extra field length');
        if (id === 1) return; // local-only ZIP64 metadata
      }
      // With a data descriptor the sizes and CRC live after the payload.
      if (!(entry.generalPurposeBitFlag & 8) && (header.readUInt32LE(18) !== entry.compressedSize ||
          header.readUInt32LE(22) !== entry.uncompressedSize || header.readUInt32LE(14) !== entry.crc32)) throw Error('Invalid ZIP local sizes or CRC');
      const offset = start + 30 + nameLength + extraLength;
      if (offset > size - entry.uncompressedSize) throw Error('Invalid ZIP data range');
      info.offset = offset;
    }
    const bytes = await readAt(info.offset, entry.uncompressedSize);
    signal?.throwIfAborted();
    if (zipCrc32(bytes) !== entry.crc32) throw Error('ZIP CRC mismatch');
    await verify();
    signal?.throwIfAborted();
    return bytes;
  } catch (error) {
    if (!signal?.aborted) retire(file, slot);
    throw error;
  } finally {
    if (--slot.users === 0) {
      if (slot.retired) retire(file, slot);
      else {
        slot.idle = setTimeout(() => retire(file, slot), 30000);
        slot.idle.unref();
      }
    }
  }
}

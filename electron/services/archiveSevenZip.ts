import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { promises as fs } from "node:fs";
import os from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isNestedArchive } from './nestedArchiveCache';
import { ARCHIVE_LIMITS, createEntryGuard, failLimit, isImage, 压缩包服务错误, type ArchiveEntry } from "./archiveSafety";

declare const __OMICOMIC_BUNDLED__: boolean | undefined;
const path7z: string = typeof __OMICOMIC_BUNDLED__ !== "undefined" && __OMICOMIC_BUNDLED__
  ? path.join(process.resourcesPath, "7zip", process.platform === 'win32' ? '7z.exe' : '7zz')
  : require("7zip-bin-full").path7z;

// Only the bundled executable is used. It writes to stdout and receives no shell commands.
async function run<T>(args: string[], maxBytes: number, consume: (stream: Readable) => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  if (!path.isAbsolute(path7z)) throw new Error("Bundled 7-Zip is required");
  const executable = path7z.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
  const child = spawn(executable, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  let failure: Error | undefined;
  const kill = (error: Error) => { failure ??= error; child.kill("SIGKILL"); };
  const abort = () => kill(new Error('Image read cancelled'));
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => kill(new 压缩包服务错误("ARCHIVE_LIMIT_EXCEEDED", "压缩包处理超时，请拆分后再打开。")), ARCHIVE_LIMITS.timeoutMs);
  child.stderr.on("data", (chunk: Buffer) => { if (stderr.length < 8192) stderr += chunk.toString("utf8").slice(0, 8192 - stderr.length); });
  const exited = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => {
      if (failure) reject(failure);
      else if (code !== 0) reject(/password|encrypted/i.test(stderr) ? new 压缩包服务错误("ARCHIVE_ENCRYPTED", "暂不支持加密压缩包。") : new Error(stderr || "7z failed"));
      else resolve();
    });
  });
  async function* boundedOutput() {
    let length = 0;
    for await (const chunk of child.stdout) {
      length += chunk.length;
      if (length > maxBytes) throw new 压缩包服务错误("ARCHIVE_IMAGE_TOO_LARGE", "压缩包输出超过安全读取限制。");
      yield chunk;
    }
  }
  const stream = Readable.from(boundedOutput(), { objectMode: false });
  const output = consume(stream);
  try {
    const [result] = await Promise.all([output, exited]);
    return result;
  } catch (error) {
    child.kill("SIGKILL");
    stream.destroy();
    await Promise.allSettled([output, exited]);
    throw failure ?? error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

const collect = async (stream: Readable) => Buffer.concat(await stream.toArray());

export async function listSevenZip(archivePath: string): Promise<ArchiveEntry[]> {
  const output = await run(["l", "-slt", "-ba", "-sccUTF-8", "-p", "--", path.resolve(archivePath)], ARCHIVE_LIMITS.listingBytes, collect);
  const guard = createEntryGuard();
  const entries: ArchiveEntry[] = [];
  let totalSize = 0;
  for (const block of output.toString("utf8").replace(/^[\r\n]+|[\r\n]+$/g, "").split(/\r?\n\r?\n/)) {
    if (!block) continue;
    const fields = new Map<string, string>();
    for (const line of block.split(/\r?\n/)) {
      const divider = line.indexOf(" = ");
      if (divider < 1 || fields.has(line.slice(0, divider))) throw new Error("Malformed 7z listing");
      fields.set(line.slice(0, divider), line.slice(divider + 3));
    }
    const name = fields.get("Path");
    const sizeField = fields.get("Size");
    if (!name || sizeField === undefined || !/^\d+$/.test(sizeField)) throw new Error("Malformed 7z entry");
    const size = Number(sizeField);
    guard({ virtualPath: name, size });
    totalSize += size;
    // Refuse unusually large decoder dictionaries before extracting page data.
    const method = fields.get("Method") ?? "";
    for (const match of method.matchAll(/(?:LZMA2?|PPMd):([0-9]+)([bkm])?/gi)) {
      const value = Number(match[1]);
      const unit = match[2]?.toLowerCase();
      const bytes = unit === "m" ? value * 1024 * 1024 : unit === "k" ? value * 1024 : unit === "b" ? value : 2 ** value;
      if (bytes > 128 * 1024 * 1024) failLimit();
    }
    for (const match of method.matchAll(/v\d+:m\d+:(\d+)([bkmg])?/gi)) {
      const value = Number(match[1]);
      const unit = match[2]?.toLowerCase();
      const bytes = unit ? value * ({ b: 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[unit] ?? 1) : 2 ** value;
      if (bytes > 128 * 1024 * 1024) failLimit();
    }
    if (fields.get("Split Before") === "+" || fields.get("Split After") === "+") throw new Error("Multipart archives are unsupported");
    if (fields.get("Encrypted") === "+") throw new 压缩包服务错误("ARCHIVE_ENCRYPTED", "暂不支持加密压缩包。");
    // RAR5 listings include these keys with empty values for regular files.
    if (["Symbolic Link", "Hard Link", "Copy Link"].some(key => Boolean(fields.get(key)?.trim()))) throw new 压缩包服务错误("ARCHIVE_UNSAFE_ENTRY", "压缩包包含不支持的链接。");
    if (fields.get("Folder") !== "+" && !fields.get("Attributes")?.startsWith("D") && (isImage(name) || isNestedArchive(name))) {
      const modifiedAt = Date.parse((fields.get("Modified") ?? "").replace(" ", "T"));
      entries.push({ virtualPath: name, size, modifiedAt: Number.isFinite(modifiedAt) ? modifiedAt : undefined });
    }
  }
  const stat = await fs.stat(archivePath);
  if (totalSize > 1024 * 1024 && totalSize > Math.max(stat.size, 1) * ARCHIVE_LIMITS.ratio) failLimit();
  return entries;
}
function entryArgs(archivePath: string, entry: ArchiveEntry, maxBytes: number): string[] {
  if (entry.size > maxBytes) throw new 压缩包服务错误("ARCHIVE_IMAGE_TOO_LARGE", "当前图片过大，暂时无法安全读取。");
  // -spd disables wildcard expansion, -- ends option parsing, absolute archive paths avoid @listfile syntax.
  // Names beginning @ cannot safely be passed as literal 7z selectors; fail closed instead.
  if (entry.virtualPath.startsWith("@")) failLimit();
  // RAR5 rejects 7z's MemUse decoder option. RAR dictionaries are bounded at indexing above.
  const decoderOptions = /\.(rar|cbr)$/i.test(archivePath) ? [] : ["-mmemuse=512m"];
  const threads = Math.max(1, Math.min(8, Math.floor(os.availableParallelism() / 2)));
  return ["x", "-so", "-y", "-spd", `-mmt=${threads}`, ...decoderOptions, "-p", "--", path.resolve(archivePath), entry.virtualPath];
}

export async function readSevenZip(archivePath: string, entry: ArchiveEntry, maxBytes: number, signal?: AbortSignal): Promise<Buffer> {
  const data = await run(entryArgs(archivePath, entry, maxBytes), maxBytes, collect, signal);
  if (data.length !== entry.size) throw new Error("7z output size mismatch");
  return data;
}

export async function copySevenZip(archivePath: string, entry: ArchiveEntry, maxBytes: number, destination: string): Promise<void> {
  await run(entryArgs(archivePath, entry, maxBytes), maxBytes, stream => pipeline(stream, createWriteStream(destination, { flags: 'wx' })));
}

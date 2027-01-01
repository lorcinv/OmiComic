import { readFileSync } from "node:fs";

export const desktopPdfWorkerName = "omicomic-pdf.worker.mjs";

export function patchPdfWorker(sourcePath: string, thresholdBytes: number, maxCacheBytes: number) {
  let worker = readFileSync(sourcePath, "utf8");
  // Match exactly once, so a PDF.js upgrade cannot silently drop a required change.
  function replace(original: string, replacement: string) {
    const index = worker.indexOf(original);
    if (index < 0 || index !== worker.lastIndexOf(original)) {
      throw new Error(`Unable to apply the PDF.js patch (${sourcePath}): ${original}`);
    }
    worker = worker.slice(0, index) + replacement + worker.slice(index + original.length);
  }

  replace("super(new Uint8Array(length), 0, length, null);", `const large = length > ${thresholdBytes};
    super(new Uint8Array(large ? 0 : length), 0, length, null);
    if (large) {
      this.bytes = new LargePdfBuffer(
        length,
        chunkSize,
        ${maxCacheBytes},
        evicted => {
          this._loadedChunks.delete(evicted);
          if (this._lastSuccessfulEnsureByteChunk === evicted) {
            this._lastSuccessfulEnsureByteChunk = -1;
          }
        },
        idx => idx * chunkSize < this.progressiveDataLength || Boolean(this.manager?._requestsByChunk?.has(idx)),
      );
    }`);
  replace("if (chunk > this.numChunks || chunk === this._lastSuccessfulEnsureByteChunk) {",
    "if (chunk > this.numChunks || (!(this.bytes instanceof LargePdfBuffer) && chunk === this._lastSuccessfulEnsureByteChunk)) {");
  replace("this.ensureByte(pos);\n    }\n    return this.bytes[this.pos++];", `this.ensureByte(pos);
    }
    return this.bytes instanceof LargePdfBuffer ? this.bytes.byteAt(this.pos++) : this.bytes[this.pos++];
  }
  clone() {
    if (!(this.bytes instanceof LargePdfBuffer)) return super.clone();
    const data = this.getByteRange(this.start, this.end);
    return new Stream(data, 0, data.length, this.dict?.clone());`);
  // PDF cross-reference stream offsets are unsigned, including those above 2 GiB.
  replace("offset = offset << 8 | offsetByte;", "offset = offset * 256 + offsetByte;");
  replace("new Uint8Array(stream.bytes.buffer, stream.start, stream.end - stream.start)",
    "stream.getByteRange(stream.start, stream.end)");
  // Index recovery and whole-file operations cannot assemble a large PDF into one buffer.
  replace("requestAllChunks(noFetch = false) {\n    if (!noFetch) {", `requestAllChunks(noFetch = false) {
    if (!noFetch && this.stream.bytes instanceof LargePdfBuffer) {
      return Promise.reject(new InvalidPDFException("大型 PDF 需要有效的交叉引用索引，无法整文件读取。"));
    }
    if (!noFetch) {`);

  const sparseBuffer = readFileSync("scripts/largePdfBuffer.mjs", "utf8");
  return sparseBuffer + "\n" + worker.replace(/\n\/\/# sourceMappingURL=[^\n]+/, "");
}

export function desktopPdfWorker() {
  return patchPdfWorker("node_modules/pdfjs-dist/build/pdf.worker.mjs", 256 * 1024 ** 2, 256 * 1024 ** 2);
}

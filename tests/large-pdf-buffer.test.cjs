const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const GiB = 1024 ** 3;

function loadLargePdfBuffer() {
  const source = fs.readFileSync(path.resolve('scripts/largePdfBuffer.mjs'), 'utf8');
  return vm.runInNewContext(`${source}\nLargePdfBuffer;`, {});
}

test('LargePdfBuffer handles 8 GiB offsets, LRU eviction, pinned edges, and missing chunks', () => {
  const LargePdfBuffer = loadLargePdfBuffer();
  const chunkSize = 1024;
  const length = 8 * GiB;
  const evicted = [];
  const protectedChunks = new Set([5]);
  // maxChunks enforces a floor of 128 chunks to keep PDF metadata hot.
  const buf = new LargePdfBuffer(
    length,
    chunkSize,
    64 * chunkSize,
    idx => evicted.push(idx),
    idx => protectedChunks.has(idx),
  );
  assert.equal(buf.maxChunks, 128);
  assert.equal(buf.numChunks, 8 * GiB / chunkSize);

  const header = Buffer.alloc(chunkSize, 0x11);
  const tail1 = Buffer.alloc(chunkSize, 0x22);
  const tail2 = Buffer.alloc(chunkSize, 0x33);
  const pinnedMid = Buffer.alloc(chunkSize, 0x44);
  buf.set(header, 0);
  buf.set(tail1, length - 2 * chunkSize);
  buf.set(tail2, length - chunkSize);
  buf.set(pinnedMid, 5 * chunkSize);

  // Fill beyond maxChunks across offsets above 4 GiB and 6 GiB.
  const highBase = 6 * GiB;
  for (let i = 0; i < 160; i++) {
    buf.set(Buffer.alloc(chunkSize, i & 0xff), highBase + i * chunkSize);
  }
  assert.equal(buf._chunks.size, 128);
  assert.ok(evicted.length > 0);
  // Header, last two chunks, and protected mid chunk must remain resident.
  assert.equal(buf.byteAt(0), 0x11);
  assert.equal(buf.byteAt(length - 2 * chunkSize), 0x22);
  assert.equal(buf.byteAt(length - chunkSize), 0x33);
  assert.equal(buf.byteAt(5 * chunkSize), 0x44);
  // Most recently written high-offset chunks above 6 GiB remain readable.
  const lastChunkOffset = highBase + 159 * chunkSize;
  assert.equal(buf.byteAt(lastChunkOffset), 159);
  assert.deepEqual(Array.from(buf.subarray(lastChunkOffset, lastChunkOffset + 4)), [159, 159, 159, 159]);
  // Cross-chunk subarray across the 6 GiB boundary.
  const prevChunkOffset = highBase + 158 * chunkSize;
  assert.deepEqual(Array.from(buf.subarray(prevChunkOffset + chunkSize - 2, lastChunkOffset + 2)), [158, 158, 159, 159]);
  // Evicted chunk throws explicitly rather than dereferencing undefined.
  assert.throws(() => buf.subarray(highBase, highBase + 4), /Missing PDF chunk/);
  assert.equal(buf.byteAt(highBase), undefined);
  assert.ok(!evicted.includes(0));
  assert.ok(!evicted.includes(buf.numChunks - 1));
  assert.ok(!evicted.includes(buf.numChunks - 2));
  assert.ok(!evicted.includes(5));
});

test('patchPdfWorker patches both desktop and legacy pdf.worker.mjs cleanly', () => {
  const source = fs.readFileSync(path.resolve('scripts/desktopPdfWorker.ts'), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(transpiled, { module: mod, exports: mod.exports, require });
  const desktopOut = mod.exports.patchPdfWorker('node_modules/pdfjs-dist/build/pdf.worker.mjs', 256 * 1024 ** 2, 256 * 1024 ** 2);
  const legacyOut = mod.exports.patchPdfWorker('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 64 * 1024 ** 2, 64 * 1024 ** 2);
  for (const out of [desktopOut, legacyOut]) {
    assert.ok(out.includes('class LargePdfBuffer'));
    assert.ok(out.includes('offset = offset * 256 + offsetByte;'));
    assert.ok(out.includes('this._loadedChunks.delete(evicted)'));
    assert.ok(out.includes('this._lastSuccessfulEnsureByteChunk = -1'));
    assert.ok(out.includes('(!(this.bytes instanceof LargePdfBuffer) && chunk === this._lastSuccessfulEnsureByteChunk)'));
    assert.ok(out.includes('大型 PDF 需要有效的交叉引用索引'));
    assert.ok(!out.includes('offset = offset << 8 | offsetByte;'));
  }
  assert.ok(desktopOut.includes(`const large = length > ${256 * 1024 ** 2};`));
  assert.ok(legacyOut.includes(`const large = length > ${64 * 1024 ** 2};`));
});

// PDF.js keeps fetched ranges for the lifetime of the document. Back large PDFs
// with bounded LRU chunks so an unopened or cold region costs no renderer memory.
class LargePdfBuffer {
  constructor(length, chunkSize, maxBytes = 256 * 1024 * 1024, onEvict = null, isProtected = null) {
    this._chunks = new Map();
    this._onEvict = typeof onEvict === "function" ? onEvict : null;
    this._isProtected = typeof isProtected === "function" ? isProtected : null;
    this.length = this.byteLength = length;
    this.chunkSize = chunkSize;
    this.numChunks = Math.ceil(length / chunkSize);
    this.maxChunks = Math.max(128, Math.ceil(maxBytes / Math.max(1, chunkSize)));
  }

  _touch(index, chunk) {
    this._chunks.delete(index);
    this._chunks.set(index, chunk);
  }

  set(data, begin) {
    if (!data.length) return;
    const firstWritten = Math.floor(begin / this.chunkSize);
    const lastWritten = Math.floor((begin + data.length - 1) / this.chunkSize);
    for (let offset = 0; offset < data.length;) {
      const pos = begin + offset;
      const index = Math.floor(pos / this.chunkSize);
      const start = pos % this.chunkSize;
      const count = Math.min(data.length - offset, this.chunkSize - start);
      let chunk = this._chunks.get(index);
      if (!chunk) {
        const available = this.length - index * this.chunkSize;
        chunk = new Uint8Array(Math.min(this.chunkSize, available));
      }
      chunk.set(data.subarray(offset, offset + count), start);
      this._touch(index, chunk);
      offset += count;
    }
    this._evict(firstWritten, lastWritten);
  }

  _evict(firstWritten, lastWritten) {
    while (this._chunks.size > this.maxChunks) {
      let evicted = -1;
      for (const index of this._chunks.keys()) {
        if (index === 0 || index >= this.numChunks - 2) continue;
        if (index >= firstWritten && index <= lastWritten) continue;
        if (this._isProtected && this._isProtected(index)) continue;
        evicted = index;
        break;
      }
      if (evicted < 0) break;
      this._chunks.delete(evicted);
      if (this._onEvict) this._onEvict(evicted);
    }
  }

  byteAt(pos) {
    const index = Math.floor(pos / this.chunkSize);
    const chunk = this._chunks.get(index);
    if (!chunk) return undefined;
    this._touch(index, chunk);
    return chunk[pos % this.chunkSize];
  }

  subarray(begin, end) {
    if (begin >= end) return new Uint8Array();
    const first = Math.floor(begin / this.chunkSize);
    const start = begin % this.chunkSize;
    const length = end - begin;
    if (start + length <= this.chunkSize) {
      const chunk = this._chunks.get(first);
      if (!chunk) throw new Error("Missing PDF chunk");
      this._touch(first, chunk);
      return chunk.subarray(start, start + length);
    }

    const result = new Uint8Array(length);
    for (let offset = 0; offset < length;) {
      const pos = begin + offset;
      const index = Math.floor(pos / this.chunkSize);
      const chunkStart = pos % this.chunkSize;
      const count = Math.min(length - offset, this.chunkSize - chunkStart);
      const chunk = this._chunks.get(index);
      if (!chunk) throw new Error("Missing PDF chunk");
      this._touch(index, chunk);
      result.set(chunk.subarray(chunkStart, chunkStart + count), offset);
      offset += count;
    }
    return result;
  }
}

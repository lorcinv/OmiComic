// PDF.js keeps fetched ranges for the lifetime of the document. Back large PDFs
// with separate chunks so an unopened region costs no renderer memory.
class LargePdfBuffer {
  #chunks = new Map();

  constructor(length, chunkSize) {
    this.length = this.byteLength = length;
    this.chunkSize = chunkSize;
  }

  set(data, begin) {
    for (let offset = 0; offset < data.length;) {
      const pos = begin + offset;
      const index = Math.floor(pos / this.chunkSize);
      const start = pos % this.chunkSize;
      const count = Math.min(data.length - offset, this.chunkSize - start);
      let chunk = this.#chunks.get(index);
      if (!chunk) {
        const available = this.length - index * this.chunkSize;
        chunk = new Uint8Array(Math.min(this.chunkSize, available));
        this.#chunks.set(index, chunk);
      }
      chunk.set(data.subarray(offset, offset + count), start);
      offset += count;
    }
  }

  byteAt(pos) {
    return this.#chunks.get(Math.floor(pos / this.chunkSize))?.[pos % this.chunkSize];
  }

  subarray(begin, end) {
    if (begin >= end) return new Uint8Array();
    const first = Math.floor(begin / this.chunkSize);
    const start = begin % this.chunkSize;
    const length = end - begin;
    if (start + length <= this.chunkSize) {
      return this.#chunks.get(first).subarray(start, start + length);
    }

    const result = new Uint8Array(length);
    for (let offset = 0; offset < length;) {
      const pos = begin + offset;
      const start = pos % this.chunkSize;
      const count = Math.min(length - offset, this.chunkSize - start);
      result.set(this.#chunks.get(Math.floor(pos / this.chunkSize)).subarray(start, start + count), offset);
      offset += count;
    }
    return result;
  }
}

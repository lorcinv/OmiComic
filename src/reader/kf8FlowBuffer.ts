import type { SingleKf8Flow } from './mobiLimits';
import type { MobiBuffer } from './mobiRangeBuffer';

/** Present the pinned parser with a single-entry FDST without changing or
 * copying the book. The expanded table adds eight bytes before all records. */
export function withKf8Flow(source: MobiBuffer, flow: SingleKf8Flow): MobiBuffer {
  const count = new DataView(source.slice(76, 78)).getUint16(0);
  const tableEnd = 78 + count * 8;
  const table = new Uint8Array(tableEnd + 8);
  table.set(new Uint8Array(source.slice(0, tableEnd)));
  const tableView = new DataView(table.buffer);
  tableView.setUint16(76, count + 1);
  for (let at = 78; at < tableEnd; at += 8) {
    tableView.setUint32(at, tableView.getUint32(at) + 8);
  }
  const fdstStart = source.byteLength + 8;
  tableView.setUint32(tableEnd, fdstStart);

  const fdst = new Uint8Array(20);
  fdst.set([70, 68, 83, 84]); // FDST
  const fdstView = new DataView(fdst.buffer);
  fdstView.setUint32(4, 12);
  fdstView.setUint32(8, 1);
  fdstView.setUint32(16, flow.textLength);
  const byteLength = fdstStart + fdst.byteLength;
  const field = flow.headerOffset + 8 + 192;
  const relativeIndex = new Uint8Array(4);
  new DataView(relativeIndex.buffer).setUint32(0, count - flow.headerIndex);

  return {
    byteLength,
    slice(begin = 0, end = byteLength) {
      const readRecords = (start: number, stop: number) => {
        const bytes = new Uint8Array(source.slice(start - 8, stop - 8));
        const patchStart = Math.max(field, start), patchEnd = Math.min(field + 4, stop);
        if (patchStart < patchEnd) {
          bytes.set(relativeIndex.subarray(patchStart - field, patchEnd - field), patchStart - start);
        }
        return bytes;
      };
      if (begin >= table.length && end <= fdstStart) return readRecords(begin, end).buffer;
      const bytes = new Uint8Array(end - begin);
      if (begin < table.length) bytes.set(table.subarray(begin, Math.min(end, table.length)));
      const start = Math.max(begin, table.length), stop = Math.min(end, fdstStart);
      if (start < stop) bytes.set(readRecords(start, stop), start - begin);
      if (end > fdstStart) {
        const at = Math.max(begin, fdstStart);
        bytes.set(fdst.subarray(at - fdstStart, end - fdstStart), at - begin);
      }
      return bytes.buffer;
    },
  };
}

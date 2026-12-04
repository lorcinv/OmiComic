import {expect,it} from 'vitest';
import {inspectMobi,MAX_MOBI_BYTES} from '../src/reader/mobiLimits';
import {withKf8Flow} from '../src/reader/kf8FlowBuffer';
import {documentRaster} from '../src/reader/documentRaster';
import {chapterPresentation} from '../src/reader/documentSource';
import {mobiFixture} from './helpers/mobiFixture.cjs';

const asBuffer=(bytes:Uint8Array)=>Uint8Array.from(bytes).buffer;
it('validates independent MOBI records, encrypted files, oversized text, and bad offsets',()=>{
  const valid=mobiFixture(['<p>你好 Omi</p>','<p>Next</p>']);expect(inspectMobi(asBuffer(valid))).toMatchObject({kf8:false});
  expect(()=>inspectMobi(asBuffer(mobiFixture(['Book'],[],{encryption:1})))).toThrow(/DRM/);
  expect(()=>inspectMobi(asBuffer(mobiFixture(['Book'],[],{compression:17480})))).toThrow(/压缩/);
  const bad=Buffer.from(valid),start=bad.readUInt32BE(78);bad.writeUInt32BE(9*1024*1024,start+4);expect(()=>inspectMobi(asBuffer(bad))).toThrow(/上限/);
  const offset=Buffer.from(valid);offset.writeUInt32BE(MAX_MOBI_BYTES,78);expect(()=>inspectMobi(asBuffer(offset))).toThrow(/范围/);
});
it('accepts 248-byte KF8 headers with bounded metadata and rejects damaged or unsupported variants', () => {
  const text = Buffer.from('<p>Chapter</p>');
  const header = Buffer.alloc(16 + 248 + 12);
  header.writeUInt16BE(1, 0);
  header.writeUInt32BE(text.length, 4);
  header.writeUInt16BE(1, 8);
  header.write('MOBI', 16);
  header.writeUInt32BE(248, 20);
  header.writeUInt32BE(65001, 28);
  header.writeUInt32BE(8, 36);
  header.writeUInt32BE(0x40, 128);
  header.writeUInt32BE(2, 192); // FDST follows the text.
  header.writeUInt32BE(0xffffffff, 244);
  header.writeUInt32BE(3, 248); // Fragment index.
  header.writeUInt32BE(4, 252); // Skeleton index.
  header.writeUInt32BE(0xffffffff, 260);
  header.write('EXTH', 264);
  header.writeUInt32BE(12, 268);
  const fdst = Buffer.alloc(20);
  fdst.write('FDST');
  fdst.writeUInt32BE(1, 8);
  fdst.writeUInt32BE(text.length, 16);
  const index = Buffer.alloc(56);
  index.write('INDX');
  const records = [header, text, fdst, index, index];
  const pdb = Buffer.alloc(78 + records.length * 8 + 2);
  pdb.write('BOOKMOBI', 60);
  pdb.writeUInt16BE(records.length, 76);
  let offset = pdb.length;
  records.forEach((record, number) => {
    pdb.writeUInt32BE(offset, 78 + number * 8);
    offset += record.length;
  });
  const valid = Buffer.concat([pdb, ...records]);
  expect(inspectMobi(asBuffer(valid))).toMatchObject({ kf8: true });

  const unsupportedLength = Buffer.from(valid);
  unsupportedLength.writeUInt32BE(247, pdb.length + 20);
  expect(() => inspectMobi(asBuffer(unsupportedLength))).toThrow(/KF8 书目不完整/);
  const damagedExth = Buffer.from(valid);
  damagedExth.writeUInt32BE(4, pdb.length + 268);
  expect(() => inspectMobi(asBuffer(damagedExth))).toThrow(/扩展书目无效/);
  const damagedIndex = Buffer.from(valid);
  damagedIndex.writeUInt32BE(records.length, pdb.length + 252);
  expect(() => inspectMobi(asBuffer(damagedIndex))).toThrow(/KF8 INDX 记录无效/);
  const truncatedFdst = Buffer.from(valid);
  truncatedFdst.writeUInt32BE(2, pdb.readUInt32BE(94) + 8);
  expect(() => inspectMobi(asBuffer(truncatedFdst))).toThrow(/KF8 FDST 记录无效/);

  const singleFlow = Buffer.from(valid);
  singleFlow.writeUInt32BE(0x1001c, pdb.length + 192);
  singleFlow.writeUInt32BE(1, pdb.length + 196);
  const source = asBuffer(singleFlow), format = inspectMobi(source);
  expect(format.singleFlow).toEqual({ headerIndex: 0, headerOffset: pdb.length, textLength: text.length });
  const patched = withKf8Flow(source, format.singleFlow!);
  const readUint = (offset: number) => new DataView(patched.slice(offset, offset + 4)).getUint32(0);
  expect(new DataView(patched.slice(76, 78)).getUint16(0)).toBe(records.length + 1);
  expect(readUint(78)).toBe(pdb.length + 8);
  expect(readUint(pdb.length + 8 + 192)).toBe(records.length);
  const fdstStart = readUint(78 + records.length * 8);
  expect(Buffer.from(patched.slice(fdstStart, fdstStart + 4)).toString('ascii')).toBe('FDST');
  expect(readUint(fdstStart + 16)).toBe(text.length);
  expect(new DataView(source).getUint32(pdb.length + 192)).toBe(0x1001c);

  singleFlow.writeUInt32BE(2, pdb.length + 196);
  expect(() => inspectMobi(asBuffer(singleFlow))).toThrow(/KF8 FDST 记录无效/);
});
it('rejects document image bombs and active/vector resources before decoding',()=>{
  const png=Buffer.alloc(24);png.set([137,80,78,71,13,10,26,10]);png.writeUInt32BE(100000,16);png.writeUInt32BE(100000,20);expect(documentRaster(png)).toBe(null);png.writeUInt32BE(100,16);png.writeUInt32BE(200,20);expect(documentRaster(png)).toBe('image/png');expect(documentRaster(Buffer.from('<svg onload="alert(1)">'))).toBe(null);
});
it('image chapters have no text padding or artificial minimum page height while text keeps its margins',()=>{
  const image=chapterPresentation('<html><head></head><body><p>第 52 页</p><div><img src="data:image/png;base64,AAAA"></div></body></html>');expect(image.imagePage).toBe(true);expect(image.html).toContain('data-omi-image-page="true"');expect(image.html).not.toContain('第 52 页');expect(image.html).toContain('padding:0!important');
  const text=chapterPresentation('<html><head></head><body><p>小说的第一章。</p><img src="data:image/png;base64,AAAA"></body></html>');expect(text.imagePage).toBe(false);expect(text.html).toContain('padding:36px 42px');expect(text.html).toContain('小说的第一章。');
});

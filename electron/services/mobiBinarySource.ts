import { open,type FileHandle } from 'node:fs/promises';
import { MAX_MOBI_BYTES } from '../shared/mobiLimits';

const MAX_MOBI_METADATA_BYTES = 1024 * 1024;
const MAX_MOBI_COVER_BYTES = 8 * 1024 * 1024;
const MOBI_NO_RECORD = 0xffffffff;

function coverMetadata(record: Buffer) {
  if (record.length < 132 || record.toString('ascii', 16, 20) !== 'MOBI') return;
  const resourceStart = record.readUInt32BE(108);
  const exth = 16 + record.readUInt32BE(20);
  if (exth < 132 || exth + 12 > record.length || record.toString('ascii', exth, exth + 4) !== 'EXTH') return;
  const end = exth + record.readUInt32BE(exth + 4);
  const count = record.readUInt32BE(exth + 8);
  if (end < exth + 12 || end > record.length || count > 1000) return;

  let cover = MOBI_NO_RECORD, thumbnail = MOBI_NO_RECORD, kf8Header = MOBI_NO_RECORD;
  let cursor = exth + 12;
  for (let index = 0; index < count; index++) {
    if (cursor + 8 > end) return;
    const type = record.readUInt32BE(cursor);
    const length = record.readUInt32BE(cursor + 4);
    if (length < 8 || cursor + length > end) return;
    if (length >= 12) {
      if (type === 121) kf8Header = record.readUInt32BE(cursor + 8);
      if (type === 201) cover = record.readUInt32BE(cursor + 8);
      if (type === 202) thumbnail = record.readUInt32BE(cursor + 8);
    }
    cursor += length;
  }
  return { resourceStart, version: record.readUInt32BE(36), cover, thumbnail, kf8Header };
}

/** Separate, read-only range source. MOBI never enters the PDF or EPUB parser. */
export class MobiBinarySource {
  private constructor(private file:FileHandle,readonly size:number){}
  static async open(path:string){
    const file=await open(path,'r');
    try{
      const info=await file.stat(),header=Buffer.alloc(78);
      if(!info.isFile()||info.size<78||info.size>0x7fffffff)throw Error('MOBI 文件为空或超过 2 GiB 上限。');
      await file.read(header,0,78,0);
      if(header.toString('ascii',60,68)!=='BOOKMOBI')throw Error('文件不是有效的 MOBI。');
      return new MobiBinarySource(file,info.size);
    }catch(error){await file.close();throw error;}
  }
  async signatures(){
    if(this.size<=MAX_MOBI_BYTES)return undefined;
    const header=await this.range(0,78),count=header.readUInt16BE(76);
    if(count<2||count>20000||78+count*8>this.size)throw Error('MOBI 记录表无效。');
    const table=await this.range(78,78+count*8),signatures=Buffer.alloc(count*4);let previous=-1;
    for(let n=0;n<count;n++){const at=table.readUInt32BE(n*8);if(at<78+count*8||at<=previous||at>this.size-4)throw Error('MOBI 记录范围无效。');const bytes=await this.range(at,at+4);bytes.copy(signatures,n*4);previous=at;}
    return signatures.toString('base64');
  }
  async *coverCandidates(): AsyncGenerator<Buffer> {
    const header = await this.range(0, 78);
    const count = header.readUInt16BE(76);
    const tableEnd = 78 + count * 8;
    if (count < 2 || count > 20000 || tableEnd >= this.size) return;
    const table = await this.range(78, tableEnd);
    const offsets = Array.from({ length: count }, (_, index) => table.readUInt32BE(index * 8));
    if (offsets.some((start, index) => start < tableEnd || start >= this.size || (index > 0 && start <= offsets[index - 1]))) return;

    const readRecord = async (index: number, limit: number) => {
      const start = offsets[index];
      const end = offsets[index + 1] ?? this.size;
      if (start === undefined || end - start > limit) return;
      return this.readExactly(start, end);
    };
    const firstRecord = await readRecord(0, MAX_MOBI_METADATA_BYTES);
    const primary = firstRecord && coverMetadata(firstRecord);
    if (!primary) return;

    const metadata = [{ ...primary, bases: [primary.resourceStart] }];
    if (primary.version < 8 && primary.kf8Header > 0 && primary.kf8Header < count) {
      const record = await readRecord(primary.kf8Header, MAX_MOBI_METADATA_BYTES);
      const kf8 = record && coverMetadata(record);
      if (kf8 && kf8.version >= 8) {
        // Hybrid files can share the first header's resources. KF8-local
        // record numbers, when present, are relative to the KF8 header.
        metadata.push({ ...kf8, bases: [primary.resourceStart, primary.kf8Header + kf8.resourceStart] });
      }
    }

    const tried = new Set<number>();
    for (const field of ['cover', 'thumbnail'] as const) {
      for (const entry of metadata) {
        if (entry[field] >= count) continue;
        for (const base of entry.bases) {
          const index = base + entry[field];
          if (base === 0 || index >= count || tried.has(index)) continue;
          tried.add(index);
          const image = await readRecord(index, MAX_MOBI_COVER_BYTES);
          if (image) yield image;
        }
      }
    }
  }

  async range(begin:number,end:number){
    if(!Number.isInteger(begin)||!Number.isInteger(end)||begin<0||end<=begin||end>this.size||end-begin>1024*1024)throw Error('MOBI 读取范围无效。');
    return this.readExactly(begin, end);
  }
  private async readExactly(begin: number, end: number) {
    const data=Buffer.alloc(end-begin);let offset=0;
    while(offset<data.length){const next=await this.file.read(data,offset,data.length-offset,begin+offset);if(!next.bytesRead)throw Error('MOBI 文件读取中断。');offset+=next.bytesRead;}
    return data;
  }
  close(){return this.file.close();}
}

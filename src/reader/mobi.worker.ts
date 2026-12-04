import '../android/webviewCompat';
import { initMobiFile, initKf8File, type Kf8Chapter } from '@lingo-reader/mobi-parser';
import { inspectMobi, MAX_MOBI_BYTES } from './mobiLimits';
import { documentRasterInfo } from './documentRaster';
import { MobiRangeBuffer } from './mobiRangeBuffer';
import { withKf8Flow } from './kf8FlowBuffer';
import { extractMobiImages, kf8SpineOrder, mobiRecord, MAX_KF8_MARKUP_BYTES, MOBI_CHAPTER_BYTES } from './mobiResources';

type Kf8Parser = {
  mobiFile: {recordsMagic: string[]};
  fdstTable: [number, number][];
  fullRawLength: number;
  rawHead: Uint8Array;
  rawTail: Uint8Array;
  lastLoadedHead: number;
  lastLoadedTail: number;
  loadRaw(begin: number, end: number): Uint8Array;
  loadText(chapter: Kf8Chapter): string;
};
type Chapter = {index: number; html: string} | {index: number; kf8: Kf8Chapter};
let chapters = new Map<number, Chapter>();
let kf8: Kf8Parser | undefined;
let format: ReturnType<typeof inspectMobi>;
let source: ArrayBuffer | MobiRangeBuffer;
let rangeSequence=0;
let ranged:MobiRangeBuffer|undefined;
const ranges=new Map<number,{resolve:(data:Uint8Array)=>void;reject:(error:Error)=>void}>();
function readRange(begin:number,end:number){
  const id=++rangeSequence;
  return new Promise<Uint8Array>((resolve,reject)=>{ranges.set(id,{resolve,reject});self.postMessage({method:'range',id,begin,end});});
}
async function readBook(size:number){
  if(!Number.isSafeInteger(size)||size<78||size>MAX_MOBI_BYTES)throw Error('MOBI 文件为空或超过本版 256 MiB 上限。');
  const bytes=new Uint8Array(size);
  for(let begin=0;begin<size;begin+=1024*1024){
    const end=Math.min(size,begin+1024*1024),id=++rangeSequence;
    const part=await new Promise<Uint8Array>((resolve,reject)=>{ranges.set(id,{resolve,reject});self.postMessage({method:'range',id,begin,end});});
    if(part.length!==end-begin)throw Error('MOBI 文件读取中断。');bytes.set(part,begin);
  }
  return bytes.buffer;
}
function withKf8Text<T>(parser: Kf8Parser, load: () => T): T {
  if (!ranged) return load();
  // The pinned parser advances its text cursor before reading the next
  // record. Restore it if a ranged read needs to fill its cache and retry.
  const {rawHead, rawTail, lastLoadedHead, lastLoadedTail} = parser;
  try { return load(); }
  catch (error) {
    Object.assign(parser, {rawHead, rawTail, lastLoadedHead, lastLoadedTail});
    throw error;
  }
}
async function chapter(index:number){
  const entry = chapters.get(index);
  if (!entry) throw Error('MOBI 章节不存在。');
  const parser = kf8;
  let html: string;
  if ('html' in entry) {
    html = entry.html;
  } else {
    const {skel, length} = entry.kf8;
    if (!parser || !Number.isSafeInteger(skel.offset) || !Number.isSafeInteger(length) || skel.offset < 0 ||
      length < 0 || length > MOBI_CHAPTER_BYTES || skel.offset + length > parser.fdstTable[0]?.[1]) {
      throw Error('MOBI KF8 章节范围无效。');
    }
    const load = () => withKf8Text(parser, () => parser.loadText(entry.kf8));
    const markup = await (ranged ? ranged.retry(load) : load());
    html = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(markup)?.[1] ?? markup;
  }
  if (html.length > MOBI_CHAPTER_BYTES) throw Error('MOBI 章节过大。');
  const extract = () => extractMobiImages(html, source, format, index => {
    const range = parser?.fdstTable[index];
    if (!parser || !range || index === 0) return;
    const [begin, end] = range;
    if (begin < parser.fdstTable[0][1] || end <= begin || end - begin > MAX_KF8_MARKUP_BYTES) return;
    return new TextDecoder().decode(withKf8Text(parser, () => parser.loadRaw(begin, end)));
  });
  return ranged ? ranged.retry(extract) : extract();
}
const chapterCache=new Map<number,Awaited<ReturnType<typeof chapter>>>();
async function cachedChapter(index:number){
  const saved=chapterCache.get(index);if(saved){chapterCache.delete(index);chapterCache.set(index,saved);return saved;}
  const result=await chapter(index);chapterCache.set(index,result);let bytes=[...chapterCache.values()].reduce((n,v)=>n+v.html.length*2+v.images.reduce((m,i)=>m+i.data.byteLength,0),0);
  for(const [key,value] of chapterCache){if(bytes<=8*1024*1024)break;chapterCache.delete(key);bytes-=value.html.length*2+value.images.reduce((n,i)=>n+i.data.byteLength,0);}return result;
}
async function preview(index:number){
  if(typeof OffscreenCanvas==='undefined'||typeof createImageBitmap==='undefined')return null;
  const content=await cachedChapter(index),image=content.images[0];if(!image)return null;const size=documentRasterInfo(new Uint8Array(image.data));if(size.height>size.width*3)return null;
  const bitmap=await createImageBitmap(new Blob([image.data],{type:image.type}),{resizeWidth:360});
  try{const scale=Math.min(1,480/bitmap.height),canvas=new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);return new Response(await canvas.convertToBlob({type:'image/jpeg',quality:.8})).arrayBuffer();}finally{bitmap.close();}
}
let queue=Promise.resolve();
self.onmessage=event=>{
  const {id,method,buffer,index,size}=event.data;
  // Range replies must bypass the command queue: its open task awaits them.
  if(method==='range'){
    const range=ranges.get(id);if(!range)return;ranges.delete(id);
    if(event.data.error)range.reject(Error(event.data.error));else range.resolve(new Uint8Array(buffer));return;
  }
  queue=queue.then(async()=>{try{
    if(method==='open'){
      ranged=size>MAX_MOBI_BYTES?await MobiRangeBuffer.open(size,readRange,event.data.signatures?new Uint8Array(event.data.signatures):undefined):undefined;
      source=ranged??await readBook(size);
      format=await (ranged?ranged.retry(()=>inspectMobi(source)):inspectMobi(source));
      const { singleFlow } = format;
      const parserContents = singleFlow
        ? await (ranged ? ranged.retry(() => withKf8Flow(source, singleFlow)) : withKf8Flow(source, singleFlow))
        : source;
      const file={name:format.kf8?'book.azw3':'book.mobi',arrayBuffer:async()=>parserContents} as File;
      let ordered: Chapter[];
      if (format.kf8) {
        const init = () => initKf8File(file);
        const book = await (ranged ? ranged.retry(init) : init());
        const parser = book as unknown as Kf8Parser;
        const {fdstTable, fullRawLength} = parser;
        if (!fdstTable.length || fullRawLength > format.textLength ||
          fdstTable.some(([begin, end]) => begin > end || end > fullRawLength)) {
          throw Error('MOBI KF8 文本范围无效。');
        }
        kf8 = parser;
        let spine = book.getSpine();
        const resc = parser.mobiFile.recordsMagic.indexOf('RESC');
        if (resc >= 0) {
          const read = () => mobiRecord(source, format.offsets, resc, MAX_KF8_MARKUP_BYTES);
          const record = await (ranged ? ranged.retry(read) : read());
          if (record) spine = kf8SpineOrder(spine, record);
        }
        // Keep original skeleton IDs for existing progress and bookmarks.
        ordered = spine.map(entry => ({index:Number(entry.id), kf8:entry}));
      } else {
        const init = () => initMobiFile(file);
        const book = await (ranged ? ranged.retry(init) : init());
        kf8 = undefined;
        const pages: string[] = [];
        for (const {text:html} of book.getSpine()) {
          const images = ranged ? [...html.matchAll(/<img\b[^>]*>/gi)] : [];
          const text = html.replace(/<[^>]*>/g,'').replace(/&[^;]+;|\s/g,'');
          if (images.length > 1 && text.length <= images.length * 40) {
            images.forEach((image,n) => pages.push(html.slice(n === 0 ? 0 : image.index, images[n+1]?.index)));
          } else pages.push(html);
        }
        ordered = pages.map((html,index) => ({index,html}));
      }
      if (!ordered.length || ordered.length > 5000) throw Error('MOBI 没有可阅读章节或章节过多。');
      chapters = new Map(ordered.map(entry => [entry.index, entry]));
      self.postMessage({id,data:ordered.map((entry,position) => {
        const raw = 'html' in entry ? entry.html : '';
        const text = raw.replace(/<[^>]*>/g,'').replace(/&[^;]+;|\s/g,'');
        return {index:entry.index, name:`第 ${position + 1} 章`, fixedLayout:/<img\b/i.test(raw) && (!text || /^(?:第\d+[页頁]|page\d+|\d+)$/i.test(text))};
      })});
    }else{
      if(!chapters.size)throw Error('MOBI 文档已关闭。');if(method==='preview'){const data=await preview(index);self.postMessage({id,data},{transfer:data?[data]:[]});}else{const saved=await cachedChapter(index),data={html:saved.html,images:saved.images.map(image=>({...image,data:image.data.slice(0)}))};self.postMessage({id,data},{transfer:data.images.map(image=>image.data)});}
    }
  }catch(error){self.postMessage({id,error:error instanceof Error?error.message:'MOBI 解析失败。'});}});
};

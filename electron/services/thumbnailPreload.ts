import { ipcRenderer, nativeImage } from 'electron';
import { readFile } from 'node:fs/promises';
import { DESKTOP_PREVIEW_MAX_EDGE, resolveDesktopCoverSize } from '../shared/coverSizing';

function computeSize(width: number, height: number, maxEdge: number, minEdge?: number): { width: number; height: number } {
  if (minEdge !== undefined) return resolveDesktopCoverSize(width, height, minEdge, maxEdge);
  const factor = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * factor)),
    height: Math.max(1, Math.round(height * factor)),
  };
}

function readJpegExifOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (offset + 2 > bytes.length) break;
    const size = view.getUint16(offset, false);
    if (size < 2 || offset + size > bytes.length) break;
    if (marker === 0xe1 && size >= 16) {
      const start = offset + 2;
      if (
        bytes[start] === 0x45 && bytes[start + 1] === 0x78 && bytes[start + 2] === 0x69
        && bytes[start + 3] === 0x66 && bytes[start + 4] === 0 && bytes[start + 5] === 0
      ) {
        const tiff = start + 6;
        const tiffEnd = offset + size;
        if (tiff + 8 > tiffEnd) return 1;
        const byteOrder = view.getUint16(tiff, false);
        const little = byteOrder === 0x4949;
        if (!little && byteOrder !== 0x4d4d) return 1;
        if (view.getUint16(tiff + 2, little) !== 42) return 1;
        const ifdOffset = view.getUint32(tiff + 4, little);
        const ifd = tiff + ifdOffset;
        if (ifdOffset < 8 || ifd + 2 > tiffEnd) return 1;
        const count = view.getUint16(ifd, little);
        if (count > (tiffEnd - ifd - 2) / 12) return 1;
        for (let i = 0; i < count; i += 1) {
          const entry = ifd + 2 + i * 12;
          if (view.getUint16(entry, little) === 0x0112) {
            const type = view.getUint16(entry + 2, little);
            const entries = view.getUint32(entry + 4, little);
            if (type === 3 && entries === 1) {
              const orientation = view.getUint16(entry + 8, little);
              return orientation >= 1 && orientation <= 8 ? orientation : 1;
            }
            return 1;
          }
        }
        return 1;
      }
    }
    offset += size;
  }
  return 1;
}

function sniffImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
  return '';
}

// This isolated preload loads no page scripts and exposes no renderer API.
ipcRenderer.on('omi:thumbnail-decode',async(_event,{id,file,data,maxEdge,minEdge,ultraLarge,sourceWidth,sourceHeight}:{id:number;file?:string;data?:Uint8Array;maxEdge?:number;minEdge?:number;ultraLarge?:boolean;sourceWidth?:number;sourceHeight?:number})=>{
  const limit=typeof maxEdge==='number'&&Number.isInteger(maxEdge)&&maxEdge>0?maxEdge:DESKTOP_PREVIEW_MAX_EDGE;
  const floor=typeof minEdge==='number'&&Number.isInteger(minEdge)&&minEdge>0&&minEdge<=limit?minEdge:undefined;
  try{
    if(ultraLarge){
      const bytes=data?new Uint8Array(data):new Uint8Array(await readFile(file!));
      if(bytes.length>256*1024*1024)throw Error('Image too large');
      const mime=sniffImageMime(bytes);
      const blob=mime?new Blob([bytes],{type:mime}):new Blob([bytes]);
      let sw=typeof sourceWidth==='number'&&Number.isInteger(sourceWidth)&&sourceWidth>0?sourceWidth:0;
      let sh=typeof sourceHeight==='number'&&Number.isInteger(sourceHeight)&&sourceHeight>0?sourceHeight:0;
      if(mime==='image/jpeg'&&sw>0&&sh>0&&readJpegExifOrientation(bytes)>=5){
        const tmp=sw;sw=sh;sh=tmp;
      }
      const resizeOptions:ImageBitmapOptions=sw>0&&sh>0
        ? (()=>{const hint=computeSize(sw,sh,limit,floor);return {resizeWidth:hint.width,resizeHeight:hint.height,resizeQuality:'medium' as const};})()
        : {resizeWidth:limit,resizeQuality:'medium' as const};
      const bitmap=await createImageBitmap(blob,resizeOptions);
      const canvas=document.createElement('canvas');
      try{
        const finalTarget=computeSize(bitmap.width,bitmap.height,limit,floor);
        canvas.width=finalTarget.width;canvas.height=finalTarget.height;
        canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);
        const outputMime=mime==='image/png'||mime==='image/webp'?'image/webp':'image/jpeg';
        ipcRenderer.send('omi:thumbnail-result',{id,url:canvas.toDataURL(outputMime,0.82),width:canvas.width,height:canvas.height});
      }finally{bitmap.close();canvas.width=canvas.height=1;}
      return;
    }
    const image=data?nativeImage.createFromBuffer(Buffer.from(data.buffer,data.byteOffset,data.byteLength)):nativeImage.createFromPath(file!);
    if(image.isEmpty()){
      // Chromium supports WebP/GIF and the other reader formats even when the
      // platform nativeImage decoder does not. Keep full pixels in this worker.
      const bytes=data?new Uint8Array(data):new Uint8Array(await readFile(file!));
      const bitmap=await createImageBitmap(new Blob([bytes]));
      try{
        const target=computeSize(bitmap.width,bitmap.height,limit,floor);
        const canvas=document.createElement('canvas');canvas.width=target.width;canvas.height=target.height;
        canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);
        ipcRenderer.send('omi:thumbnail-result',{id,url:canvas.toDataURL('image/webp',0.82),width:canvas.width,height:canvas.height});
      }finally{bitmap.close();}
      return;
    }
    const size=image.getSize(),target=computeSize(size.width,size.height,limit,floor);
    const {width,height}=target;
    const output=width!==size.width||height!==size.height?image.resize({width,height,quality:'good'}):image;
    const jpeg=output.toJPEG(82);
    ipcRenderer.send('omi:thumbnail-result',{id,url:jpeg.length?'data:image/jpeg;base64,'+jpeg.toString('base64'):output.toDataURL(),width,height});
  }catch{ipcRenderer.send('omi:thumbnail-result',{id,error:true});}
});

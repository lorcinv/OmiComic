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

// This isolated preload loads no page scripts and exposes no renderer API.
ipcRenderer.on('omi:thumbnail-decode',async(_event,{id,file,data,maxEdge,minEdge}:{id:number;file?:string;data?:Uint8Array;maxEdge?:number;minEdge?:number})=>{
  const limit=typeof maxEdge==='number'&&Number.isInteger(maxEdge)&&maxEdge>0?maxEdge:DESKTOP_PREVIEW_MAX_EDGE;
  const floor=typeof minEdge==='number'&&Number.isInteger(minEdge)&&minEdge>0&&minEdge<=limit?minEdge:undefined;
  try{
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

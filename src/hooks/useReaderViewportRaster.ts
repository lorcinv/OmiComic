import { useLayoutEffect,useRef,type RefObject } from 'react';
import { desktopViewportRaster, viewportContains, viewportRaster } from '../reader/viewportRaster';
import { afterDisplaySamplingMotion } from '../reader/displaySampling';
import { queueImageProcessing } from '../reader/processingClient';

/** Large originals remain decoded at source resolution. Zoom/pan redraw a
 * bounded viewport instead of waiting for Chromium to reraster a giant layer. */
export default function useReaderViewportRaster(host: RefObject<HTMLDivElement>,sourceKey: string,enabled: boolean,onBytes?: (bytes:number)=>void,denoise=0,sharpen=0,alignmentKey='') {
  const canvas=useRef<HTMLCanvasElement>(null),notify=useRef(onBytes);notify.current=onBytes;
  const align=useRef(()=>{}), refreshEffects=useRef(()=>{});
  const effects=useRef({denoise,sharpen});effects.current={denoise,sharpen};
  useLayoutEffect(()=>{
    const element=host.current,surface=canvas.current,stage=element?.closest<HTMLElement>('.reader-stage');
    if(!enabled||!element||!surface||!stage)return;
    let frame=0,bytes=0,disposed=false,regionKey='',timer=0,revision=0,wait=()=>{},stop=()=>{};const reportBytes=notify.current;
    let cached:ReturnType<typeof viewportRaster>=null,mapping='';
    const report=(value:number)=>{if(bytes!==value){bytes=value;reportBytes?.(value);}};
    // One CSS owner switches the surfaces atomically. Inline visibility on the
    // original used to outlive React's display/processed-raster state changes.
    const cancelProcessing=()=>{revision++;clearTimeout(timer);wait();stop();};
    const fallback=()=>{delete element.dataset.viewportReady;regionKey='';cached=null;mapping='';cancelProcessing();refreshEffects.current=()=>{};};
    const draw=()=>{
      frame=0;if(disposed)return;
      const image=element.querySelector<HTMLImageElement>('.reader-effects-original img');
      if(!image?.complete||!image.naturalWidth){fallback();return;}
      const box=image.getBoundingClientRect(),rect=element.getBoundingClientRect();
      const clip=stage.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
      const region=desktopViewportRaster(box,clip,image.naturalWidth,image.naturalHeight,dpr);
      if(!region||element.closest('[data-reader-page-index][aria-hidden="true"]')){fallback();surface.width=surface.height=0;report(0);return;}
      const layout=getComputedStyle(image);
      const scaleX=box.width/(Number.parseFloat(layout.width)||image.offsetWidth||box.width),scaleY=box.height/(Number.parseFloat(layout.height)||image.offsetHeight||box.height);
      const nextMapping=JSON.stringify([layout.width,layout.height,scaleX,scaleY,dpr,(box.left-rect.left)/scaleX,(box.top-rect.top)/scaleY]);
      const visible=viewportRaster(box,clip,image.naturalWidth,image.naturalHeight,dpr,0);
      if(cached&&visible&&mapping===nextMapping&&element.dataset.viewportReady&&viewportContains(cached,visible))return;
      const key=JSON.stringify([region.x,region.y,region.sourceWidth,region.sourceHeight,region.pixelsWide,region.pixelsHigh,scaleX,scaleY]);
      if(key===regionKey&&element.dataset.viewportReady)return;
      cancelProcessing();regionKey=key;surface.dataset.processing='original';
      try{
        if(surface.width!==region.pixelsWide)surface.width=region.pixelsWide;
        if(surface.height!==region.pixelsHigh)surface.height=region.pixelsHigh;
        const context=surface.getContext('2d');if(!context)throw Error('No viewport surface');
        const paintSource=(target:CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D)=>{
          target.clearRect(0,0,region.pixelsWide,region.pixelsHigh);
          target.imageSmoothingEnabled=true;target.imageSmoothingQuality='high';
          target.drawImage(image,region.x,region.y,region.sourceWidth,region.sourceHeight,0,0,region.pixelsWide,region.pixelsHigh);
        };
        paintSource(context);
        surface.style.left=`${(region.left-rect.left)/scaleX}px`;surface.style.top=`${(region.top-rect.top)/scaleY}px`;
        surface.style.width=`${region.width/scaleX}px`;surface.style.height=`${region.height/scaleY}px`;
        surface.dataset.sourceWidth=String(image.naturalWidth);surface.dataset.sourceHeight=String(image.naturalHeight);
        surface.dataset.drawnAt=String(performance.now());surface.dataset.zoom=stage.dataset.readerZoom||'1';
        element.dataset.viewportReady='true';report(surface.width*surface.height*4);
        cached=region;mapping=nextMapping;
        refreshEffects.current=()=>{
          cancelProcessing();
          const {denoise,sharpen}=effects.current, expected=revision;
          const current=()=>!disposed&&regionKey===key&&revision===expected;
          if(!denoise&&!sharpen){
            if(surface.dataset.processing!=='original')paintSource(context);
            surface.dataset.processing='original';
            return;
          }
          surface.dataset.processing='pending';
          // Keep the last complete viewport while adjusting it. Each request
          // starts again from the same source crop and physical pixel size.
          wait=afterDisplaySamplingMotion(()=>{
            timer=window.setTimeout(()=>{
              if(!current())return;
              stop=queueImageProcessing(async()=>{
                if(!current())throw Error('Cancelled');
                const input=new OffscreenCanvas(region.pixelsWide,region.pixelsHigh), raw=input.getContext('2d');
                if(!raw)throw Error('No viewport processing surface');
                paintSource(raw);
                const bitmap=input.transferToImageBitmap(); input.width=input.height=1;
                return bitmap;
              },denoise,sharpen,result=>{
                if(!current())return;
                if(!result.blob){surface.dataset.processing='error';return;}
                void createImageBitmap(result.blob).then(bitmap=>{
                  try{if(current()){context.clearRect(0,0,surface.width,surface.height);context.drawImage(bitmap,0,0);surface.dataset.processing='ready';}}
                  finally{bitmap.close();}
                }).catch(()=>{if(current())surface.dataset.processing='error';});
              });
            },120);
          });
        };
        refreshEffects.current();
      }catch{fallback();surface.width=surface.height=0;report(0);}
    };
    const schedule=()=>{if(disposed)return;if(!frame)frame=requestAnimationFrame(draw);};
    // Geometry and its bounded source viewport must reach the same paint. A
    // second rAF after a React/gesture frame exposed the old crop for one frame
    // when shrinking, or revealed an unpainted edge while dragging.
    const redraw=()=>{cancelAnimationFrame(frame);draw();};align.current=redraw;
    const spread=element.closest('.reader-page-spread');
    const changes=new MutationObserver(redraw);if(spread)changes.observe(spread,{attributes:true,attributeFilter:['style']});
    const page=element.closest('[data-reader-page-index]');if(page)changes.observe(page,{attributes:true,attributeFilter:['style','aria-hidden']});
    const resize=new ResizeObserver(redraw);resize.observe(element);resize.observe(stage);
    const visible=new IntersectionObserver(schedule,{root:stage});visible.observe(element);
    element.addEventListener('load',schedule,true);spread?.addEventListener('omi-reader-aligned',redraw);window.addEventListener('resize',schedule);redraw();
    return()=>{disposed=true;align.current=()=>{};cancelAnimationFrame(frame);changes.disconnect();resize.disconnect();visible.disconnect();element.removeEventListener('load',schedule,true);spread?.removeEventListener('omi-reader-aligned',redraw);window.removeEventListener('resize',schedule);fallback();surface.width=surface.height=0;report(0);};
  },[host,sourceKey,enabled]);
  useLayoutEffect(()=>refreshEffects.current(),[denoise,sharpen]);
  useLayoutEffect(()=>align.current(),[alignmentKey]);
  return canvas;
}

import { expect, it, vi } from 'vitest';

it('a cancellation during decode closes the bitmap before GPU upload or software resize', async()=>{
  const close=vi.fn(), upload=vi.fn(),resize=vi.fn(),postMessage=vi.fn();
  const scope={postMessage,onmessage:undefined as any};
  const gl={isContextLost:()=>false,texImage2D:upload,getParameter:resize};
  class Surface {getContext(type:string){if(type==='webgl2')return gl;resize();return null;}}
  const blob=vi.fn(async()=>({size:5}));
  let finish!:(bitmap:any)=>void;
  const decode=vi.fn(()=>new Promise(resolve=>{finish=resolve;}));
  vi.stubGlobal('self',scope);
  vi.stubGlobal('OffscreenCanvas',Surface);
  vi.stubGlobal('createImageBitmap',decode);
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,blob})));
  try{
    await import('../src/reader/displaySampling.worker');
    const work=scope.onmessage({data:{id:7,url:'omicomic-image://page/test',desktop:true,width:500,height:700}});
    await vi.waitFor(()=>expect(decode).toHaveBeenCalledOnce());
    await scope.onmessage({data:{cancel:7}});
    finish({width:3840,height:5495,close});
    await work;
    expect(close).toHaveBeenCalledOnce();
    expect(upload).not.toHaveBeenCalled();
    expect(resize).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({id:7,cancelled:true}));
    const next=scope.onmessage({data:{id:8,url:'omicomic-image://page/next',desktop:true,width:500,height:700}});
    await scope.onmessage({data:{cancel:8}});
    await next;
    expect(blob).toHaveBeenCalledOnce();
    expect(decode).toHaveBeenCalledOnce();
  } finally {vi.unstubAllGlobals();}
});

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

it('prescales >=3x desktop downscales to 2x width and rejects EXIF aspect mismatches', async () => {
  vi.resetModules();
  const postMessage = vi.fn();
  const close = vi.fn();
  const scope = { postMessage, onmessage: undefined as any };
  const gl = {
    isContextLost: () => false,
    getParameter: () => 8192,
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    createProgram: () => ({}),
    attachShader() {},
    linkProgram() {},
    deleteShader() {},
    getProgramParameter: () => true,
    getUniformLocation: () => ({}),
    createFramebuffer: () => ({}),
    createTexture: () => ({}),
    bindTexture() {},
    texParameteri() {},
    texImage2D() {},
    activeTexture() {},
    useProgram() {},
    uniform1i() {},
    uniform2f() {},
    bindFramebuffer() {},
    framebufferTexture2D() {},
    checkFramebufferStatus: () => 36053,
    FRAMEBUFFER_COMPLETE: 36053,
    viewport() {},
    drawArrays() {},
    deleteTexture() {},
  };
  const transferred = { close };
  class Surface {
    width = 1;
    height = 1;
    getContext(type: string) { return type === 'webgl2' ? gl : null; }
    transferToImageBitmap() { return transferred; }
  }
  const decode = vi.fn()
    .mockResolvedValueOnce({ width: 1000, height: 1500, close })
    .mockResolvedValueOnce({ width: 1500, height: 1000, close });
  vi.stubGlobal('self', scope);
  vi.stubGlobal('OffscreenCanvas', Surface);
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => ({ size: 10 }) })));
  try {
    await import('../src/reader/displaySampling.worker');
    await scope.onmessage({
      data: { id: 10, url: 'omicomic-image://page/big', desktop: true, width: 500, height: 750, originalWidth: 3000, originalHeight: 4500 },
    });
    expect(decode).toHaveBeenNthCalledWith(1, { size: 10 }, { resizeWidth: 1000, resizeQuality: 'high', premultiplyAlpha: 'premultiply' });
    expect(postMessage).toHaveBeenNthCalledWith(1, { id: 10, bitmap: transferred, recreate: false }, { transfer: [transferred] });

    await scope.onmessage({
      data: { id: 11, url: 'omicomic-image://page/exif-rotated', desktop: true, width: 500, height: 750, originalWidth: 3000, originalHeight: 4500 },
    });
    expect(decode).toHaveBeenNthCalledWith(2, { size: 10 }, { resizeWidth: 1000, resizeQuality: 'high', premultiplyAlpha: 'premultiply' });
    expect(postMessage).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 11, error: true, useImage: true }));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('prescales >=3x image-backed desktop jobs using hintWidth/hintHeight and falls back on EXIF rotation', async () => {
  vi.resetModules();
  const postMessage = vi.fn();
  const closePrescaled = vi.fn();
  const closeRotated = vi.fn();
  const closeFull = vi.fn();
  const closeTransferred = vi.fn();
  const scope = { postMessage, onmessage: undefined as any };
  const gl = {
    isContextLost: () => false,
    getParameter: () => 8192,
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    createProgram: () => ({}),
    attachShader() {},
    linkProgram() {},
    deleteShader() {},
    getProgramParameter: () => true,
    getUniformLocation: () => ({}),
    createFramebuffer: () => ({}),
    createTexture: () => ({}),
    bindTexture() {},
    texParameteri() {},
    texImage2D() {},
    activeTexture() {},
    useProgram() {},
    uniform1i() {},
    uniform2f() {},
    bindFramebuffer() {},
    framebufferTexture2D() {},
    checkFramebufferStatus: () => 36053,
    FRAMEBUFFER_COMPLETE: 36053,
    viewport() {},
    drawArrays() {},
    deleteTexture() {},
  };
  const transferred = { close: closeTransferred };
  class Surface {
    width = 1;
    height = 1;
    getContext(type: string) { return type === 'webgl2' ? gl : null; }
    transferToImageBitmap() { return transferred; }
  }
  const decode = vi.fn()
    .mockResolvedValueOnce({ width: 1000, height: 1500, close: closePrescaled })
    .mockResolvedValueOnce({ width: 1000, height: 667, close: closeRotated })
    .mockResolvedValueOnce({ width: 4500, height: 3000, close: closeFull });
  vi.stubGlobal('self', scope);
  vi.stubGlobal('OffscreenCanvas', Surface);
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => ({ size: 10 }) })));
  try {
    await import('../src/reader/displaySampling.worker');
    await scope.onmessage({
      data: { id: 20, url: 'omicomic-image://page/hinted', desktop: true, width: 500, height: 750, hintWidth: 3000, hintHeight: 4500 },
    });
    expect(decode).toHaveBeenNthCalledWith(1, { size: 10 }, { resizeWidth: 1000, resizeQuality: 'high', premultiplyAlpha: 'premultiply' });
    expect(closePrescaled).toHaveBeenCalledOnce();
    expect(postMessage).toHaveBeenNthCalledWith(1, { id: 20, bitmap: transferred, recreate: false }, { transfer: [transferred] });

    await scope.onmessage({
      data: { id: 21, url: 'omicomic-image://page/hinted-exif', desktop: true, width: 500, height: 750, hintWidth: 3000, hintHeight: 4500 },
    });
    expect(decode).toHaveBeenNthCalledWith(2, { size: 10 }, { resizeWidth: 1000, resizeQuality: 'high', premultiplyAlpha: 'premultiply' });
    expect(decode).toHaveBeenNthCalledWith(3, { size: 10 }, { premultiplyAlpha: 'premultiply' });
    expect(closeRotated).toHaveBeenCalledOnce();
    expect(closeFull).toHaveBeenCalledOnce();
    expect(postMessage).toHaveBeenNthCalledWith(2, { id: 21, bitmap: transferred, recreate: false }, { transfer: [transferred] });
  } finally {
    vi.unstubAllGlobals();
  }
});

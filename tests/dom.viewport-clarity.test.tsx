import { useRef } from 'react';
import { act, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import useReaderViewportRaster from '../src/hooks/useReaderViewportRaster';
import ReaderImageEffects from '../src/components/ReaderImageEffects';
import { DEFAULT_ADJUSTMENTS } from '../electron/shared/readerPreferences';
import { holdDisplaySampling } from '../src/reader/displaySampling';

const jobs = vi.hoisted(() => [] as Array<(result: { blob: Blob }) => void>);
const jobCancellations = vi.hoisted(() => [] as Array<ReturnType<typeof vi.fn>>);
const rasterCommits = vi.hoisted(() => ({ deferred: false }));
vi.mock('../src/reader/processingClient', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/reader/processingClient')>();
  return { ...actual, queueImageProcessing: (_prepare: unknown, _denoise: number, _sharpen: number, finish: (result: { blob: Blob }) => void) => { jobs.push(finish); const cancel = vi.fn(); jobCancellations.push(cancel); return cancel; } };
});
vi.mock('../src/reader/displaySampling', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/reader/displaySampling')>();
  return { ...actual, queueDisplayRasterCommit: (run: () => void, urgent = true) => {
    if (rasterCommits.deferred) return actual.queueDisplayRasterCommit(run, urgent);
    run();
    return Object.assign(() => false, { prioritize() {} });
  } };
});
function Viewport({ sharpen = 60, denoise = 20, verify = false, zoom }: { sharpen?: number; denoise?: number; verify?:boolean; zoom?:number }) {
  const host = useRef<HTMLDivElement>(null);
  const viewport = useReaderViewportRaster(host, 'viewport-page', true, undefined, denoise, sharpen, '', verify);
  return <div className="reader-stage" data-reader-zoom={zoom}><div className="reader-page-spread" style={zoom ? { scale: zoom } : undefined}><figure data-reader-page-index="0"><div ref={host} data-ready={viewport.ready}><div className="reader-effects-original"><img src="data:image/png;base64,AA=="/></div><canvas ref={viewport.canvas} width={0} height={0}/></div></figure></div></div>;
}
it('publishes only processed viewport pixels and retains the completed crop during adjustment', async () => {
  const originalBitmap = globalThis.createImageBitmap;
  vi.useFakeTimers();
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(8000);
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(10000);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 400, bottom: 600, x: 0, y: 0, width: 400, height: 600, toJSON() {} });
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: draw, clearRect() {} } as any);
  const bitmap = { close: vi.fn() };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  const start = jobs.length, view = render(<Viewport/>);
  try {
    await act(async () => { await Promise.resolve(); });
    const canvas = view.container.querySelector('canvas')!;
    expect(jobs).toHaveLength(start + 1);
    expect(canvas.width).toBe(0); expect(draw).not.toHaveBeenCalled();
    await act(async () => { jobs[start]({ blob: new Blob(['filtered']) }); await Promise.resolve(); });
    expect(draw).toHaveBeenCalledOnce(); expect(draw).toHaveBeenLastCalledWith(bitmap, 0, 0);
    expect(canvas.parentElement?.dataset.ready).toBe('true');
    const width = canvas.width;
    view.rerender(<Viewport sharpen={85}/>);
    await act(async () => { vi.advanceTimersByTime(32); });
    expect(canvas.width).toBe(width); expect(draw).toHaveBeenCalledOnce();
    expect(canvas.parentElement?.dataset.viewportReady).toBe('true');
    await act(async () => { jobs.at(-1)!({ blob: new Blob(['new-filter']) }); await Promise.resolve(); });
    expect(draw).toHaveBeenCalledTimes(2);
  } finally { view.unmount(); vi.useRealTimers(); vi.stubGlobal('createImageBitmap', originalBitmap); }
});

it('performs no layout reads for panorama translations while the viewport page is offscreen', async () => {
  const observer = globalThis.IntersectionObserver;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ target, isIntersecting: false } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  });
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  const view = render(<Viewport/>);
  try {
    bounds.mockClear();
    const spread = view.container.querySelector<HTMLElement>('.reader-page-spread')!;
    await act(async () => {
      for (let frame = 0; frame < 20; frame++) spread.style.setProperty('--reader-panorama-translate', String(frame) + 'px');
      await Promise.resolve();
    });
    expect(bounds).not.toHaveBeenCalled();
  } finally { view.unmount(); vi.stubGlobal('IntersectionObserver', observer); }
});

it('rejects a late filtered panorama crop after the visible source area changes',async()=>{
  vi.useFakeTimers();
  let left=0;
  vi.spyOn(HTMLImageElement.prototype,'complete','get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype,'naturalWidth','get').mockReturnValue(8000);
  vi.spyOn(HTMLImageElement.prototype,'naturalHeight','get').mockReturnValue(10000);
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    return this.classList.contains('reader-stage')?new DOMRect(0,0,400,600):new DOMRect(left,0,1800,2400);
  });
  const draw=vi.fn(),close=vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage:draw,clearRect(){}} as any);
  vi.stubGlobal('createImageBitmap',vi.fn(async()=>({close})));
  const start=jobs.length,view=render(<Viewport verify/>);
  try{
    left=-800;
    await act(async()=>{jobs[start]({blob:new Blob(['old'])});await Promise.resolve();});
    expect(draw).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    await act(async()=>{vi.advanceTimersByTime(32);});
    await act(async()=>{jobs.at(-1)!({blob:new Blob(['new'])});await Promise.resolve();});
    expect(draw).toHaveBeenCalledOnce();
    expect(view.container.querySelector('canvas')?.parentElement?.dataset.ready).toBe('true');
  }finally{view.unmount();vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();}
});

it('shows decoded un-downscaled panorama originals immediately while holding downscaled pages until sampled',async()=>{
  const ro=globalThis.ResizeObserver,io=globalThis.IntersectionObserver;
  vi.stubGlobal('ResizeObserver',class{constructor(private cb:ResizeObserverCallback){}observe(t:Element){this.cb([{target:t,contentRect:new DOMRectReadOnly(0,0,400,600)} as ResizeObserverEntry],this as unknown as ResizeObserver);}disconnect(){}});
  vi.stubGlobal('IntersectionObserver',class{observe(){}disconnect(){}});
  vi.stubGlobal('Worker',class{postMessage(){}terminate(){}});
  vi.stubGlobal('createImageBitmap',vi.fn());
  const boxSpy=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,400,600));
  const settings={...DEFAULT_ADJUSTMENTS,enabled:false};
  const view=render(<ReaderImageEffects
    panoramaPixels={{url:'omicomic-image://page/1',decoded:true}}
    directUrl="omicomic-image://page/1"
    placeholder={<div className="ph"/>}
    settings={settings}
    gammaId="g"
    sourceKey="s1"
    sourceWidth={320}
    sourceHeight={480}
  ><img src="omicomic-image://page/1"/></ReaderImageEffects>);
  try{
    expect(view.container.querySelector('.reader-effects')?.classList.contains('is-display-pending')).toBe(false);
    view.rerender(<ReaderImageEffects
      panoramaPixels={{url:'omicomic-image://page/2',decoded:true}}
      directUrl="omicomic-image://page/2"
      placeholder={<div className="ph"/>}
      settings={settings}
      gammaId="g"
      sourceKey="s2"
      sourceWidth={2160}
      sourceHeight={3840}
    ><img src="omicomic-image://page/2"/></ReaderImageEffects>);
    expect(view.container.querySelector('.reader-effects')?.classList.contains('is-display-pending')).toBe(true);
  }finally{
    boxSpy.mockRestore();
    view.unmount();
    vi.stubGlobal('ResizeObserver',ro);
    vi.stubGlobal('IntersectionObserver',io);
    vi.unstubAllGlobals();
  }
});

function mockViewportSurface() {
  vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
  vi.stubGlobal('IntersectionObserver',class{
    constructor(private callback:IntersectionObserverCallback){}
    observe(target:Element){this.callback([{target,isIntersecting:true} as IntersectionObserverEntry],this as unknown as IntersectionObserver);}
    disconnect(){}
  });
  vi.spyOn(HTMLImageElement.prototype,'complete','get').mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype,'naturalWidth','get').mockReturnValue(8000);
  vi.spyOn(HTMLImageElement.prototype,'naturalHeight','get').mockReturnValue(10000);
  const bounds=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    if(this.classList.contains('reader-stage'))return new DOMRect(0,0,400,600);
    const translate=this.closest<HTMLElement>('.reader-page-spread')?.style.translate.split(/\s+/)??[];
    return new DOMRect(-500+(parseFloat(translate[0])||0),-400+(parseFloat(translate[1])||0),1800,2400);
  });
  const qualities:ImageSmoothingQuality[]=[];
  const context={imageSmoothingEnabled:true,imageSmoothingQuality:'high' as ImageSmoothingQuality,drawImage:vi.fn(),clearRect:vi.fn()};
  context.drawImage.mockImplementation(()=>{qualities.push(context.imageSmoothingQuality);});
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as any);
  return {bounds,draw:context.drawImage,qualities};
}

it('redraws an unfiltered zoomed viewport in the same frame on every drag beyond its 320px crop margin', async () => {
  vi.useFakeTimers();
  rasterCommits.deferred = true;
  const { bounds, draw, qualities } = mockViewportSurface();
  bounds.mockImplementation(function(this: HTMLElement) {
    if (this.classList.contains('reader-stage')) return new DOMRect(0, 0, 1600, 1600);
    const tx = Number.parseFloat(this.closest<HTMLElement>('.reader-page-spread')?.style.translate || '') || 0;
    return new DOMRect(-800 + tx, -700, 8000, 10000);
  });
  const release = holdDisplaySampling(), view = render(<Viewport denoise={0} sharpen={0} zoom={2}/>);
  try {
    await act(async () => { await Promise.resolve(); vi.advanceTimersToNextFrame(); });
    const spread = view.container.querySelector<HTMLElement>('.reader-page-spread')!;
    const host = view.container.querySelector('canvas')!.parentElement!;
    for (let offset = 400; offset <= 2400; offset += 400) {
      const drawn = draw.mock.calls.length;
      const previousX = draw.mock.calls.at(-1)![1];
      await act(async () => {
        spread.style.translate = `${-offset}px 0px`;
        await Promise.resolve();
        vi.advanceTimersToNextFrame();
      });
      expect(draw).toHaveBeenCalledTimes(drawn + 1);
      expect(draw.mock.calls.at(-1)![1]).toBeGreaterThan(previousX);
      expect(qualities.at(-1)).toBe('low');
      expect(host.dataset.viewportReady).toBe('true');
      expect(host.dataset.ready).toBe('true');
    }
  } finally {
    view.unmount(); release(); vi.advanceTimersByTime(65000);
    rasterCommits.deferred = false; vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  }
});

it.each([{ denoise: 20, sharpen: 0 }, { denoise: 0, sharpen: 60 }])('retains an in-flight filtered crop across small drags inside its coverage (%j)', async settings => {
  vi.useFakeTimers();
  const { draw } = mockViewportSurface();
  const bitmap = { close: vi.fn() };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  const start = jobs.length, view = render(<Viewport {...settings} zoom={2} verify/>);
  try {
    const spread = view.container.querySelector<HTMLElement>('.reader-page-spread')!;
    expect(jobs).toHaveLength(start + 1);
    for (let offset = 8; offset <= 48; offset += 8) {
      await act(async () => {
        spread.style.translate = `${-offset}px 0px`;
        await Promise.resolve();
        vi.advanceTimersToNextFrame();
      });
      expect(jobs).toHaveLength(start + 1);
      expect(jobCancellations[start]).not.toHaveBeenCalled();
    }
    await act(async () => { jobs[start]({ blob: new Blob(['filtered']) }); await Promise.resolve(); });
    expect(draw).toHaveBeenCalledOnce();
    expect(draw).toHaveBeenLastCalledWith(bitmap, 0, 0);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(view.container.querySelector('canvas')!.parentElement!.dataset.ready).toBe('true');
  } finally { view.unmount(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); }
});

it('closes a filtered bitmap when its queued display commit is cancelled on unmount', async () => {
  vi.useFakeTimers();
  rasterCommits.deferred = true;
  const { draw } = mockViewportSurface();
  const bitmap = { close: vi.fn() };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  const start = jobs.length, view = render(<Viewport zoom={2}/>);
  try {
    await act(async () => { jobs[start]({ blob: new Blob(['filtered']) }); await Promise.resolve(); });
    expect(draw).not.toHaveBeenCalled(); expect(bitmap.close).not.toHaveBeenCalled();
    view.unmount();
    expect(bitmap.close).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersToNextFrame());
    expect(draw).not.toHaveBeenCalled(); expect(bitmap.close).toHaveBeenCalledOnce();
  } finally {
    view.unmount(); vi.advanceTimersByTime(65000); rasterCommits.deferred = false;
    vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  }
});

it.each([false,true])('pans a zoomed ordinary spread within its cached crop without layout reads (double page: %s)',async doublePage=>{
  vi.useFakeTimers();
  const {bounds,draw}=mockViewportSurface();
  const view=render(<Viewport denoise={0} sharpen={0}/>);
  try{
    const stage=view.container.querySelector<HTMLElement>('.reader-stage')!;
    const spread=view.container.querySelector<HTMLElement>('.reader-page-spread')!;
    stage.dataset.readerZoom='2';spread.style.scale='2';spread.style.rotate='0deg';
    if(doublePage)spread.classList.add('is-double-page');
    // A stale panorama variable must have no effect on an ordinary spread.
    spread.style.setProperty('--reader-panorama-translate','5000px');
    await act(async()=>{await Promise.resolve();vi.advanceTimersByTime(32);});
    expect(bounds).toHaveBeenCalled();expect(draw).toHaveBeenCalled();
    expect(spread.classList.contains('is-panorama-strip')).toBe(false);
    const drawn=draw.mock.calls.length;bounds.mockClear();
    for(let offset=10;offset<=60;offset+=10){
      await act(async()=>{
        spread.style.translate=`${-offset}px ${-offset/2}px`;
        await Promise.resolve();vi.advanceTimersByTime(16);
      });
    }
    expect(bounds).not.toHaveBeenCalled();expect(draw).toHaveBeenCalledTimes(drawn);
    expect(view.container.querySelector('canvas')?.parentElement?.dataset.ready).toBe('true');
  }finally{view.unmount();vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();}
});

it.each([false,true])('upgrades an unfiltered motion draft to high quality at rest (cached crop: %s)',async cached=>{
  vi.useFakeTimers();
  const {qualities}=mockViewportSurface();
  let release=()=>{};
  if(!cached)release=holdDisplaySampling();
  const view=render(<Viewport denoise={0} sharpen={0}/>);
  try{
    await act(async()=>{await Promise.resolve();vi.advanceTimersByTime(32);});
    if(cached){
      expect(qualities.at(-1)).toBe('high');release=holdDisplaySampling();
      const spread=view.container.querySelector<HTMLElement>('.reader-page-spread')!;
      await act(async()=>{
        spread.style.translate='-240px 0px';
        await Promise.resolve();vi.advanceTimersByTime(32);
      });
    }
    expect(qualities.at(-1)).toBe('low');
    const host=view.container.querySelector('canvas')!.parentElement!;
    expect(host.dataset.viewportReady).toBe('true');expect(host.dataset.ready).toBe('true');
    const drawn=qualities.length;
    act(()=>{release();vi.advanceTimersByTime(159);});expect(qualities).toHaveLength(drawn);
    act(()=>vi.advanceTimersByTime(1));
    expect(qualities).toHaveLength(drawn+1);expect(qualities.at(-1)).toBe('high');
    expect(host.dataset.viewportReady).toBe('true');expect(host.dataset.ready).toBe('true');
  }finally{
    view.unmount();release();vi.advanceTimersByTime(65000);vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();
  }
});

import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReaderPage from '../src/pages/ReaderPage';
import ReaderImageEffects from '../src/components/ReaderImageEffects';
import { DEFAULT_ADJUSTMENTS } from '../electron/shared/readerPreferences';
import { queueDisplaySampling } from '../src/reader/displaySampling';
import { installMock } from './mock';

type Request = { id: number; url: string; width: number; height: number; originalWidth: number };
const requests: Array<Request & { reply: (ok?: boolean, useImage?: boolean) => void }> = [], cancelled: number[] = [];
const idle = new Set<() => void>();
const idleDeadlines = new Map<() => void, number | undefined>();
class SamplingWorker {
  onmessage?: (event: {data:unknown}) => void;
  terminate() {}
  postMessage(job: Request | {cancel:number}) {
    if ('cancel' in job) {
      cancelled.push(job.cancel);
      this.onmessage?.({data:{id:job.cancel,cancelled:true}});
      return;
    }
    requests.push({...job,reply:(ok=true,useImage=false)=>this.onmessage?.({data:{id:job.id,useImage,bitmap:ok?{close:vi.fn()}:undefined}})});
  }
}
const url = 'omicomic-image://page/';
const frame = () => act(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve())));
beforeEach(()=>{
  installMock({count:49});
  vi.stubGlobal('Worker',SamplingWorker);
  vi.stubGlobal('createImageBitmap',vi.fn());
  vi.stubGlobal('requestIdleCallback',(run:()=>void, options?:IdleRequestOptions)=>{ idle.add(run);idleDeadlines.set(run,options?.timeout);return run; });
  vi.stubGlobal('cancelIdleCallback',(run:()=>void)=>idle.delete(run));
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,500,700));
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(700);
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage:vi.fn(),clearRect:vi.fn()} as any);
});
afterEach(()=>{
  cleanup(); requests.length=cancelled.length=0;idle.clear();idleDeadlines.clear();
  document.getElementById('wave4b-style')?.remove();
  for (const name of ['Worker','requestIdleCallback','cancelIdleCallback','createImageBitmap']) Reflect.deleteProperty(globalThis,name);
});
async function open(index=2) {
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  const settings=await window.omicomic.updateSettings({readerDefaultFitMode:'fit-window',readerMemoryCacheSizeMb:1024,readerPreloadPages:3});
  if(!book.ok||!settings.ok)throw Error('fixture');
  book.data.pages.forEach(p=>{p.name=p.sourcePath='page'+p.index+'.jpg';});
  const read=vi.fn(async (input:any)=>({ok:true as const,data:{url:url+input.sourcePath,width:3840,height:5495,animated:false,staticJpeg:true,encodedBytes:8000000}}));
  window.omicomic.getPageImage=read;
  const ready=vi.fn();
  const style=document.createElement('style');style.textContent='.reader-stage { padding: 0px; }';document.head.appendChild(style);
  render(<ReaderPage resource={{...book.data,readerInit:{settings:settings.data,progress:null}}} initialPageIndex={index} isActive onReady={ready}
    onBack={vi.fn()} onSwitchResource={vi.fn()} onBookmarksChanged={vi.fn()} onProgressSaved={vi.fn()}/>);
  await waitFor(()=>expect(requests.length).toBe(1));
  style.id='wave4b-style';
  return {ready,read};
}
it('hands off the fitted JPEG only after copying pixels, then samples ahead at idle and cancels on reverse',async()=>{
  const {ready}=await open();
  expect(requests[0]).toMatchObject({url:url+'page2.jpg',originalWidth:3840,width:500,height:700});
  expect(document.querySelector('.reader-effects-original img')).toBeNull();
  expect(document.querySelector('.reader-effects-original span')?.getAttribute('style')).toContain('height: 700px');
  expect(ready).not.toHaveBeenCalled();
  act(()=>requests[0].reply());
  expect(ready).not.toHaveBeenCalled();
  await frame();
  expect(document.querySelector('.has-display-raster canvas')).toBeTruthy();
  expect(ready).not.toHaveBeenCalled();
  await waitFor(()=>expect(ready).toHaveBeenCalled());
  await waitFor(()=>expect(idle.size).toBeGreaterThan(0));
  expect(requests).toHaveLength(1);
  // A busy compositor must still give the next spread a bounded start time.
  expect([...idle].some(run=>(idleDeadlines.get(run)??Infinity)<=100)).toBe(true);
  act(()=>idle.forEach(run=>run()));
  await waitFor(()=>expect(requests[1]?.url).toBe(url+'page3.jpg'));
  const input=document.querySelector('.reader-page-jump input')!;
  fireEvent.focus(input);fireEvent.change(input,{target:{value:'2'}});fireEvent.keyDown(input,{key:'Enter'});
  await waitFor(()=>expect(cancelled).toContain(requests[1].id));
  await waitFor(()=>expect(requests[2]?.url).toBe(url+'page1.jpg'));
  expect(document.querySelector('figure:not([aria-hidden])')?.getAttribute('data-reader-page-index')).toBe('2');
  act(()=>requests[2].reply());
  await waitFor(()=>expect(document.querySelector('figure:not([aria-hidden])')?.getAttribute('data-reader-page-index')).toBe('1'));
  await waitFor(()=>expect(idle.size).toBeGreaterThan(0));
  act(()=>idle.forEach(run=>run()));
  await waitFor(()=>expect(requests[3]?.url).toBe(url+'page0.jpg'));
  expect(document.querySelector('.reader-effects-original img')).toBeNull();
});
it('coalesces rapid progress moves and admits only the release to foreground IPC',async()=>{
  const {read,ready}=await open(0);
  act(()=>requests[0].reply());
  await waitFor(()=>expect(ready).toHaveBeenCalled());
  const rail=document.querySelector<HTMLElement>('.reader-progress-rail')!;
  Object.assign(rail,{setPointerCapture:vi.fn(),hasPointerCapture:()=>false});
  const send=(name:string,index:number)=>fireEvent(rail,Object.assign(new MouseEvent(name,{bubbles:true,clientX:index*500/48}),{pointerId:7,pointerType:'mouse'}));
  read.mockClear();
  send('pointerdown',0);
  for(const n of [7,15,23,31,39,43]) {send('pointermove',n);await frame();}
  const foreground=()=>read.mock.calls.filter(([x])=>!x.prefetch&&!x.preview).map(([x])=>x.sourcePath);
  expect(foreground()).toEqual([]);
  send('pointerup',43);
  await waitFor(()=>expect(foreground()).toEqual(['page43.jpg']));
  await waitFor(()=>expect(requests.at(-1)?.url).toBe(url+'page43.jpg'));
});
function page(options:{zoom?:boolean;animated?:boolean;external?:boolean;sharpen?:number;denoise?:number}={}) {
  return <div className="reader-stage"><ReaderImageEffects directUrl={url+'jpeg'} sourceKey="jpeg" sourceWidth={3840} sourceHeight={5495}
    placeholder={<span/>} sampleable={!options.animated} nativeZoom={options.zoom} requireOriginal={options.external}
    gammaId="g" settings={{...DEFAULT_ADJUSTMENTS,enabled:true,sharpen:options.sharpen||0,denoise:options.denoise||0}}>
    <img src={url+'jpeg'} alt="original"/>
  </ReaderImageEffects></div>;
}
it.each([{zoom:true},{animated:true},{external:true}])('mounts the original on demand for %o',async options=>{
  const view=render(page());
  await waitFor(()=>expect(requests).toHaveLength(1));
  expect(view.queryByAltText('original')).toBeNull();
  act(()=>requests[0].reply());await frame();
  view.rerender(page(options));
  expect(view.getByAltText('original').getAttribute('src')).toBe(url+'jpeg');
});
it.each([{sharpen:1},{denoise:1}])('keeps the original unmounted when %o uses off-thread processing',async options=>{
  const view=render(page());
  await waitFor(()=>expect(requests).toHaveLength(1));
  expect(view.queryByAltText('original')).toBeNull();
  act(()=>requests[0].reply());await frame();
  view.rerender(page(options));
  expect(view.queryByAltText('original')).toBeNull();
});
it('falls back to a real image when the worker cannot sample the header-sized page',async()=>{
  const {ready}=await open();
  act(()=>requests[0].reply(false));
  const img=document.querySelector<HTMLImageElement>('.reader-effects-original img')!;
  expect(img.src).toBe(url+'page2.jpg');
  expect(ready).not.toHaveBeenCalled();
  Object.defineProperties(img,{naturalWidth:{value:3840},naturalHeight:{value:5495},decode:{value:async()=>{}}});
  fireEvent.load(img);
  await waitFor(()=>expect(ready).toHaveBeenCalled());
  expect(requests).toHaveLength(1);
});
it('restores the image-backed Lanczos path if the worker loses WebGL',async()=>{
  const view=render(page());
  await waitFor(()=>expect(requests).toHaveLength(1));
  act(()=>requests[0].reply(false,true));
  expect(view.getByAltText('original')).toBeTruthy();
  await waitFor(()=>expect(requests).toHaveLength(2));
  expect(requests[1].originalWidth).toBeUndefined();
  act(()=>requests[1].reply());await frame();
  expect(document.querySelector('.has-display-raster')).toBeTruthy();
});
it('uses the original without scheduling a worker when the target is already source size',async()=>{
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,3840,5495));
  const view=render(page());
  await waitFor(()=>expect(view.getByAltText('original')).toBeTruthy());
  expect(requests).toHaveLength(0);
});
it('keeps the fitted canvas until the on-demand zoom source finishes decoding',async()=>{
  const view=render(page());
  await waitFor(()=>expect(requests).toHaveLength(1));
  act(()=>requests[0].reply());await frame();
  view.rerender(page({zoom:true}));
  const image=view.getByAltText('original');
  let resolve!:()=>void;
  const decode=vi.fn(()=>new Promise<void>(r=>{resolve=r;}));
  Object.defineProperties(image,{naturalWidth:{value:3840},naturalHeight:{value:5495},complete:{value:true},decode:{value:decode}});
  fireEvent.load(image);
  expect(view.container.querySelector('.has-display-raster')).toBeTruthy();
  expect(view.container.querySelector('[data-viewport-ready]')).toBeNull();
  await act(async()=>resolve());
  await waitFor(()=>expect(view.container.querySelector('[data-viewport-ready]')).toBeTruthy());
  view.rerender(page());
  await waitFor(()=>expect(view.queryByAltText('original')).toBeNull());
  expect(view.container.querySelector('.has-display-raster')).toBeTruthy();
  expect(requests).toHaveLength(1);
});
it('serializes large pages on small hosts even while a cancelled decode owns a lane',()=>{
  const enqueue=(n:number)=>queueDisplaySampling({url:url+n,width:3840,height:5495},500,700,vi.fn(),true,undefined,true,0,true);
  const a=enqueue(1),b=enqueue(2);
  expect(requests).toHaveLength(1);
  a();
  expect(cancelled).toEqual([requests[0].id]);
  expect(requests[1]?.url).toBe(url+'2');
  b();
});

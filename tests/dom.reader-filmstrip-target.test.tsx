import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nativePreloadWindow } from '../src/reader/preloadWindow';
import ReaderPage from '../src/pages/ReaderPage';
import { installMock } from './mock';

const native=vi.hoisted(()=>({notify:vi.fn(),prepare:vi.fn(),call:vi.fn(async()=>true)}));
vi.mock('../src/android/bridge',()=>({hasAndroidRenderer:()=>true,androidNotify:native.notify,androidCall:native.call}));
vi.mock('../src/android/readerRequests',()=>({prepareNativeReaderPage:(args:any,signal:AbortSignal)=>native.prepare(args(),signal),readerRequestCancelled:()=>false}));

beforeEach(()=>{
  installMock({count:101});
  document.documentElement.dataset.platform='android';
  const style=document.createElement('style');
  style.id='reader-filmstrip-fixture';style.textContent='.reader-stage { padding: 0px; }';
  document.head.appendChild(style);
  Object.defineProperty(document,'elementFromPoint',{configurable:true,value:()=>null});
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(700);
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,1000,700));
  vi.spyOn(HTMLElement.prototype,'scrollTo').mockImplementation(function(this:HTMLElement,options:any){this.scrollLeft=options.left;});
  native.call.mockImplementation(async()=>true);
  native.prepare.mockImplementation(async input=>({url:'native:'+input.sourcePath,native:true,width:400,height:700}));
});
afterEach(()=>{
  delete document.documentElement.dataset.platform;
  document.getElementById('reader-filmstrip-fixture')?.remove();
  Reflect.deleteProperty(document,'elementFromPoint');
});

function tap(el:HTMLElement,x:number){
  Object.assign(el,{setPointerCapture:vi.fn(),hasPointerCapture:()=>false});
  for(const name of ['pointerdown','pointerup'])fireEvent(el,Object.assign(new MouseEvent(name,{bubbles:true,clientX:x,clientY:350}),{pointerId:1,isPrimary:true,pointerType:'mouse'}));
}
async function open(mode:string,panorama=false,preload=0,clear=true){
  const settings=await window.omicomic.updateSettings({readerPageMode:mode as any,readerDefaultFitMode:'fit-window',
    readerPreloadPages:preload,readerMemoryCacheSizeMb:100,doublePageFirstSingle:false,readerDefaultPanorama:panorama,mobileReaderAutoHide:false,mobilePreviewWidth:88});
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  const resource={...book.data,readerInit:{settings:settings.data,progress:null}};
  render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()} onSwitchResource={vi.fn()} onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  await waitFor(()=>expect(document.querySelector('[data-native-image]')).toBeTruthy());
  const stage=document.querySelector<HTMLElement>('.reader-stage')!;
  tap(stage,500);
  const rail=document.querySelector<HTMLElement>('.reader-progress-rail')!;
  tap(rail,0);
  await waitFor(()=>expect(rail.classList.contains('is-dragging')).toBe(false));
  const strip=document.querySelector<HTMLElement>('.mobile-reader-filmstrip')!;
  expect(strip).toBeTruthy();
  if(clear){native.notify.mockClear();native.prepare.mockClear();}
  return {strip,stage};
}
it.each(['single','double'])('seeks before starting foreground reads and hands off the same %s group',async mode=>{
  const {strip,stage}=await open(mode);
  const targets=mode==='single'?[41]:[40,41];
  act(()=>{
    strip.scrollLeft=41*96;
    strip.dispatchEvent(new Event('scroll'));
    const seek=native.notify.mock.calls.findIndex(([method])=>method==='readerSeek');
    expect(seek).toBeGreaterThanOrEqual(0);
    expect(native.notify.mock.invocationCallOrder[seek]).toBeLessThan(native.prepare.mock.invocationCallOrder[0]);
    const {focus,seek:token}=native.notify.mock.calls[seek][1];
    expect(focus).toEqual(targets.map(i=>JSON.stringify(['/comics/Book/page'+i+'.png','','folder-image'])));
    expect(native.prepare.mock.calls.map(([arg])=>[arg.workKey,arg.prefetch,arg.seek])).toEqual(focus.map((key:string)=>[key,false,token]));
    expect(stage.querySelector('[data-native-image]')?.getAttribute('data-native-image')).toContain('page0.png');
  });
  await waitFor(()=>expect(stage.querySelector('[data-native-image*="page41.png"]')).toBeTruthy());
  expect(stage.hasAttribute('data-reader-scrubbing')).toBe(false);
  expect(native.prepare).toHaveBeenCalledTimes(targets.length);
  expect(native.notify.mock.calls.filter(([method])=>method==='readerSeek')).toHaveLength(1);
});
it('retires the previous foreground request when a second target wins',async()=>{
  const {strip,stage}=await open('single');
  let finish!:()=>void;
  native.prepare.mockImplementationOnce(()=>new Promise(resolve=>{
    finish=()=>resolve({url:'native:late-page41.png',native:true,width:400,height:700});
  }));
  for(const index of [41,70]){
    strip.scrollLeft=index*96;
    fireEvent.scroll(strip);
    fireEvent(strip,new Event('scrollend'));
  }
  expect(native.prepare.mock.calls[0][1].aborted).toBe(true);
  await waitFor(()=>expect(stage.querySelector('[data-native-image*="page70.png"]')).toBeTruthy());
  await act(async()=>finish());
  expect(stage.querySelector('[data-native-image*="page70.png"]')).toBeTruthy();
  expect(stage.querySelector('[data-native-image*="late-page41.png"]')).toBeNull();
  expect(native.prepare).toHaveBeenCalledTimes(2);
});
it('limits filmstrip partial frames to active panorama scrolling',async()=>{
  const {strip,stage}=await open('single',true);
  strip.scrollLeft=41*96;fireEvent.scroll(strip);
  expect(stage.dataset.readerScrubbing).toBe('true');
  expect(stage.dataset.readerScrubTarget).toContain('page41.png');
  fireEvent(strip,new Event('scrollend'));
  expect(stage.hasAttribute('data-reader-scrubbing')).toBe(false);
  strip.scrollLeft=52*96;fireEvent.scroll(strip);
  fireEvent(window,new Event('omi-reader-back'));
  expect(stage.hasAttribute('data-reader-scrubbing')).toBe(false);
});

it.each(['pdf','epub','mobi'] as const)('retains a complete adjacent %s spread with one page of read-ahead',async sourceType=>{
  const {DocumentSource}=await import('../src/reader/documentSource');
  const settings=await window.omicomic.updateSettings({readerPageMode:'double',doublePageFirstSingle:false,
    readerDefaultFitMode:'fit-window',readerDefaultPanorama:false,readerPreloadPages:1});
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  const resource={...book.data,sourceType,readerInit:{settings:settings.data,progress:null}};
  const readPage=vi.fn(async(index:number)=>({url:'native:doc'+index,native:true,width:400,height:700}));
  const source={readPage,nativeWorkKey:(index:number)=>'doc'+index,subscribe:()=>()=>{},
    setReaderSession:vi.fn(),releaseReader:vi.fn(),startIndexing:vi.fn()} as unknown as InstanceType<typeof DocumentSource>;
  vi.spyOn(DocumentSource,'acquirePrepared').mockResolvedValue({resource,source});
  render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()} onSwitchResource={vi.fn()} onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  await waitFor(()=>expect(readPage.mock.calls.map(([index])=>index)).toEqual([0,1,2,3]));
  expect(native.notify.mock.calls).toContainEqual(['readerSeek',expect.objectContaining({
    prioritizeOnly:true,focus:['doc0','doc1'],keep:['doc0','doc1','doc2','doc3'],
  })]);
});

it('orders complete adjacent spreads before distant pages and admits a full leading pair under pressure',()=>{
  const sides={next:[3,4],previous:[0]};
  expect(nativePreloadWindow([1,2],10,1,5,100,10,sides).slice(0,4)).toEqual([3,4,0,5]);
  expect(nativePreloadWindow([1,2],10,-1,5,100,10,sides).slice(0,3)).toEqual([0,3,4]);
  expect(nativePreloadWindow([1,2],10,1,5,1,21,sides)).toEqual([3,4]);
  expect(nativePreloadWindow([1,2],10,1,5,0,21,sides)).toEqual([]);
  expect(nativePreloadWindow([1,2],10,1,0,100,21,sides)).toEqual([]);
  expect(nativePreloadWindow([20],40,1,2,100*1024*1024,6.7*1024*1024,{next:[21],previous:[19]})).toEqual([21,19,22,18,23,24]);
  expect(nativePreloadWindow([20,21],40,1,2,100*1024*1024,4.5*1024*1024,{next:[22,23],previous:[18,19]}).slice(0,8)).toEqual([22,23,18,19,24,25,16,17]);
});

it('pauses speculative archive reads while actively scrubbing and resumes immediately once settled',async()=>{
  native.prepare.mockImplementation(async input=>({url:'native:'+input.sourcePath,native:true,width:3840,height:5495,decodedBytes:1920*2748*4}));
  const {strip,stage}=await open('double',false,8);
  const seeks=()=>native.notify.mock.calls.filter(([method])=>method==='readerSeek').map(([,data])=>data);
  strip.scrollLeft=41*96;fireEvent.scroll(strip);
  await waitFor(()=>expect(stage.querySelector('[data-native-image*="page41.png"]')).toBeTruthy());
  expect(native.prepare.mock.calls.filter(([arg])=>arg.prefetch)).toHaveLength(0);
  expect(seeks().at(-1).keep).toHaveLength(2);
  fireEvent(strip,new Event('scrollend'));
  await waitFor(()=>expect(native.prepare.mock.calls.filter(([arg])=>arg.prefetch)).toHaveLength(2));
  expect(seeks().at(-1).keep.map((key:string)=>JSON.parse(key)[0].split('/').pop())).toEqual(['page40.png','page41.png','page42.png','page43.png']);
});

it.each(['single','double'] as const)('concurrently preloads both immediate %s sides right after a progress rail jump without closing the preview bar',async mode=>{
  const decodedBytes=1080*1546*4;
  let releaseNext!:()=>void, releasePrev!:()=>void;
  const inflight=new Set<string>();
  let maxConcurrentPrefetch=0;
  native.prepare.mockImplementation(input=>{
    const name=input.sourcePath.split('/').pop()!;
    if(!input.prefetch)return Promise.resolve({url:'native:'+input.sourcePath,native:true,width:1080,height:1546,decodedBytes});
    inflight.add(name);maxConcurrentPrefetch=Math.max(maxConcurrentPrefetch,inflight.size);
    return new Promise(resolve=>{
      const finish=()=>{inflight.delete(name);resolve({url:'native:'+input.sourcePath,native:true,width:1080,height:1546,decodedBytes});};
      if(name==='page21.png'||name==='page22.png'){releaseNext=finish;}
      else if(name==='page19.png'||name==='page18.png'){releasePrev=finish;}
      else finish();
    });
  });
  await open(mode,false,2);
  const rail=document.querySelector<HTMLElement>('.reader-progress-rail')!;
  tap(rail,200);
  const seeks=()=>native.notify.mock.calls.filter(([method])=>method==='readerSeek').map(([,data])=>data);
  const expectedPrefix=mode==='single'
    ?['page20.png','page21.png','page19.png','page22.png','page18.png','page23.png']
    :['page20.png','page21.png','page22.png','page23.png','page18.png','page19.png'];
  await waitFor(()=>{
    const names=seeks().at(-1)?.keep.map((key:string)=>JSON.parse(key)[0].split('/').pop())??[];
    expect(names.slice(0,expectedPrefix.length)).toEqual(expectedPrefix);
  });
  await waitFor(()=>expect(native.prepare.mock.calls.some(([arg])=>arg.prefetch&&arg.sourcePath.endsWith(mode==='single'?'/page19.png':'/page23.png'))).toBe(true));
  expect(document.querySelector('.mobile-reader-previews')).toBeTruthy();
  expect(maxConcurrentPrefetch).toBeGreaterThanOrEqual(2);
  releaseNext?.();releasePrev?.();
});

it.each(['left-to-right','right-to-left'] as const)('acknowledges %s native panorama movement exactly once in screen coordinates',async direction=>{
  // Keep the measured width equal to the placeholder width so RTL anchor
  // compensation for newly mounted neighbours cannot mask the gesture delta.
  native.prepare.mockImplementation(async input=>({url:'native:'+input.sourcePath,native:true,width:1000,height:700}));
  const settings=await window.omicomic.updateSettings({readerDefaultPanorama:true,readerDefaultFlow:'horizontal',
    readerPageMode:'single',doublePageDirection:direction,readerPreloadPages:4});
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  const resource={...book.data,readerInit:{settings:settings.data,progress:null}};
  native.notify.mockClear();
  const view=render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()}
    onSwitchResource={vi.fn()} onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  const frame=()=>native.notify.mock.calls.filter(([name])=>name==='readerFrame').at(-1)?.[1];
  await waitFor(()=>expect(frame()?.nativePanorama?.enabled).toBe(true));
  const {session,nativePanorama:config}=frame(),rtl=direction==='right-to-left';
  expect(config.vertical).toBe(false);expect(config.rtl).toBe(rtl);
  expect(rtl?config.minDelta:config.maxDelta).toBeCloseTo(0);
  expect(rtl?config.maxDelta:-config.minDelta).toBeGreaterThan(100);
  const spread=view.container.querySelector<HTMLElement>('.is-panorama-strip')!;
  const x=()=>parseFloat(spread.style.getPropertyValue('--reader-panorama-translate'));
  const start=x(),delta=rtl?65:-65;
  const send=(seq:number,book=session)=>fireEvent(window,new CustomEvent('omi-native-panorama-sync',{detail:{
    session:book,anchorKey:config.anchorKey,syncSeq:seq,deltaCssPx:delta,velocityCss:delta/80,settling:false,
  }}));
  send(1,session+1);expect(x()).toBeCloseTo(start);
  send(1);send(1);
  await waitFor(()=>expect(frame().panoramaSyncAck).toBe(1));
  expect(frame().nativePanorama.syncAck).toBe(1);
  expect(x()-start).toBeCloseTo(delta);
  expect(rtl?frame().nativePanorama.minDelta:frame().nativePanorama.maxDelta).toBeCloseTo(-delta);
});

it('prioritizes cold visible panorama pages as foreground ahead of trailing work during rapid scrolling',async()=>{
  const finishes=new Map<number,()=>void>();
  native.prepare.mockImplementation((input,signal:AbortSignal)=>{
    const index=Number(/page(\d+)\.png$/.exec(input.sourcePath)![1]);
    const result={url:'native:'+input.sourcePath,native:true,width:1000,height:700,decodedBytes:4*1024*1024};
    if(index===40)return Promise.resolve(result);
    return new Promise((resolve,reject)=>{
      finishes.set(index,()=>resolve(result));
      signal.addEventListener('abort',()=>reject(new DOMException('Cancelled','AbortError')),{once:true});
    });
  });
  const settings=await window.omicomic.updateSettings({readerDefaultPanorama:true,readerDefaultFlow:'horizontal',
    readerPageMode:'single',doublePageDirection:'left-to-right',readerPreloadPages:8,readerImageLoadConcurrency:2});
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  const resource={...book.data,readerInit:{settings:settings.data,progress:null}};
  render(<ReaderPage resource={resource} initialPageIndex={40} isActive onBack={vi.fn()}
    onSwitchResource={vi.fn()} onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  const frame=()=>native.notify.mock.calls.filter(([name])=>name==='readerFrame').at(-1)?.[1];
  await waitFor(()=>expect(frame()?.nativePanorama?.enabled).toBe(true));
  await waitFor(()=>expect(finishes.has(41)).toBe(true));
  const pendingBefore=native.prepare.mock.calls.map(([input,signal])=>({input,signal}));
  const start=native.prepare.mock.calls.length;
  for(const [syncSeq,deltaCssPx] of [[1,-4000],[2,-2000]]){
    const {session,nativePanorama:{anchorKey}}=frame();
    fireEvent(window,new CustomEvent('omi-native-panorama-sync',{detail:{
      session,anchorKey,syncSeq,deltaCssPx,velocityCss:-8,settling:false,
    }}));
  }
  await waitFor(()=>expect(native.prepare.mock.calls.slice(start).some(([input])=>
    /page4[5-7]\.png$/.test(input.sourcePath)&&input.prefetch===false)).toBe(true));
  const fresh=native.prepare.mock.calls.slice(start).map(([input])=>input);
  expect(fresh[0].prefetch).toBe(false);
  expect(fresh[0].sourcePath).toMatch(/page4[5-7]\.png$/);
  expect(pendingBefore.some(({signal})=>signal.aborted)).toBe(true);
  // Refill a lane while moving: the queued visible neighbour must retain its
  // foreground promotion instead of restarting as an older trailing preload.
  await act(async()=>{for(const index of [45,46,47])finishes.get(index)?.();});
  await waitFor(()=>expect(native.prepare.mock.calls.slice(start).filter(([input])=>
    /page4[5-7]\.png$/.test(input.sourcePath)&&!input.prefetch).length).toBeGreaterThanOrEqual(2));
});

it('defers cold Android rail reads until a pause or the final release coordinate',async()=>{
  const {stage}=await open('single');
  const rail=document.querySelector<HTMLElement>('.reader-progress-rail')!;
  const pointer=(name:string,x:number)=>fireEvent(rail,Object.assign(new MouseEvent(name,{bubbles:true,clientX:x}),{pointerId:1,isPrimary:true,pointerType:'touch'}));
  pointer('pointerdown',0);
  for(const x of [100,200,300])pointer('pointermove',x);
  expect(native.prepare).not.toHaveBeenCalled();
  await waitFor(()=>expect(stage.querySelector('[data-native-image*="page30.png"]')).toBeTruthy());
  for(const x of [400,500,600])pointer('pointermove',x);
  expect(native.prepare).toHaveBeenCalledTimes(1);
  pointer('pointerup',620);
  await waitFor(()=>expect(stage.querySelector('[data-native-image*="page62.png"]')).toBeTruthy());
  expect(native.prepare.mock.calls.map(([q])=>q.sourcePath)).toEqual(['/comics/Book/page30.png','/comics/Book/page62.png']);
});
it('does not start cold bodies on the first touch scroll or during momentum',async()=>{
  const {strip,stage}=await open('single');
  fireEvent(strip,Object.assign(new Event('pointerdown',{bubbles:true}),{pointerType:'touch',pointerId:2}));
  fireEvent(strip,Object.assign(new Event('pointercancel',{bubbles:true}),{pointerType:'touch',pointerId:2}));
  for(const index of [12,28,45]){
    strip.scrollLeft=index*96;fireEvent.scroll(strip);
    // A slow pixel update schedules the 32 ms counter publication. It
    // must not release foreground body work while scrolling continues.
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,15));});
    strip.scrollLeft+=1;fireEvent.scroll(strip);
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,40));});
    expect(native.prepare).not.toHaveBeenCalled();
  }
  fireEvent(strip,new Event('scrollend'));
  await waitFor(()=>expect(stage.querySelector('[data-native-image*="page45.png"]')).toBeTruthy());
  expect(native.prepare).toHaveBeenCalledTimes(1);
});
it('rebases the horizontal strip in the same commit when the numeric anchor stays constant',async()=>{
  native.prepare.mockImplementation(async input=>({url:'native:'+input.sourcePath,native:true,width:1000,height:700}));
  const settings=await window.omicomic.updateSettings({readerDefaultPanorama:true,readerDefaultFlow:'horizontal',
    readerPageMode:'single',doublePageDirection:'left-to-right',readerPreloadPages:4});
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  const resource={...book.data,readerInit:{settings:settings.data,progress:null}};
  render(<ReaderPage resource={resource} initialPageIndex={40} isActive onBack={vi.fn()} onSwitchResource={vi.fn()}
    onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  const frame=()=>native.notify.mock.calls.filter(([name])=>name==='readerFrame').at(-1)?.[1];
  await waitFor(()=>expect(frame()?.nativePanorama?.enabled).toBe(true));
  await waitFor(()=>expect(document.querySelector('[data-native-image*="page40.png"]')).toBeTruthy());
  expect(native.prepare.mock.calls.some(([q])=>q.fitAxis==='height')).toBe(true);
  const spread=document.querySelector<HTMLElement>('.is-panorama-strip')!;
  const translate=()=>parseFloat(spread.style.getPropertyValue('--reader-panorama-translate'));
  const before=translate(),{session,nativePanorama:{anchorKey}}=frame();
  vi.spyOn(window,'requestAnimationFrame').mockReturnValue(1);
  fireEvent(window,new CustomEvent('omi-native-panorama-sync',{detail:{
    session,anchorKey,syncSeq:1,deltaCssPx:-1000,velocityCss:-4,settling:true,
  }}));
  expect(document.querySelector('.reader-progress-rail')?.getAttribute('aria-valuenow')).toBe('42');
  expect(translate()).toBeCloseTo(before);
});

it('automatically re-prefetches an evicted page still inside the native preload window',async()=>{
  const decodedBytes=1080*1546*4;
  native.prepare.mockImplementation(async input=>({
    url:'native:'+input.sourcePath,native:true,width:1080,height:1546,decodedBytes,nativeCacheLimitBytes:94*1024*1024,
  }));
  await open('single',false,2);
  const rail=document.querySelector<HTMLElement>('.reader-progress-rail')!;
  tap(rail,200);
  await waitFor(()=>expect(native.prepare.mock.calls.some(([arg])=>arg.prefetch&&arg.sourcePath.endsWith('/page21.png'))).toBe(true));
  const session=native.notify.mock.calls.find(([m])=>m==='readerSeek')?.[1]?.session;
  expect(typeof session).toBe('number');
  native.prepare.mockClear();
  fireEvent(window,new CustomEvent('omi-native-reader-evict',{detail:{session,urls:['native:/comics/Book/page21.png']}}));
  await waitFor(()=>expect(native.prepare.mock.calls.some(([arg])=>arg.prefetch&&arg.sourcePath.endsWith('/page21.png'))).toBe(true));
});

it('starts preloading adjacent pages concurrently before a newly turned current page completes',async()=>{
  let resolvePage20:((v:any)=>void)|undefined;
  native.prepare.mockImplementation(input=>{
    if(!input.prefetch&&input.sourcePath.endsWith('/page20.png')){
      return new Promise(resolve=>{resolvePage20=()=>resolve({url:'native:'+input.sourcePath,native:true,width:1080,height:1546});});
    }
    return Promise.resolve({url:'native:'+input.sourcePath,native:true,width:1080,height:1546,decodedBytes:1080*1546*4,nativeCacheLimitBytes:94*1024*1024});
  });
  await open('single',false,2,false);
  await waitFor(()=>expect(native.prepare.mock.calls.some(([arg])=>arg.prefetch&&arg.sourcePath.endsWith('/page1.png'))).toBe(true));
  native.prepare.mockClear();
  const rail=document.querySelector<HTMLElement>('.reader-progress-rail')!;
  tap(rail,200);
  await waitFor(()=>expect(native.prepare.mock.calls.some(([arg])=>!arg.prefetch&&arg.sourcePath.endsWith('/page20.png'))).toBe(true));
  await waitFor(()=>expect(native.prepare.mock.calls.some(([arg])=>arg.prefetch&&arg.sourcePath.endsWith('/page21.png'))).toBe(true));
  await act(async()=>{resolvePage20?.(undefined);});
  await waitFor(()=>expect(document.querySelector('[data-native-image*="page20.png"]')).toBeTruthy());
});

it('refills an Android panorama decode lane in microtasks without a throttle timer or animation frame',async()=>{
  const pending=new Map<string,()=>void>();
  native.prepare.mockImplementation(input=>{
    const result={url:'native:'+input.sourcePath,native:true,width:400,height:700,decodedBytes:400*700*4,nativeCacheLimitBytes:100*1024*1024};
    if(input.sourcePath.endsWith('/page0.png'))return Promise.resolve(result);
    return new Promise(resolve=>pending.set(input.sourcePath,()=>resolve(result)));
  });
  const settings=await window.omicomic.updateSettings({readerDefaultPanorama:true,readerPreloadPages:12,
    readerImageLoadConcurrency:2,readerMemoryCacheSizeMb:100,readerDefaultFlow:'vertical'});
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  const view=render(<ReaderPage resource={{...book.data,readerInit:{settings:settings.data,progress:null}}}
    initialPageIndex={0} isActive onBack={vi.fn()} onSwitchResource={vi.fn()}
    onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  await waitFor(()=>expect(pending.size).toBe(2));
  const before=native.prepare.mock.calls.length;
  const frozen=performance.now();
  const clock=vi.spyOn(performance,'now').mockReturnValue(frozen);
  const raf=vi.spyOn(window,'requestAnimationFrame').mockReturnValue(98765);
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  try{
    const [path,finish]=Array.from(pending.entries()).at(-1)!;
    pending.delete(path);
    await act(async()=>{finish();});
    expect(performance.now()).toBe(frozen);
    expect(native.prepare.mock.calls.length).toBe(before+1);
    expect(pending.size).toBe(2);
  }finally{
    view.unmount();
    vi.useRealTimers();raf.mockRestore();clock.mockRestore();
  }
});

it('uses the latest nativeCacheLimitBytes instead of letting a stale low limit poison preload capacity',async()=>{
  const decodedBytes=13*1024*1024;
  native.prepare.mockImplementation(async input=>{
    const isZero=input.sourcePath.endsWith('/page0.png');
    return {
      url:'native:'+input.sourcePath,native:true,width:1080,height:1546,decodedBytes,
      nativeCacheLimitBytes:(isZero?25:94)*1024*1024,
    };
  });
  await open('single',false,2,false);
  const seeks=()=>native.notify.mock.calls.filter(([m])=>m==='readerSeek').map(([,d])=>d);
  await waitFor(()=>expect(seeks().at(-1)?.keep.length).toBeGreaterThanOrEqual(2));
  native.notify.mockClear();
  const rail=document.querySelector<HTMLElement>('.reader-progress-rail')!;
  tap(rail,200);
  await waitFor(()=>{
    const names=seeks().at(-1)?.keep.map((k:string)=>JSON.parse(k)[0].split('/').pop())??[];
    expect(names.length).toBeGreaterThanOrEqual(6);
    expect(names.slice(0,6)).toEqual(['page20.png','page21.png','page19.png','page22.png','page18.png','page23.png']);
  });
});

it('does not yank panorama preload or seek back to a stale anchor when eviction occurs during active native motion',async()=>{
  const decodedBytes=1080*1546*4;
  native.prepare.mockImplementation(async input=>({
    url:'native:'+input.sourcePath,native:true,width:1000,height:700,decodedBytes,nativeCacheLimitBytes:94*1024*1024,
  }));
  const settings=await window.omicomic.updateSettings({
    readerDefaultPanorama:true,readerDefaultFlow:'horizontal',
    readerPageMode:'single',doublePageDirection:'left-to-right',readerPreloadPages:4,
  });
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  const resource={...book.data,readerInit:{settings:settings.data,progress:null}};
  render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()} onSwitchResource={vi.fn()}
    onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  const frame=()=>native.notify.mock.calls.filter(([name])=>name==='readerFrame').at(-1)?.[1];
  await waitFor(()=>expect(frame()?.nativePanorama?.enabled).toBe(true));
  await waitFor(()=>expect(native.prepare.mock.calls.some(([arg])=>arg.sourcePath.endsWith('/page1.png'))).toBe(true));
  const {session,nativePanorama:{anchorKey}}=frame();

  fireEvent(window,new CustomEvent('omi-native-panorama-sync',{detail:{
    session,anchorKey,syncSeq:1,deltaCssPx:-2100,velocityCss:-6,settling:false,
  }}));
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,100));});
  native.notify.mockClear();
  native.prepare.mockClear();

  fireEvent(window,new CustomEvent('omi-native-reader-evict',{detail:{
    session,urls:['native:/comics/Book/page1.png'],
  }}));
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,100));});

  const seeks=native.notify.mock.calls.filter(([m])=>m==='readerSeek').map(([,d])=>d);
  expect(seeks.some((d:any)=>Array.isArray(d?.focus)&&d.focus.some((k:string)=>k.includes('page0.png')))).toBe(false);
  expect(native.prepare.mock.calls.some(([arg])=>arg.sourcePath.endsWith('/page0.png'))).toBe(false);
});

it('locks cross-axis bounds at 100% zoom and defers settling syncAck until after commit',async()=>{
  native.prepare.mockImplementation(async input=>({
    url:'native:'+input.sourcePath,native:true,width:1000,height:700,
  }));
  const settings=await window.omicomic.updateSettings({
    readerDefaultPanorama:true,readerDefaultFlow:'horizontal',
    readerPageMode:'single',doublePageDirection:'left-to-right',readerPreloadPages:4,
  });
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  const resource={...book.data,readerInit:{settings:settings.data,progress:null}};
  render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()} onSwitchResource={vi.fn()}
    onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  const frames=()=>native.notify.mock.calls.filter(([name])=>name==='readerFrame').map(([,data])=>data);
  await waitFor(()=>expect(frames().at(-1)?.nativePanorama?.enabled).toBe(true));
  const initial=frames().at(-1);
  expect(initial.nativePanorama.minCross).toBe(0);
  expect(initial.nativePanorama.maxCross).toBe(0);
  expect(initial.nativePanorama.maxDelta).toBeCloseTo(0);
  const {session,nativePanorama:{anchorKey}}=initial;
  native.notify.mockClear();

  fireEvent(window,new CustomEvent('omi-native-panorama-sync',{detail:{
    session,anchorKey,syncSeq:1,deltaCssPx:-1000,velocityCss:0,settling:true,
  }}));
  await waitFor(()=>expect(frames().at(-1)?.nativePanorama?.syncAck).toBe(1));
  const ackedFrames=frames().filter(f=>f?.nativePanorama?.syncAck===1);
  expect(ackedFrames.length).toBeGreaterThan(0);
  for(const acked of ackedFrames){
    expect(acked.nativePanorama.minCross).toBe(0);
    expect(acked.nativePanorama.maxCross).toBe(0);
    expect(acked.nativePanorama.maxDelta).toBeCloseTo(1000);
  }
});

it('enables A4 entry hold by default when toggling into panorama and preserves page 0 entry offset',async()=>{
  localStorage.removeItem('omi.panorama.A4');
  const dpr=window.devicePixelRatio||1;
  const paintedH=600,paintedW=400;
  native.prepare.mockImplementation(async input=>({
    url:'native:'+input.sourcePath,native:true,width:800,height:1200,
  }));
  native.call.mockImplementation(async(method:string,args:any)=>{
    if(method==='beginScene'&&args?.entrySession){
      return {
        viewportWidth:window.innerWidth*dpr,
        viewportHeight:window.innerHeight*dpr,
        pages:[{url:'native:/comics/Book/page0.png',left:0,top:40*dpr,width:Math.round(paintedW*dpr),height:paintedH*dpr}],
      };
    }
    return true;
  });
  const settings=await window.omicomic.updateSettings({
    readerDefaultPanorama:false,readerDefaultFlow:'vertical',
    readerPageMode:'single',doublePageDirection:'left-to-right',readerPreloadPages:4,
  });
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  const resource={...book.data,readerInit:{settings:settings.data,progress:null}};
  const view=render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()}
    onSwitchResource={vi.fn()} onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  await waitFor(()=>expect(view.container.querySelector('[data-native-image*="page0.png"]')).toBeTruthy());
  native.call.mockClear();
  fireEvent.click(view.container.querySelector<HTMLButtonElement>('.mobile-reader-more')!);
  const toggle=await waitFor(()=>document.querySelector<HTMLButtonElement>('.reader-panorama-toggle')!);
  fireEvent.click(toggle);
  await waitFor(()=>expect(native.call.mock.calls.some(([method,args]:any)=>method==='beginScene'&&typeof args?.entrySession==='number')).toBe(true));
  await waitFor(()=>expect(view.container.querySelector('.is-panorama-strip')).toBeTruthy());
  const firstFrame=view.container.querySelector<HTMLElement>('.is-panorama-strip [data-reader-page-index="0"]')!;
  expect(parseFloat(firstFrame.style.height)).toBeCloseTo(paintedH);
});

it('coalesces rapid pointermove bursts on the Android progress rail in single and panorama modes', async () => {
  for (const panorama of [false, true]) {
    native.prepare.mockClear();
    native.notify.mockClear();
    const settings = await window.omicomic.updateSettings({
      readerPageMode: 'single', readerDefaultFitMode: 'fit-window',
      readerPreloadPages: 2, readerMemoryCacheSizeMb: 100, doublePageFirstSingle: false,
      readerDefaultPanorama: panorama, mobileReaderAutoHide: false, mobilePreviewWidth: 88,
    });
    const book = await window.omicomic.getResourcePages({ path: '/comics/Book', type: 'folder' });
    if (!settings.ok || !book.ok) throw Error('fixture');
    const resource = { ...book.data, readerInit: { settings: settings.data, progress: null } };
    const view = render(<ReaderPage resource={resource} initialPageIndex={0} isActive onBack={vi.fn()} onSwitchResource={vi.fn()} onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()} />);
    await waitFor(() => expect(view.container.querySelector('[data-native-image*="page0.png"]')).toBeTruthy());
    native.prepare.mockClear();
    native.notify.mockClear();

    const rail = view.container.querySelector<HTMLElement>('.reader-progress-rail')!;
    Object.assign(rail, { setPointerCapture: vi.fn(), hasPointerCapture: () => false, releasePointerCapture: vi.fn() });
    const send = (type: string, clientX: number) => fireEvent(rail, Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerId: 7, isPrimary: true, pointerType: 'touch' }));

    send('pointerdown', 0);
    for (let i = 1; i <= 50; i++) {
      send('pointermove', i * 18);
    }
    expect(native.prepare).toHaveBeenCalledTimes(0);
    const seeksDuringBurst = native.notify.mock.calls.filter(([m]) => m === 'readerSeek');
    expect(seeksDuringBurst.length).toBeLessThanOrEqual(2);

    send('pointerup', 800);
    await waitFor(() => expect(view.container.querySelector('[data-native-image*="page80.png"]')).toBeTruthy());
    view.unmount();
  }
});

import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReaderPage from '../src/pages/ReaderPage';
import { installMock } from './mock';

const native=vi.hoisted(()=>({notify:vi.fn(),prepare:vi.fn()}));
vi.mock('../src/android/bridge',()=>({hasAndroidRenderer:()=>true,androidNotify:native.notify,androidCall:vi.fn(async()=>true)}));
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
async function open(mode:string,panorama=false){
  const settings=await window.omicomic.updateSettings({readerPageMode:mode as any,readerDefaultFitMode:'fit-window',
    readerPreloadPages:0,doublePageFirstSingle:false,readerDefaultPanorama:panorama,mobileReaderAutoHide:false,mobilePreviewWidth:88});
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
  native.notify.mockClear();native.prepare.mockClear();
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

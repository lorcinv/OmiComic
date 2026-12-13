import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import useNativeReaderSurface, { useNativeReaderSession } from '../src/android/useNativeReaderSurface';
import { DEFAULT_ADJUSTMENTS } from '../electron/shared/readerPreferences';

import ReaderPage from '../src/pages/ReaderPage';
import {installMock} from './mock';

const notify=vi.hoisted(()=>vi.fn());
const prepare=vi.hoisted(()=>vi.fn());
vi.mock('../src/android/readerRequests',()=>({prepareNativeReaderPage:(args:()=>unknown)=>prepare(args()),readerRequestCancelled:()=>false}));
vi.mock('../src/android/bridge',()=>({androidCall:vi.fn(async()=>true),androidNotify:notify,hasAndroidRenderer:()=>true}));
const settings={readerMemoryCacheSizeMb:100,readerImageLoadConcurrency:2};
let top=10.12,height=600,nextFrame=0;
let frames:Map<number,FrameRequestCallback>;
let resizeCallbacks:Array<()=>void>;
const box=(left:number,y:number,width:number,h:number)=>({left,top:y,right:left+width,bottom:y+h,width,height:h,x:left,y,toJSON(){}} as DOMRect);
function Reader({active=true,native=true}:{active?:boolean;native?:boolean}){
  const stage=useRef<HTMLDivElement>(null);
  useNativeReaderSession(71,native,active,settings,DEFAULT_ADJUSTMENTS);
  useNativeReaderSurface(stage,71,native,active);
  return <div ref={stage} className="reader-stage"><span data-native-image="page-1" style={{opacity:1}} /></div>;
}
const messages=()=>notify.mock.calls.filter(call=>call[0]==='readerFrame').map(call=>call[1]);
function nextPaint(){act(()=>{const batch=[...frames.values()];frames.clear();batch.forEach(callback=>callback(0));});}
function resized(){act(()=>resizeCallbacks.forEach(callback=>callback()));nextPaint();}

beforeEach(()=>{
  top=10.12;height=600;frames=new Map();resizeCallbacks=[];notify.mockClear();
  vi.stubGlobal('devicePixelRatio',2);
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{const id=++nextFrame;frames.set(id,callback);return id;});
  vi.stubGlobal('cancelAnimationFrame',(id:number)=>frames.delete(id));
  vi.stubGlobal('ResizeObserver',class{constructor(callback:()=>void){resizeCallbacks.push(callback);}observe(){}unobserve(){}disconnect(){}});
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    return this.classList.contains('reader-stage')?box(0,0,400,height):box(0,top,400,500);
  });
});
afterEach(()=>vi.unstubAllGlobals());

describe('native Android reader layout synchronization',()=>{
  it('tracks PDF and EPUB sessions without enabling the native image canvas',()=>{
    const view=render(<Reader native={false}/>);
    expect(notify).toHaveBeenLastCalledWith('readerConfigure',expect.objectContaining({reading:true,active:false}));
    expect(document.documentElement.dataset.nativeReader).toBeUndefined();
    expect(messages()).toHaveLength(0);
    view.rerender(<Reader native={false} active={false}/>);
    expect(notify).toHaveBeenLastCalledWith('readerConfigure',expect.objectContaining({reading:false,active:false}));
  });
  it('keeps fine lines at a stable physical pixel while CSS layout fractions fluctuate',()=>{
    render(<Reader/>);nextPaint();const first=messages().at(-1);
    expect(first.slots[0].rect).toEqual([0,10,400,510]);
    const count=messages().length;top=10.16;resized();top=10.08;resized();
    expect(messages()).toHaveLength(count);
    top=10.4;resized();const moved=messages().at(-1);
    expect(moved.slots[0].rect).toEqual([0,10.5,400,510.5]);
    expect(moved.sequence).toBeGreaterThan(first.sequence);
  });
  it('updates the native clip after a layout-only resize and stops after leaving the reader',()=>{
    const view=render(<Reader/>);nextPaint();height=520;resized();
    expect(messages().at(-1).clip).toEqual([0,0,400,520]);
    const count=messages().length;view.rerender(<Reader active={false}/>);nextPaint();
    expect(messages()).toHaveLength(count);expect(frames.size).toBe(0);
  });
});

it.each([['pdf',4,1],['archive',4,1],['pdf',0,1],['archive',0,1],['pdf',4,2],['archive',4,2]] as const)(
  'keeps %s native through pending, preload=%i, group=%i and duplicate commit ACKs',async (type,preload,count)=>{
  installMock({count:6});
  document.documentElement.dataset.platform='android';
  const style=document.createElement('style');
  style.textContent='.reader-stage {padding:0px} * {opacity:1}';
  document.head.appendChild(style);
  const original=window.getComputedStyle;
  vi.spyOn(window,'getComputedStyle').mockImplementation(node=>{
    const computed=original(node);
    if(node.closest('[aria-hidden="true"]'))computed.visibility='hidden';
    return computed;
  });
  vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype,'scrollWidth','get').mockImplementation(function(this:HTMLElement){
    return this.classList.contains('reader-stage')?800:400;
  });
  vi.spyOn(HTMLElement.prototype,'scrollTo').mockImplementation(()=>{});
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>window.setTimeout(()=>callback(performance.now()),10));
  vi.stubGlobal('cancelAnimationFrame',(id:number)=>window.clearTimeout(id));
  if(count===2)vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    const page=this.closest<HTMLElement>('[data-reader-page-index]');
    return page?box(Number(page.dataset.readerPageIndex)%2*200,0,200,300):box(0,0,400,600);
  });
  const settings=await window.omicomic.updateSettings({readerPageMode:count===2?'double':'single',
    doublePageFirstSingle:false,smartDetectSpreadPage:false,readerDefaultFitMode:'fit-window',
    readerPreloadPages:preload,readerDefaultPanorama:false,doublePageDirection:'left-to-right',mobileReaderAutoHide:false});
  const book=await window.omicomic.getResourcePages({path:'/comics/Book',type:'folder'});
  if(!settings.ok||!book.ok)throw Error('fixture');
  window.omicomic.openDocument=vi.fn(async()=>({ok:true,data:{nativePdf:true,size:4000,
    chapters:Array.from({length:6},(_,index)=>({index,name:String(index)}))}}));
  window.omicomic.renderDocumentPage=vi.fn(async(_id,index)=>({ok:true,data:{url:'pdf'+index,width:400,height:600}}));
  let release!:()=>void;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  prepare.mockClear();
  prepare.mockImplementation(async input=>{
    const url=input.url??input.sourcePath;
    if(Number(url.match(/(\d+)(?:\.png)?$/)?.[1])>=count)await wait;
    return {native:true,url,width:400,height:600,decodedBytes:960000};
  });
  const resource={...book.data,sourceType:type,readerInit:{settings:settings.data,progress:null},
    ...(type==='pdf'?{pages:[],total:0,sourcePath:'/comics/book.pdf'}:{})};
  const view=render(<ReaderPage resource={resource as any} initialPageIndex={0} isActive
    onBack={vi.fn()} onSwitchResource={vi.fn()} onProgressSaved={vi.fn()} onBookmarksChanged={vi.fn()}/>);
  const last=()=>messages().at(-1);
  try{
    await waitFor(()=>expect(last()?.nativeSwipe?.right?.kind).toBe('pending'));
    const {session,nativeSwipe}=last();
    if(type==='archive')expect(prepare.mock.calls[0][0]).toMatchObject({contain:true,width:800/count,height:1200});
    expect(nativeSwipe).toMatchObject({enabled:true,pageToken:0,left:{kind:'boundary'},left2:{kind:'boundary'},
      right:{kind:'pending',token:count,slots:[]},right2:{kind:'pending',token:2*count}});
    const active=notify.mock.calls.findIndex(([name,data])=>name==='readerConfigure'&&data.active&&data.session===session);
    expect(active).toBeGreaterThanOrEqual(0);
    expect(notify.mock.invocationCallOrder[active]).toBeLessThan(prepare.mock.invocationCallOrder[0]);
    const send=(name:string,detail:object)=>act(()=>{window.dispatchEvent(new CustomEvent('omi-native-swipe-'+name,{detail:{session,direction:1,...detail}}));});
    send('prepare',nativeSwipe.right);
    const seek=notify.mock.calls.filter(([name])=>name==='readerSeek').at(-1)![1];
    expect(seek.prioritizeOnly).toBe(true);
    expect(seek.focus).toHaveLength(2*count);
    expect(seek.keep).toEqual(expect.arrayContaining(seek.focus));
    release();
    await waitFor(()=>expect(last().nativeSwipe.right?.kind).toBe('native'));
    if(preload)await waitFor(()=>expect(last().nativeSwipe.right2?.kind).toBe('native'));
    else expect(prepare.mock.calls.some(([arg])=>!arg.prefetch&&/1(?:\.png)?$/.test(arg.url??arg.sourcePath))).toBe(true);
    expect(last().nativeSwipe.enabled).toBe(true);
    expect(view.container.querySelector('.reader-swipe-preview')).toBeNull();
    send('commit',{token:1,key:'rejected',commitSeq:10});
    await waitFor(()=>expect(last().commitAck).toBe(10));
    const seq=last().sequence;
    send('commit',{token:1,key:'rejected',commitSeq:9});
    await waitFor(()=>expect(last().sequence).toBeGreaterThan(seq));
    expect(last().commitAck).toBe(10);
    send('commit',{...nativeSwipe.right,commitSeq:11});
    await waitFor(()=>expect(last().nativeSwipe.pageToken).toBe(count));
    expect(last().commitAck).toBe(11);
    expect(last().nativeSwipe.left.token).toBe(0);
  }finally{
    release();view.unmount();style.remove();delete document.documentElement.dataset.platform;
  }
});

it('publishes the first decoded half while React retains the previous spread',async()=>{
  function Retained({ready}:{ready:boolean}){
    const stage=useRef<HTMLDivElement>(null);
    useNativeReaderSurface(stage,71,true,true,false,{pageKey:'old',enabled:false,count:2,viewport:{width:400,height:600},
      mode:'fit-window',retainedFor:'next',commitAck:7,pendingTarget:{kind:'pending',direction:1,index:2,key:'next',token:2,
        pages:ready?[{url:'ready',width:400,height:600}]:[],missingAt:1}});
    return <div ref={stage} className="reader-stage"><span data-native-image="old" style={{opacity:1}}/></div>;
  }
  const view=render(<Retained ready={false}/>);nextPaint();nextPaint();
  expect(messages().at(-1).pendingSlots).toEqual([]);
  view.rerender(<Retained ready/>);nextPaint();
  expect(messages().at(-1)).toMatchObject({retainedFor:'next',commitAck:7,slots:[{url:'old'}],
    pendingSlots:[{url:'ready',rect:[0,150,200,450]}]});
});

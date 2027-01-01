import React,{useRef} from 'react';
import {act,cleanup,render} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import useNativeReaderSurface, { useNativeReaderSession } from '../src/android/useNativeReaderSurface';
import {DEFAULT_ADJUSTMENTS} from '../electron/shared/readerPreferences';

const bridge=vi.hoisted(()=>({notify:vi.fn()}));
vi.mock('../src/android/bridge',()=>({hasAndroidRenderer:()=>true,androidNotify:bridge.notify}));
let callbacks:Map<number,FrameRequestCallback>,frameSequence=0,left=10.25,styleReads:ReturnType<typeof vi.spyOn>;
let resize:{observe:ReturnType<typeof vi.fn>;unobserve:ReturnType<typeof vi.fn>;disconnect:ReturnType<typeof vi.fn>};

function Scene(){
  const stage=useRef<HTMLDivElement>(null);
  useNativeReaderSession(17,true,true,{readerMemoryCacheSizeMb:100,readerImageLoadConcurrency:2},DEFAULT_ADJUSTMENTS);
  useNativeReaderSurface(stage,17,true,true);
  return <section className="reader-layout"><div className="reader-toolbar"><span data-testid="counter">1</span></div><div ref={stage} className="reader-stage"><div className="reader-page-spread"><figure className="reader-page-frame"><span data-native-image="a"/></figure><figure className="reader-page-frame"><span data-native-image="b"/></figure><figure className="reader-page-frame"><span data-native-image="offscreen"/></figure></div></div></section>;
}
function geometry(){return bridge.notify.mock.calls.filter(call=>call[0]==='readerFrame').at(-1)?.[1];}
function nextFrame(){const [id,run]=callbacks.entries().next().value!;callbacks.delete(id);act(()=>run(0));}
async function mutations(run:()=>void){await act(async()=>{run();await Promise.resolve();});}

beforeEach(()=>{
  bridge.notify.mockClear();callbacks=new Map();left=10.25;
  vi.stubGlobal('requestAnimationFrame',(run:FrameRequestCallback)=>{const id=++frameSequence;callbacks.set(id,run);return id;});
  vi.stubGlobal('cancelAnimationFrame',(id:number)=>callbacks.delete(id));
  vi.stubGlobal('ResizeObserver',class{observe=vi.fn();unobserve=vi.fn();disconnect=vi.fn();constructor(){resize=this;}});
  styleReads=vi.spyOn(window,'getComputedStyle').mockImplementation(node=>({columnGap:(node as HTMLElement).style.gap,opacity:node.classList.contains('reader-page-spread')?'.5':'1',visibility:node.closest('[aria-hidden="true"],[data-reader-entry-pending]')?'hidden':'visible',getPropertyValue:()=> '#efefed'} as unknown as CSSStyleDeclaration));
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(){
    if(this.classList.contains('reader-stage'))return new DOMRect(0,0,500,500);
    const image=this.getAttribute('data-native-image');return new DOMRect(image==='offscreen'?800:image==='a'?left:130,0,image?100:500,image?200:500);
  });
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});

it.each(['reader-page-spread is-double-page','reader-swipe-group'])('keeps the seam closed without rescaling %s',async group=>{
  vi.stubGlobal('devicePixelRatio',1.5);
  const view=render(<Scene/>),spread=view.container.querySelector('.reader-page-spread')!;
  spread.className=group;
  const [a,b]=spread.querySelectorAll<HTMLElement>('[data-native-image]');
  let gap=0;
  a.getBoundingClientRect=()=>new DOMRect(left,0,100.25,200);
  b.getBoundingClientRect=()=>new DOMRect(left+100.25+gap,0,101.25,200);
  for(left=10;left<13;left+=.125){
    await mutations(()=>{spread.style.transform=`translateX(${left}px)`;});
    nextFrame();
    const {slots,expected}=geometry(),[first,second]=slots;
    expect(first.joinPrevious).toBeUndefined();
    expect(second.joinPrevious).toBe(true);
    expect(second.rect[0]).toBe(first.rect[2]);
    expect((first.rect[2]-first.rect[0])*1.5).toBeCloseTo(150);
    expect((second.rect[2]-second.rect[0])*1.5).toBeCloseTo(152);
    expect(expected).toEqual([first.rect,second.rect]);
  }
  for(gap of [1/64,.5]){
    await mutations(()=>{spread.style.transform='translateX('+gap+'px)';});nextFrame();
    expect(geometry().slots[1].joinPrevious).toBe(true);
  }
  left=-100.25;
  await mutations(()=>{spread.style.transform='translateX(-100.25px)';});nextFrame();
  expect(geometry().slots).toHaveLength(1);
  expect(geometry().slots[0].rect[0]).toBe(0);
  expect(geometry().slots[0].anchor[2]).toBe(0);
  left=13;
  await mutations(()=>{spread.style.gap='4px';});nextFrame();
  expect(geometry().slots[1].joinPrevious).toBeUndefined();
  gap=4;await mutations(()=>{spread.style.transform='none';});nextFrame();
  const [first,second]=geometry().slots;
  expect(second.joinPrevious).toBeUndefined();
  expect(second.rect[0]-first.rect[2]).toBeCloseTo(gap);
});

it('does not link touching pages from separate swipe groups',async()=>{
  const view=render(<Scene/>),spread=view.container.querySelector('.reader-page-spread')!;
  const [a,b]=spread.querySelectorAll<HTMLElement>('[data-native-image]');
  a.getBoundingClientRect=()=>new DOMRect(30,0,100,200);
  await mutations(()=>{
    spread.classList.add('is-double-page');
    const incoming=document.createElement('div');
    incoming.className='reader-swipe-group';
    spread.after(incoming);
    incoming.append(b);
  });
  nextFrame();
  expect(geometry().slots[1].joinPrevious).toBeUndefined();
});

it('marks only the requested body during a scrub, even when another page appears first',async()=>{
  const view=render(<Scene/>),stage=view.container.querySelector<HTMLElement>('.reader-stage')!;
  const target=stage.querySelector<HTMLElement>('[data-native-image="b"]')!.closest('figure')!;
  await mutations(()=>{target.dataset.nativeWorkKey='page2';stage.dataset.readerScrubbing='true';stage.dataset.readerScrubTarget='page2';});
  nextFrame();
  expect(geometry().slots.map((s:any)=>s.target)).toEqual([undefined,true]);
  nextFrame();nextFrame();
  await mutations(()=>{stage.dataset.readerScrubTarget='missing';});
  nextFrame();
  expect(geometry().slots.some((s:any)=>s.target)).toBe(false);
});

it('reads shared ancestor styles once per frame and skips offscreen raster styles',()=>{
  const view=render(<Scene/>),spread=view.container.querySelector('.reader-page-spread')!,offscreen=view.container.querySelector('[data-native-image="offscreen"]')!;
  expect(styleReads.mock.calls.filter(([node])=>node===spread)).toHaveLength(1);
  expect(styleReads.mock.calls.some(([node])=>node===offscreen)).toBe(false);
  expect(geometry().slots.map((slot:any)=>[slot.url,slot.alpha])).toEqual([['a',.5],['b',.5]]);
  nextFrame();expect(styleReads.mock.calls.filter(([node])=>node===spread)).toHaveLength(2);
});

it('keeps resize subscriptions through toolbar changes and observes only newly added native pages',async()=>{
  const view=render(<Scene/>),spread=view.container.querySelector('.reader-page-spread')!,counter=view.getByTestId('counter');
  const initial=resize.observe.mock.calls.length;nextFrame();nextFrame();
  await mutations(()=>{counter.textContent='2';counter.setAttribute('data-progress-value','2');});
  nextFrame();expect(resize.observe).toHaveBeenCalledTimes(initial);expect(resize.disconnect).not.toHaveBeenCalled();
  const image=document.createElement('span');image.dataset.nativeImage='new-page';
  await mutations(()=>spread.append(image));expect(resize.observe).toHaveBeenCalledTimes(initial+1);expect(resize.observe).toHaveBeenLastCalledWith(image);
  await mutations(()=>image.remove());expect(resize.unobserve).toHaveBeenCalledWith(image);expect(resize.disconnect).not.toHaveBeenCalled();
});

it('keeps reading moving geometry during animation and responds to inherited visibility and zoom changes',async()=>{
  const view=render(<Scene/>),stage=view.container.querySelector<HTMLElement>('.reader-stage')!,first=view.container.querySelector('[data-native-image="a"]')!.closest('figure')!;
  const size=geometry().slots[0].rect[2]-geometry().slots[0].rect[0];
  await mutations(()=>{stage.dataset.panoramaJumpPhase='arriving';});
  left+=2.25;nextFrame();const before=geometry().slots[0].rect;
  left+=3.25;nextFrame();const after=geometry().slots[0].rect;
  expect(after[0]).toBeGreaterThan(before[0]);expect(after[2]-after[0]).toBe(size);
  await mutations(()=>{first.setAttribute('aria-hidden','true');stage.dataset.readerZoom='1.75';});nextFrame();
  expect(geometry().slots.map((slot:any)=>slot.url)).toEqual(['b']);expect(geometry().zoom).toBe(1.75);
  await mutations(()=>first.removeAttribute('aria-hidden'));nextFrame();expect(geometry().slots.map((slot:any)=>slot.url)).toEqual(['a','b']);
});

it('sends separate half clips while retaining the original native source URL and raster size',async()=>{
  const view=render(<Scene/>),source=view.container.querySelector<HTMLElement>('[data-native-image="a"]')!,crop=document.createElement('div');
  crop.dataset.readerPageCrop='L';crop.getBoundingClientRect=()=>new DOMRect(10,0,50,200);
  await mutations(()=>{source.before(crop);crop.append(source);});nextFrame();
  expect(geometry().slots[0]).toMatchObject({url:'a',rect:[10,0,110,200],clip:[10,0,60,200],half:'L'});
  expect(geometry().expected[0]).toEqual([10,0,60,200]);
  await mutations(()=>{crop.dataset.readerPageCrop='R';left=-39.75;});nextFrame();
  expect(geometry().slots[0]).toMatchObject({url:'a',rect:[-40,0,60,200],clip:[10,0,60,200],half:'R'});
  await mutations(()=>{crop.before(source);crop.remove();});nextFrame();
  expect(geometry().slots[0]).not.toHaveProperty('clip');
});

it('publishes static centred neighbours with padding, excludes controls and disables on zoom or overflow',async()=>{
  function Pager({tall=false}){
    const stage=useRef<HTMLDivElement>(null);
    useNativeReaderSurface(stage,17,true,true,false,{
      enabled:true,pageKey:'book:2',count:1,current:[{url:'a',width:200,height:400}],viewport:{width:460,height:400},mode:tall?'fit-width':'fit-window',
      left:{kind:'native',key:'book:1',index:1,token:1,direction:-1,pages:tall?[{url:'tall',width:400,height:1200}]:[{url:'prev',width:400,height:400,half:'R'}]},
      right:{kind:'native',key:'book:3',index:3,token:3,direction:1,pages:[{url:'one',width:100,height:200},{url:'two',width:100,height:200}]},
    });
    return <div className="reader-layout"><div className="reader-toolbar"/><div className="reader-footer"/>
      <button className="reader-book-switch"/><div ref={stage} className="reader-stage"><span data-native-image="a"/></div></div>;
  }
  styleReads.mockImplementation((node:HTMLElement)=>({opacity:'1',pointerEvents:node.style.pointerEvents,visibility:node.hidden?'hidden':'visible',
    paddingLeft:'10px',paddingTop:'30px',getPropertyValue:()=>''}));
  const {container,rerender}=render(<Pager/>);
  const stage=container.querySelector<HTMLElement>('.reader-stage')!;
  stage.querySelector<HTMLElement>('[data-native-image]')!.getBoundingClientRect=()=>new DOMRect(140.51,30,200,400);
  const controls=container.querySelectorAll<HTMLElement>('.reader-toolbar,.reader-footer,.reader-book-switch');
  controls.forEach((node,i)=>node.getBoundingClientRect=()=>[new DOMRect(0,0,500,60),new DOMRect(0,440,500,60),new DOMRect(460,200,40,100)][i]);
  nextFrame();
  expect(geometry()).toMatchObject({session:17,pageKey:'book:2',nativeSwipe:{enabled:true,safeArea:[0,60,460,440],
    left:{key:'book:1',token:1,slots:[{url:'prev',half:'R',clip:[140,30,340,430],rect:[-60,30,340,430]}]},
    right:{direction:1,slots:[{rect:[40,30,240,430]},{rect:[240,30,440,430],joinPrevious:true}]}}});
  expect(geometry().slots[0].rect).toEqual([140,30,340,430]);
  expect(geometry().expected[0]).toEqual(geometry().slots[0].rect);
  const calls=bridge.notify.mock.calls.length;
  nextFrame();nextFrame();expect(bridge.notify).toHaveBeenCalledTimes(calls);
  await mutations(()=>{controls[0].style.pointerEvents='none';});nextFrame();
  expect(geometry().nativeSwipe.safeArea).toEqual([0,0,460,440]);
  rerender(<Pager tall/>);nextFrame();
  expect(geometry().nativeSwipe.left.slots[0].rect[1]).toBe(30);
  await mutations(()=>controls.forEach(node=>node.hidden=true));nextFrame();
  expect(geometry().nativeSwipe.safeArea).toEqual([0,0,500,500]);
  const modal=document.createElement('div');
  modal.setAttribute('role','dialog');
  await mutations(()=>document.body.append(modal));nextFrame();
  expect(geometry().nativeSwipe.enabled).toBe(false);
  await mutations(()=>modal.remove());nextFrame();
  expect(geometry().nativeSwipe.enabled).toBe(true);
  await mutations(()=>{stage.dataset.readerZoom='2';});nextFrame();
  expect(geometry().nativeSwipe.enabled).toBe(false);
  await mutations(()=>{stage.dataset.readerZoom='1';Object.defineProperty(stage,'scrollWidth',{value:20});});nextFrame();
  expect(geometry().nativeSwipe.enabled).toBe(false);
});

it('ignores offscreen PDF overlays but rejects true spread overflow and scroll offsets',async()=>{
  function Pager({mode}:{mode:'fit-height'|'original'}){
    const stage=useRef<HTMLDivElement>(null);
    const forceRefresh=useNativeReaderSurface(stage,17,true,true,false,{
      enabled:true,pageKey:'pdf:2',pageToken:2,commitAck:7,count:1,viewport:{width:500,height:500},mode,
      left:{kind:'pending',direction:-1,token:1,index:1,key:'pdf:1',pages:[]},
      left2:{kind:'boundary',direction:-1},
      right:{kind:'pending',direction:1,token:3,index:3,key:'pdf:3',missingAt:0,pages:[{url:'pdf4',width:250,height:500}]},
      right2:{kind:'native',direction:1,token:5,index:5,key:'pdf:5',pages:[{url:'pdf5',width:200,height:300}]},
    });
    return <div className="reader-layout"><button onClick={forceRefresh}/>
      <div ref={stage} className="reader-stage">
        <div className="reader-page-spread"><span data-native-image="a"/></div>
        <div className="reader-swipe-preview" aria-hidden="true" style={{visibility:'hidden',transform:'translateX(500px)'}}/>
      </div></div>;
  }
  styleReads.mockImplementation(()=>({opacity:'1',visibility:'visible',getPropertyValue:()=>''}));
  const view=render(<Pager mode="fit-height"/>);
  const stage=view.container.querySelector<HTMLElement>('.reader-stage')!;
  const spread=stage.querySelector<HTMLElement>('.reader-page-spread')!;
  Object.defineProperties(stage,{clientWidth:{value:500},scrollWidth:{value:1000}});
  let width=500;
  Object.defineProperty(spread,'scrollWidth',{get:()=>width});
  nextFrame();
  expect(geometry()).toMatchObject({commitAck:7,nativeSwipe:{enabled:true,pageToken:2,
    left:{kind:'pending',slots:[]},left2:{kind:'boundary'},right:{kind:'pending',slots:[{url:'pdf4'}]},
    right2:{kind:'native',token:5,slots:[{url:'pdf5'}]}}});
  const seq=geometry().sequence;
  act(()=>view.container.querySelector('button')!.click());nextFrame();
  expect(geometry().sequence).toBeGreaterThan(seq);
  for(const mode of ['fit-height','original'] as const){
    view.rerender(<Pager mode={mode}/>);
    width=800;stage.dispatchEvent(new Event('scroll'));nextFrame();
    expect(geometry().nativeSwipe.enabled).toBe(false);
    width=500;stage.scrollLeft=15;stage.dispatchEvent(new Event('scroll'));nextFrame();
    expect(geometry().nativeSwipe.enabled).toBe(false);
    stage.scrollLeft=0;stage.dispatchEvent(new Event('scroll'));nextFrame();
    expect(geometry().nativeSwipe.enabled).toBe(true);
  }
});

it('sends every mounted panorama slot without expanding clipped coverage and disables motion for overlays and jumps',async()=>{
  function Panorama(){
    const stage=useRef<HTMLDivElement>(null);
    useNativeReaderSurface(stage,17,true,true,false,undefined,{enabled:true,vertical:true,rtl:false,anchorKey:'book:vertical:500x500:1',
      bounds:()=>({enabled:true,minDelta:-740,maxDelta:115,syncAck:8})});
    return <div className="reader-layout"><div className="reader-toolbar"/><div ref={stage} className="reader-stage is-panorama">
      <div className="reader-page-spread is-panorama-strip"><span data-native-image="a"/><span data-native-image="offscreen"/></div>
    </div></div>;
  }
  const view=render(<Panorama/>);
  const toolbar=view.container.querySelector<HTMLElement>('.reader-toolbar')!,stage=view.container.querySelector<HTMLElement>('.reader-stage')!;
  toolbar.getBoundingClientRect=()=>new DOMRect(0,0,500,40);
  nextFrame();
  expect(geometry()).toMatchObject({panorama:true,panoramaSyncAck:8,nativePanorama:{enabled:true,safeArea:[0,40,500,500],
    minDelta:-740,maxDelta:115,vertical:true,rtl:false,syncAck:8,strip:[{url:'a',alpha:.5},{url:'offscreen',alpha:.5}]}});
  expect(geometry().slots).toHaveLength(1);expect(geometry().expected).toHaveLength(1);
  const strip=stage.querySelector<HTMLElement>('.is-panorama-strip')!;
  const cold=document.createElement('figure');
  cold.className='reader-page-frame';
  cold.innerHTML='<div class="reader-page-loading"></div>';
  cold.getBoundingClientRect=()=>new DOMRect(10,900,480,650);
  await mutations(()=>strip.append(cold));nextFrame();
  expect(geometry().nativePanorama.missingPages).toEqual([[10,900,490,1550]]);
  expect(geometry().expected).toHaveLength(1);
  await mutations(()=>strip.replaceChildren());nextFrame();
  expect(geometry().nativePanorama.missingPages).toEqual([]);
  expect(geometry().nativePanorama).toMatchObject({enabled:true,strip:[]});
  const pending=document.createElement('figure');
  await mutations(()=>strip.append(pending));nextFrame();
  await mutations(()=>{pending.dataset.panoramaPreview='soft';});nextFrame();
  expect(geometry().nativePanorama.strip).toEqual([]);
  expect(geometry().slots).toEqual([]);
  await mutations(()=>{pending.dataset.nativeImage='clear';});nextFrame();
  expect(geometry().nativePanorama.strip).toMatchObject([{url:'clear'}]);
  expect(geometry().slots).toHaveLength(1);
  for(const attr of ['data-reader-restoring','data-reader-scrubbing','data-panorama-entry-phase','data-panorama-jump-phase']){
    await mutations(()=>stage.setAttribute(attr,'true'));nextFrame();
    expect(geometry().nativePanorama.enabled).toBe(false);
    if(attr==='data-panorama-entry-phase'||attr==='data-panorama-jump-phase'){
      expect(geometry().panoramaTransition).toBe(true);
      expect(geometry().nativePanorama.strip).toEqual([]);
      expect(geometry().slots).toHaveLength(1);
    }else{
      expect(geometry().panoramaTransition).toBeUndefined();
      expect(geometry().nativePanorama.strip).toMatchObject([{url:'clear'}]);
    }
    await mutations(()=>stage.removeAttribute(attr));nextFrame();
    expect(geometry().nativePanorama.enabled).toBe(true);
    expect(geometry().panoramaTransition).toBeUndefined();
    expect(geometry().nativePanorama.strip).toMatchObject([{url:'clear'}]);
  }
  const dialog=document.createElement('dialog');
  await mutations(()=>{dialog.open=true;document.body.append(dialog);});nextFrame();
  expect(geometry().nativePanorama.enabled).toBe(false);
  dialog.remove();
});

it('keeps the logical body key while a native URL is pending',async()=>{
  function Strip(){
    const stage=useRef<HTMLDivElement>(null);
    useNativeReaderSurface(stage,17,true,true,false,undefined,{enabled:true,vertical:false,rtl:false,anchorKey:'book',
      pages:()=>[{index:2,workKey:'p2',kind:'image'}],
      bounds:()=>({enabled:true,minDelta:-500,maxDelta:0,syncAck:0})});
    return <div ref={stage} className="reader-stage is-panorama"><div className="reader-page-spread is-panorama-strip">
      <figure className="reader-page-frame" data-reader-page-index="2" data-native-work-key="p2"><div className="reader-page-loading"/></figure>
    </div></div>;
  }
  const view=render(<Strip/>);nextFrame();
  expect(geometry().nativePanorama).toMatchObject({keyedBodies:true,strip:[{workKey:'p2',url:''}],missingPages:[]});
  await mutations(()=>{view.container.querySelector('figure')!.innerHTML='<span data-native-image="a"/>';});nextFrame();
  expect(geometry().nativePanorama.strip).toMatchObject([{workKey:'p2',url:'a'}]);
});

it('keeps nativePanorama enabled when zoomed and emits cross-axis pan bounds',async()=>{
  function ZoomedPanorama(){
    const stage=useRef<HTMLDivElement>(null);
    useNativeReaderSurface(stage,18,true,true,false,undefined,{enabled:true,vertical:true,rtl:false,anchorKey:'book:vertical:500x500:2',
      bounds:()=>({enabled:true,minDelta:-1400,maxDelta:200,minCross:-250,maxCross:250,syncAck:3})});
    return <div className="reader-layout"><div ref={stage} className="reader-stage is-panorama" data-reader-zoom="2">
      <div className="reader-page-spread is-panorama-strip"><span data-native-image="a"/></div>
    </div></div>;
  }
  render(<ZoomedPanorama/>);
  nextFrame();
  expect(geometry().nativePanorama).toMatchObject({enabled:true,minDelta:-1400,maxDelta:200,minCross:-250,maxCross:250,syncAck:3});
});

it('keeps unknown keyed pages in nativePanorama strip instead of missingPages',async()=>{
  function UnknownStrip(){
    const stage=useRef<HTMLDivElement>(null);
    useNativeReaderSurface(stage,19,true,true,false,undefined,{enabled:true,vertical:true,rtl:false,anchorKey:'book-unknown',
      pages:()=>[{index:5,workKey:'p5',kind:'unknown'}],
      bounds:()=>({enabled:true,minDelta:-500,maxDelta:0,syncAck:0})});
    return <div ref={stage} className="reader-stage is-panorama"><div className="reader-page-spread is-panorama-strip">
      <figure className="reader-page-frame" data-reader-page-index="5" data-native-work-key="p5"><div className="reader-page-loading"/></figure>
    </div></div>;
  }
  render(<UnknownStrip/>);nextFrame();
  expect(geometry().nativePanorama).toMatchObject({keyedBodies:true,strip:[{workKey:'p5',url:''}],missingPages:[]});
});

it('keeps stationary center page snapped and disables seam joining during panorama entry gather',async()=>{
  vi.stubGlobal('devicePixelRatio',2);
  vi.spyOn(window,'getComputedStyle').mockImplementation(node=>({
    columnGap:'0px',rowGap:'0px',opacity:'1',visibility:'visible',
    transform:(node as HTMLElement).style.transform||'none',
    getPropertyValue:()=> '#efefed',
  } as unknown as CSSStyleDeclaration));
  const rects:Record<string,DOMRect>={
    left:new DOMRect(9.35,0,100,200),
    center:new DOMRect(110.25,0,100,200),
    right:new DOMRect(211.15,0,100,200),
  };
  vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(){
    if(this.classList.contains('reader-stage'))return new DOMRect(0,0,500,500);
    const id=this.getAttribute('data-native-image');
    return id&&rects[id]?rects[id]:new DOMRect(0,0,500,500);
  });
  function EntryGather(){
    const stage=useRef<HTMLDivElement>(null);
    useNativeReaderSurface(stage,20,true,true,false,undefined,{enabled:true,vertical:false,rtl:false,anchorKey:'gather',
      bounds:()=>({enabled:true,minDelta:-500,maxDelta:0,syncAck:0})});
    return <div className="reader-layout"><div ref={stage} className="reader-stage is-panorama" data-panorama-entry-phase="arriving">
      <div className="reader-page-spread is-panorama-strip">
        <figure className="reader-page-frame" style={{transform:'translate3d(-0.9px, 0, 0)'}}><span data-native-image="left"/></figure>
        <figure className="reader-page-frame"><span data-native-image="center"/></figure>
        <figure className="reader-page-frame" style={{transform:'translate3d(0.9px, 0, 0)'}}><span data-native-image="right"/></figure>
      </div>
    </div></div>;
  }
  const view=render(<EntryGather/>);
  nextFrame();
  const during=geometry();
  expect(during.panoramaTransition).toBe(true);
  expect(during.nativePanorama.enabled).toBe(false);
  expect(during.nativePanorama.strip).toEqual([]);
  expect(during.slots).toHaveLength(3);
  expect(during.slots[0]).toMatchObject({url:'left',subpixel:true,rect:[9.35,0,109.35,200]});
  expect(during.slots[0].joinPrevious).toBeUndefined();
  expect(during.slots[1]).toMatchObject({url:'center',rect:[110.5,0,210.5,200]});
  expect(during.slots[1].subpixel).toBeUndefined();
  expect(during.slots[1].joinPrevious).toBeUndefined();
  expect(during.slots[2]).toMatchObject({url:'right',subpixel:true,rect:[211.15,0,311.15,200]});
  expect(during.slots[2].joinPrevious).toBeUndefined();

  const stage=view.container.querySelector<HTMLElement>('.reader-stage')!;
  const frames=view.container.querySelectorAll<HTMLElement>('.reader-page-frame');
  await mutations(()=>{
    stage.removeAttribute('data-panorama-entry-phase');
    frames[0].style.transform='';
    frames[2].style.transform='';
    rects.left=new DOMRect(10.25,0,100,200);
    rects.center=new DOMRect(110.25,0,100,200);
    rects.right=new DOMRect(210.25,0,100,200);
  });
  nextFrame();
  const settled=geometry();
  expect(settled.panoramaTransition).toBeUndefined();
  expect(settled.nativePanorama.enabled).toBe(true);
  expect(settled.nativePanorama.strip).toHaveLength(3);
  expect(settled.slots[1].joinPrevious).toBe(true);
  expect(settled.slots[2].joinPrevious).toBe(true);
});

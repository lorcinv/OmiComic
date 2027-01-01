import { fitSpread, rotatedBoundingSize, type PageSize } from "../reader/layout";
import { useCallback, useReducer, useRef, useLayoutEffect, type RefObject } from 'react';
import type { AppSettings } from '../types';
import type { ImageAdjustments } from '../../electron/shared/readerPreferences';
import { androidNotify, hasAndroidRenderer } from './bridge';
import { nativeRasterRectangle } from './readerGeometry';

let geometrySequence=0;

type SwipePage = PageSize & {url:string;half?:'L'|'R'};
type SwipeSide = {kind:'web'} | {kind:'boundary';direction:1|-1} | {
  kind:'native'|'pending';direction:1|-1;token:number;index:number;key:string;
  pages:SwipePage[]; missingAt?:number;
};
type SwipeConfig = {
  pageKey:string;enabled:boolean;count:number;viewport:PageSize;mode:Parameters<typeof fitSpread>[2];
  rotation?:number;nextRotation?:number;panY?:number;
  current?:SwipePage[];left?:SwipeSide;right?:SwipeSide;left2?:SwipeSide;right2?:SwipeSide;
  pendingTarget?:SwipeSide;
  pageToken?:number;commitAck?:number;retainedFor?:string;
};

function roundCssPx(n:number) {
  const dpr=window.devicePixelRatio||1;
  return Math.round(n*dpr)/dpr;
}

function rotatedRectBounds(rect:{left:number;top:number;right:number;bottom:number},pivot:{x:number;y:number},rotation:number) {
  if(Math.abs(rotation)<=0.001)return rect;
  const rad=(rotation*Math.PI)/180,cos=Math.cos(rad),sin=Math.sin(rad);
  const corners=[[rect.left,rect.top],[rect.right,rect.top],[rect.right,rect.bottom],[rect.left,rect.bottom]];
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const [cx,cy] of corners){
    const dx=cx-pivot.x,dy=cy-pivot.y;
    const rx=pivot.x+dx*cos-dy*sin,ry=pivot.y+dx*sin+dy*cos;
    if(rx<minX)minX=rx;
    if(ry<minY)minY=ry;
    if(rx>maxX)maxX=rx;
    if(ry>maxY)maxY=ry;
  }
  return {left:minX,top:minY,right:maxX,bottom:maxY};
}

function restingSlots(pages:SwipePage[],config:SwipeConfig,x:number,y:number,rotation=0) {
  const sizes=fitSpread(pages.map(p=>({width:p.half?p.width/2:p.width,height:p.height})),config.viewport,config.mode,rotation);
  const dpr=window.devicePixelRatio||1;
  const spreadWidth=sizes.reduce((sum,size)=>sum+size.width,0);
  const spreadHeight=Math.max(0,...sizes.map(size=>size.height));
  const rotated=Math.abs(rotation)>0.001;
  let left=x+(rotated?(config.viewport.width-spreadWidth)/2:Math.max(0,(config.viewport.width-spreadWidth)/2));
  const spreadTop=y+(rotated?(config.viewport.height-spreadHeight)/2:Math.max(0,(config.viewport.height-spreadHeight)/2));
  return pages.map(({url,half},i)=>{
    const {width,height}=sizes[i];
    const top=spreadTop+(spreadHeight-height)/2;
    const clip=half?nativeRasterRectangle({left,top,width,height},dpr):undefined;
    const rect=nativeRasterRectangle({left:half==='R'?left-width:left,top,width:half?2*width:width,height},dpr);
    left+=width;
    return {url,rect,clip,half,joinPrevious:i>0&&!half&&!pages[i-1].half||undefined};
  });
}

function restingSide(side:SwipeSide|undefined,config:SwipeConfig,x:number,y:number) {
  if(side?.kind!=='native'&&side?.kind!=='pending')return side;
  const {pages,missingAt,...target}=side;
  if(!pages.length)return side.kind==='pending'?{...target,slots:[]}:{kind:'web'};
  const rotation=config.nextRotation??0;
  const rotationPivot=[roundCssPx(x+config.viewport.width/2),roundCssPx(y+config.viewport.height/2)];
  // Reserve the other half of an incomplete pair until its true size arrives.
  if(missingAt!==undefined&&pages.length===1){
    const pair=restingSlots([pages[0],pages[0]],config,x,y,rotation);
    return {...target,rotation,rotationPivot,slots:[pair[1-missingAt]]};
  }
  return {...target,rotation,rotationPivot,slots:restingSlots(pages,config,x,y,rotation)};
}

type PanoramaConfig = {
  pages?:()=>Array<{index:number;workKey:string;kind:string;half?:string}>;
  enabled:boolean;vertical:boolean;rtl:boolean;anchorKey:string;gestureArea?:{current:number[]|undefined};
  bounds:()=>{minDelta:number;maxDelta:number;minCross?:number;maxCross?:number;syncAck:number;enabled:boolean};
};
type ZoomPanConfig = {
  enabled:boolean;anchorKey:string;
  bounds:()=>{minDx:number;maxDx:number;minDy:number;maxDy:number;syncAck:number;enabled:boolean};
};
const dialogSelector='dialog[open],[role="dialog"]:not([aria-hidden="true"]):not([hidden])';
function safeArea(scene:Element|null|undefined,clip:DOMRect,styleFor:(node:Element)=>CSSStyleDeclaration,
  rectFor:(node:Element)=>DOMRect,vertical=false){
  let {left,top,right,bottom}=clip;
  scene?.querySelectorAll('.reader-toolbar,.reader-footer,.mobile-reader-previews,.reader-book-switch').forEach(node=>{
    const style=styleFor(node),r=rectFor(node);
    if(style.pointerEvents==='none'||style.visibility==='hidden'||style.display==='none'||style.opacity==='0'||!r.width||!r.height
      ||r.right<=left||r.left>=right||r.bottom<=top||r.top>=bottom)return;
    if(node.matches('.reader-toolbar'))top=Math.max(top,r.bottom);
    else if(!node.matches('.reader-book-switch'))bottom=Math.min(bottom,r.top);
    else if(vertical) { if(r.top+r.bottom<top+bottom)top=Math.max(top,r.bottom);else bottom=Math.min(bottom,r.top); }
    else if(r.left+r.right<left+right)left=Math.max(left,r.right);
    else right=Math.min(right,r.left);
  });
  return [left,top,right,bottom];
}

// Fit before zooming, then anchor the incoming spread to the physical edge.
// The same translation is committed back to React at landing.
function zoomSide(side:SwipeSide|undefined,config:SwipeConfig,clip:DOMRect,x:number,y:number,zoom:number,sign:number){
  if(side?.kind!=='native'||!side.pages.length)return undefined;
  const {pages,...target}=side;
  const sizes=fitSpread(pages.map(p=>({width:p.half?p.width/2:p.width,height:p.height})),config.viewport,config.mode);
  const w=sizes.reduce((sum,s)=>sum+s.width,0),h=Math.max(...sizes.map(s=>s.height));
  const cx=x+Math.max(w,config.viewport.width)/2,cy=y+Math.max(h,config.viewport.height)/2;
  const shiftX=cx-clip.left-clip.width/2,shiftY=cy-clip.top-clip.height/2;
  const edgeX=(w*zoom-clip.width)/2,edgeY=(h*zoom-clip.height)/2;
  const panX=sign>0?Math.max(0,edgeX-shiftX):Math.min(0,-edgeX-shiftX);
  const minY=Math.min(0,-edgeY-shiftY),maxY=Math.max(0,edgeY-shiftY);
  const panY=Math.max(minY,Math.min(maxY,config.panY??0));
  let left=cx+panX-w*zoom/2;
  const slots=pages.map(({url,half},i)=>{
    const width=sizes[i].width*zoom,height=sizes[i].height*zoom,top=cy+panY-height/2;
    const dpr=window.devicePixelRatio||1;
    const rect=nativeRasterRectangle({left:half==='R'?left-width:left,top,width:half?2*width:width,height},dpr);
    const crop=half?nativeRasterRectangle({left,top,width,height},dpr):undefined;
    left+=width;
    return {url,rect,clip:crop,half,joinPrevious:i>0&&!half&&!pages[i-1].half||undefined};
  });
  return {...target,slots,zoom,panX,panY,minY,maxY,sourceY:config.panY??0};
}

function swipeGeometry(config:SwipeConfig, stage:HTMLElement, scene:Element|null|undefined, clip:DOMRect,
  styleFor:(node:Element)=>CSSStyleDeclaration, rectFor:(node:Element)=>DOMRect, complete:boolean,
  slots:{url:string;rect:number[];clip?:number[];joinPrevious?:boolean}[]) {
  if(!config.enabled)return {enabled:false};
  const rotation=config.rotation??0;
  const rotated=Math.abs(rotation)>0.001;
  // Translated preview siblings can double the stage scroll extent.
  const spread=stage.querySelector<HTMLElement>('.reader-page-spread');
  const spreadRect=spread?rectFor(spread):null;
  const pivot=spreadRect
    ?{x:spreadRect.left+spreadRect.width/2,y:spreadRect.top+spreadRect.height/2}
    :{x:clip.left+clip.width/2,y:clip.top+clip.height/2};
  const hidden=spread?.querySelector('[aria-hidden="true"],.reader-swipe-preview');
  const width=spread?Math.max(hidden?0:spread.scrollWidth,spreadRect!.width):stage.scrollWidth;
  const fitsWidth=rotated
    ?(!spreadRect||rotatedBoundingSize(spreadRect,rotation).width<=stage.clientWidth+1.5)
    :width<=stage.clientWidth+1;
  const inside=!spread||slots.every(slot=>{
    const bounds=slot.clip??slot.rect;
    if(rotated){
      const rb=rotatedRectBounds({left:bounds[0],top:bounds[1],right:bounds[2],bottom:bounds[3]},pivot,rotation);
      return rb.left>=clip.left-1&&rb.right<=clip.right+1;
    }
    return bounds[0]>=clip.left-1&&bounds[2]<=clip.right+1;
  });
  const enabled=config.enabled&&complete&&inside&&stage.scrollLeft===0&&fitsWidth
    &&!stage.hasAttribute('data-reader-restoring')&&!stage.classList.contains('is-panorama')
    &&(Number(stage.dataset.readerZoom)||1)<=1.001
    &&![...document.querySelectorAll(dialogSelector)]
      .some(node=>styleFor(node).visibility!=='hidden'&&styleFor(node).display!=='none'&&rectFor(node).width>0);
  if(!enabled)return {enabled:false};
  const style=styleFor(stage);
  const x=clip.left+stage.clientLeft+(parseFloat(style.paddingLeft)||0);
  const y=clip.top+stage.clientTop+(parseFloat(style.paddingTop)||0);
  // Use the same resting geometry on both sides of a handoff. Blink rounds
  // layout to 1/64 CSS px, which can cross a device-pixel rounding threshold.
  // Keep actual DOM geometry for overflow, transforms and deliberate gaps.
  if(config.current?.length===slots.length){
    const resting=restingSlots(config.current,config,x,y,rotation);
    const near=(a:number[],b:number[])=>a.length===b.length&&a.every((edge,i)=>Math.abs(edge-b[i])<=1.01/(window.devicePixelRatio||1));
    if(slots.every((slot,i)=>slot.url===resting[i].url&&slot.joinPrevious===resting[i].joinPrevious
      &&near(slot.rect,resting[i].rect)&&near(slot.clip??[],resting[i].clip??[]))){
      slots.forEach((slot,i)=>{
        Object.assign(slot.rect,resting[i].rect);
        if(slot.clip)Object.assign(slot.clip,resting[i].clip);
      });
    }
  }
  return {enabled:true,pageToken:config.pageToken,safeArea:safeArea(scene,clip,styleFor,rectFor),
    left2:restingSide(config.left2,config,x,y),right2:restingSide(config.right2,config,x,y),
    left:restingSide(config.left,config,x,y),right:restingSide(config.right,config,x,y)};
}

export function useNativeReaderSession(session:number, enabled:boolean, active:boolean, settings:Pick<AppSettings,'readerMemoryCacheSizeMb'|'readerImageLoadConcurrency'>, effects:ImageAdjustments) {
  useLayoutEffect(()=>{
    if(!hasAndroidRenderer())return;
    const configure=()=>{
      if(enabled&&active)document.documentElement.dataset.nativeReader='on';
      else delete document.documentElement.dataset.nativeReader;
      androidNotify('readerConfigure',{session,reading:active,active:enabled&&active,memoryMb:settings.readerMemoryCacheSizeMb,concurrency:settings.readerImageLoadConcurrency,effects,background:getComputedStyle(document.documentElement).getPropertyValue('--阅读背景').trim()});
    };
    configure();
    const observer=new MutationObserver(configure);observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-color-theme']});
    return()=>observer.disconnect();
  },[session,enabled,active,settings.readerMemoryCacheSizeMb,settings.readerImageLoadConcurrency,effects]);
  useLayoutEffect(()=>{
    if(!hasAndroidRenderer())return;
    return()=>{delete document.documentElement.dataset.nativeReader;androidNotify('readerConfigure',{session,reading:false,active:false});};
  },[session]);
}

export default function useNativeReaderSurface(stage:RefObject<HTMLDivElement>, session:number, enabled:boolean, active:boolean, previewsOpen=false, swipe?:SwipeConfig, panorama?:PanoramaConfig, zoomPan?:ZoomPanConfig) {
  const swipeRef=useRef(swipe),refresh=useRef<()=>void>();
  // Batch the forced paint with navigation. An RAF before React commits must
  // never acknowledge a new token with the previous page's geometry.
  const [revision,forceRefresh]=useReducer((value:number)=>value+1,0);
  const force=useRef<()=>void>();
  const panoramaRef=useRef(panorama);
  const zoomPanRef=useRef(zoomPan);
  const hasSwipe=!!swipe,swipeKey=swipe?.enabled===false
    ? swipe.pageKey+':off:'+swipe.commitAck+':'+swipe.retainedFor+':'+(swipe.rotation??0) : JSON.stringify(swipe);
  // A pending half may become ready without changing pageKey or commitAck.
  const pendingKey=swipe?.pendingTarget && JSON.stringify([swipe.pendingTarget,swipe.viewport,swipe.mode,swipe.nextRotation??0]);
  useLayoutEffect(()=>{swipeRef.current=swipe;panoramaRef.current=panorama;zoomPanRef.current=zoomPan;refresh.current?.();},[swipeKey,pendingKey,panorama,zoomPan]);
  useLayoutEffect(()=>{force.current?.();},[revision]);
  useLayoutEffect(()=>{
    if(!enabled||!active)return;
    let frame=0,last='',dirty=true,settleFrames=2,lastZoomAnimToken='';
    const element=stage.current;
    const scene=element?.closest('.reader-layout') ?? element?.parentElement;
    const mark=()=>{dirty=true;settleFrames=2;};
    refresh.current=mark;
    force.current=()=>{last='';dirty=true;if(!element?.classList.contains('is-panorama'))settleFrames=2;};
    const resize=new ResizeObserver(mark);
    const resizeSelector='.reader-page-spread,[data-native-image]';
    let observed=new Set<Element>();
    const observeLayout=()=>{
      if(!element)return;
      const next=new Set<Element>([element,...element.querySelectorAll<HTMLElement>(resizeSelector)]);
      for(const node of observed)if(!next.has(node))resize.unobserve(node);
      for(const node of next)if(!observed.has(node))resize.observe(node);
      observed=next;
    };
    const observer=new MutationObserver(records=>{
      if(records.every(record=>{
        const target=record.target instanceof Element?record.target:record.target.parentElement;
        if(!target)return false;
        if(record.type==='attributes'&&record.attributeName==='style'
          &&Boolean(target.closest('.reader-progress-rail,.reader-progress-track,.reader-progress-fill,.reader-progress-thumb,.reader-footer-status,.reader-page-counter'))
          &&!target.matches('.reader-footer,.reader-toolbar'))return true;
        if((record.type==='characterData'||record.type==='childList')
          &&Boolean(target.closest('.mobile-reader-current,.reader-page-counter,.reader-progress-label')))return true;
        return false;
      }))return;
      mark();
      const changed=records.some(record=>{
        if(record.type==='attributes')return record.attributeName==='data-native-image';
        if(record.type!=='childList'||!element?.contains(record.target))return false;
        return [...record.addedNodes,...record.removedNodes].some(node=>node instanceof Element&&(node.matches(resizeSelector)||!!node.querySelector(resizeSelector)));
      });
      const entryStarted=records.some(record=>
        record.type==='attributes'&&record.attributeName==='data-panorama-entry-phase'&&element?.hasAttribute('data-panorama-entry-phase'));
      if(changed){
        observeLayout();
        if(!element?.classList.contains('is-panorama')||entryStarted)sendFrame();
      }else if(entryStarted){
        sendFrame();
      }
    });
    if(scene)observer.observe(scene,{attributes:true,childList:true,subtree:true,attributeFilter:['style','class','hidden','aria-hidden','width','height','data-native-image','data-native-preview','data-native-work-key','data-reader-page-crop','data-reader-zoom','data-reader-zoom-anim','data-reader-rotation','data-reader-restoring','data-reader-scrubbing','data-reader-scrub-target','data-reader-entry-pending','data-viewport-ready','data-panorama-jump-phase','data-panorama-entry-phase','data-panorama-jump-direction','data-panorama-transition-role','data-swipe-active','data-mobile-swiping']});
    const overlays=new MutationObserver(records=>{
      if(records.some(record=>record.target===document.body||
        [...record.addedNodes,...record.removedNodes,record.target].some(node=>node instanceof Element&&node.matches('dialog,[role="dialog"]'))))mark();
    });
    overlays.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','aria-hidden','role']});
    observeLayout();
    element?.addEventListener('scroll',mark);window.addEventListener('resize',mark);window.visualViewport?.addEventListener('resize',mark);
    scene?.addEventListener('scroll',mark,true);
    // CSS layout uses fractions of a physical pixel. Replaying alternating
    // fractions in a separate Canvas made fine line art shimmer while idle.
    const rectangle=(r:DOMRect)=>[r.left,r.top,r.right,r.bottom].map(n=>Math.round(n*(window.devicePixelRatio||1))/(window.devicePixelRatio||1));
    const sendFrame=()=>{
      if(element&&(dirty||settleFrames>0||element.hasAttribute('data-panorama-jump-phase')||element.hasAttribute('data-panorama-entry-phase'))){
        dirty=false;
        if(settleFrames>0)settleFrames--;
        const clip=element.getBoundingClientRect();
        // Read each ancestor style/rectangle once per frame. Several pages in
        // a spread share ancestors; these caches never cross animation frames.
        const styles=new Map<Element,CSSStyleDeclaration>(),rects=new Map<Element,DOMRect>([[element,clip]]);
        const styleFor=(node:Element)=>{let value=styles.get(node);if(!value){value=getComputedStyle(node);styles.set(node,value);}return value;};
        const rectFor=(node:Element)=>{let value=rects.get(node);if(!value){value=node.getBoundingClientRect();rects.set(node,value);}return value;};
        const modal=scene?.querySelector('.mobile-sheet-overlay,.reader-tool-panel') || document.querySelector(dialogSelector);
        const zoom=Number(element.dataset.readerZoom)||1;
        const stripRectByNode=new Map<HTMLElement,{rect:number[];joinPrevious?:boolean;prevNode?:HTMLElement}>();
        let nativePanorama;
        const missingPages:number[][]=[];
        const panoramaTransition=element.classList.contains('is-panorama')
          &&(element.hasAttribute('data-panorama-entry-phase')||element.hasAttribute('data-panorama-jump-phase'));
        if(panoramaRef.current&&element.classList.contains('is-panorama')){
          const {enabled,vertical,rtl,anchorKey,bounds,gestureArea}=panoramaRef.current;
          const state=bounds();
          if(panoramaTransition){
            nativePanorama={...state,vertical,rtl,anchorKey,strip:[],missingPages:[],
              safeArea:safeArea(scene,clip,styleFor,rectFor,vertical),enabled:false};
            if(gestureArea)gestureArea.current=undefined;
          }else{
          const dpr=window.devicePixelRatio||1;
          type StripItem={node?:HTMLElement;workKey?:string;url:string;r:DOMRect;rect:number[];alpha:number;cropRect?:number[];half?:string;joinPrevious?:boolean;prevNode?:HTMLElement};
          const readyItems:StripItem[]=[];
          for(const node of element.querySelectorAll<HTMLElement>('.reader-page-spread.is-panorama-strip [data-native-image]')){
            const r=rectFor(node);
            if(r.width<=0||r.height<=0||styleFor(node).visibility==='hidden')continue;
            let alpha=1;
            for(let parent:HTMLElement|null=node;parent&&parent!==element;parent=parent.parentElement)alpha*=Number(styleFor(parent).opacity||1);
            const crop=node.closest<HTMLElement>('[data-reader-page-crop]');
            readyItems.push({node,url:node.dataset.nativeImage!,r,rect:nativeRasterRectangle(r,dpr),alpha,
              ...(crop?{cropRect:nativeRasterRectangle(rectFor(crop),dpr),half:crop.dataset.readerPageCrop}:{})});
          }
          const pages=panoramaRef.current.pages?.();
          let webOwned=false;
          const orderedItems:StripItem[]=[];
          if(pages){
            const frames=new Map<number,HTMLElement>();
            for(const frame of element.querySelectorAll<HTMLElement>('.is-panorama-strip [data-reader-page-index]'))
              frames.set(Number(frame.dataset.readerPageIndex),frame);
            const readyByFrame=new Map(readyItems.map(entry=>[entry.node!.closest('[data-reader-page-index]'),entry]));
            for(const page of pages){
              const frame=frames.get(page.index);
              if(!frame || styleFor(frame).visibility==='hidden')continue;
              // One gesture owner for a mixed strip. Do not clamp forever at
              // the boundary of a Web-only animation or a retry control.
              if(page.kind==='web'||page.kind==='error'){webOwned=true;continue;}
              const body=readyByFrame.get(frame);
              if(body){orderedItems.push({...body,workKey:page.workKey});continue;}
              if((page.kind!=='image'&&page.kind!=='unknown')||page.half||!page.workKey)continue;
              const box=rectFor(frame);
              if(box.width>0&&box.height>0)orderedItems.push({workKey:page.workKey,url:'',r:box,rect:nativeRasterRectangle(box,dpr),alpha:1});
            }
          }else{
            orderedItems.push(...readyItems);
          }
          if(orderedItems.length>1){
            const center=vertical?clip.top+clip.height/2:clip.left+clip.width/2;
            let anchorIdx=0,bestDist=Infinity;
            for(let i=0;i<orderedItems.length;i++){
              const r=orderedItems[i].r;
              const d=Math.abs((vertical?r.top+r.height/2:r.left+r.width/2)-center);
              if(d<bestDist){bestDist=d;anchorIdx=i;}
            }
            for(let i=anchorIdx+1;i<orderedItems.length;i++){
              const prev=orderedItems[i-1],curr=orderedItems[i];
              if(prev.cropRect||curr.cropRect)continue;
              if(vertical){
                if(Math.abs(curr.r.top-prev.r.bottom)<=1.5&&Math.abs(curr.r.left-prev.r.left)<=1.5){
                  const edge=prev.rect[3];curr.rect[3]+=edge-curr.rect[1];curr.rect[1]=edge;
                }
              }else{
                if(Math.abs(curr.r.left-prev.r.right)<=1.5&&Math.abs(curr.r.top-prev.r.top)<=1.5){
                  const edge=prev.rect[2];curr.rect[2]+=edge-curr.rect[0];curr.rect[0]=edge;
                }else if(Math.abs(prev.r.left-curr.r.right)<=1.5&&Math.abs(curr.r.top-prev.r.top)<=1.5){
                  const edge=prev.rect[0];curr.rect[0]+=edge-curr.rect[2];curr.rect[2]=edge;
                }
              }
            }
            for(let i=anchorIdx-1;i>=0;i--){
              const curr=orderedItems[i],next=orderedItems[i+1];
              if(curr.cropRect||next.cropRect)continue;
              if(vertical){
                if(Math.abs(curr.r.bottom-next.r.top)<=1.5&&Math.abs(curr.r.left-next.r.left)<=1.5){
                  const edge=next.rect[1];curr.rect[1]+=edge-curr.rect[3];curr.rect[3]=edge;
                }
              }else{
                if(Math.abs(curr.r.right-next.r.left)<=1.5&&Math.abs(curr.r.top-next.r.top)<=1.5){
                  const edge=next.rect[0];curr.rect[0]+=edge-curr.rect[2];curr.rect[2]=edge;
                }else if(Math.abs(curr.r.left-next.r.right)<=1.5&&Math.abs(curr.r.top-next.r.top)<=1.5){
                  const edge=next.rect[2];curr.rect[2]+=edge-curr.rect[0];curr.rect[0]=edge;
                }
              }
            }
            for(let i=1;i<orderedItems.length;i++){
              const prev=orderedItems[i-1],curr=orderedItems[i];
              if(prev.node&&curr.node&&!prev.cropRect&&!curr.cropRect&&(vertical
                ?(Math.abs(curr.r.top-prev.r.bottom)<=1.5&&Math.abs(curr.r.left-prev.r.left)<=1.5)
                :((Math.abs(curr.r.left-prev.r.right)<=1.5||Math.abs(prev.r.left-curr.r.right)<=1.5)&&Math.abs(curr.r.top-prev.r.top)<=1.5))){
                curr.joinPrevious=true;
                curr.prevNode=prev.node;
              }
            }
          }
          const strip:Array<{workKey?:string;url:string;rect:number[];alpha:number;clip?:number[];half?:string;joinPrevious?:boolean}>=[];
          for(const entry of orderedItems){
            if(entry.node)stripRectByNode.set(entry.node,{rect:entry.rect,joinPrevious:entry.joinPrevious,prevNode:entry.prevNode});
            strip.push({...(entry.workKey?{workKey:entry.workKey}:{}),url:entry.url,rect:entry.rect,alpha:entry.alpha,...(entry.cropRect?{clip:entry.cropRect,half:entry.half}:{}),...(entry.joinPrevious?{joinPrevious:true}:{})});
          }
          nativePanorama={...state,...(pages?{keyedBodies:true,pages}:{}),vertical,rtl,anchorKey,strip,missingPages,safeArea:safeArea(scene,clip,styleFor,rectFor,vertical),
            enabled:!webOwned&&enabled&&state.enabled&&!!element.querySelector('.reader-page-spread.is-panorama-strip')&&!modal&&!previewsOpen
              &&!element.matches('[data-reader-restoring],[data-reader-scrubbing],[data-panorama-jump-phase],[data-panorama-entry-phase]')};
          if(gestureArea)gestureArea.current=nativePanorama.enabled?nativePanorama.safeArea:undefined;
          }
        }
        const scrubTarget=element.dataset.readerScrubTarget;
        const slots:Array<{url:string;rect:number[];alpha:number;clip?:number[];half?:string;target?:boolean;anchor?:number[];joinPrevious?:boolean;joinAxis?:'x'|'y';subpixel?:boolean}>=[];
        const describedStrip=nativePanorama?.keyedBodies ? nativePanorama.strip : undefined;
        const reportMissingPages=nativePanorama?.enabled;
        const expected:number[][]=[];
        const rotation=element.classList.contains('is-panorama')?0:(Number(element.dataset.readerRotation)||0);
        const rotated=Math.abs(rotation)>0.001;
        const verticalStrip=element.classList.contains('is-panorama')&&element.classList.contains('is-flow-vertical');
        const spreadNode=element.querySelector<HTMLElement>('.reader-page-spread');
        const spreadBox=spreadNode?rectFor(spreadNode):null;
        const pivot=spreadBox
          ?{x:spreadBox.left+spreadBox.width/2,y:spreadBox.top+spreadBox.height/2}
          :{x:clip.left+clip.width/2,y:clip.top+clip.height/2};
        const visible=new Set<string>();
        const nodes=element.querySelectorAll<HTMLElement>('[data-native-image]');
        let previousPage:HTMLElement|undefined;
        let previousVisible=false;
        const groupSelector='.reader-page-spread.is-double-page,.reader-page-spread.is-panorama-strip,.reader-swipe-group';
        for(const node of nodes){
          const r=rectFor(node);
          if(!rotated&&r.width>0&&r.height>0&&(verticalStrip?(r.bottom<=clip.top&&r.right>clip.left&&r.left<clip.right):(r.right<=clip.left&&r.bottom>clip.top&&r.top<clip.bottom))){
            previousPage=node.closest('[data-reader-page-crop],[aria-hidden="true"]')?undefined:node;
            previousVisible=false;
            continue;
          }
          const vr=rotated?rotatedRectBounds(r,pivot,rotation):r;
          if(r.width<=0||r.height<=0||vr.right<=clip.left||vr.left>=clip.right||vr.bottom<=clip.top||vr.top>=clip.bottom){
            if(rotated&&r.width>0&&r.height>0){
              previousPage=node.closest('[data-reader-page-crop],[aria-hidden="true"]')?undefined:node;
              previousVisible=false;
            }
            continue;
          }
          if(node.closest('.reader-page-frame[aria-hidden="true"],.reader-swipe-preview[data-swipe-active="false"]')||styleFor(node).visibility==='hidden')continue;
          let alpha=1;
          for(let parent:HTMLElement|null=node;parent&&parent!==element;parent=parent.parentElement)alpha*=Number(styleFor(parent).opacity);
          if(alpha>0){
            const crop=node.closest<HTMLElement>('[data-reader-page-crop]');
            const stripEntry=stripRectByNode.get(node);
            if(stripEntry&&!crop){
              const rect=[...stripEntry.rect];
              const joinPrevious=Boolean(previousVisible&&stripEntry.joinPrevious&&previousPage===stripEntry.prevNode);
              previousPage=node;
              previousVisible=true;
              const key=node.closest<HTMLElement>('[data-native-work-key]')?.dataset.nativeWorkKey;
              slots.push({url:node.dataset.nativeImage!,rect,alpha,...(joinPrevious?{joinPrevious:true,joinAxis:(verticalStrip?'y':'x') as 'x'|'y'}:{}),...(scrubTarget && key===scrubTarget ? {target:true} : {})});
              expected.push(rect);
              if(key)visible.add(key);
              continue;
            }
            const pageFrame=node.closest<HTMLElement>('.reader-page-frame');
            const subpixel=Boolean(panoramaTransition&&!crop&&pageFrame&&styleFor(pageFrame).transform!=='none');
            const rect=subpixel?[r.left,r.top,r.right,r.bottom]:nativeRasterRectangle(r,window.devicePixelRatio||1);
            const cropRect=crop?nativeRasterRectangle(rectFor(crop),window.devicePixelRatio||1):undefined;
            // Keep adjacent spread and panorama pages joined at the exact physical edge.
            const group=node.closest(groupSelector);
            const previousGroup=previousPage?.closest(groupSelector);
            const verticalTouch=Boolean(!panoramaTransition&&verticalStrip&&previousPage&&!crop&&group&&previousGroup===group
              &&(parseFloat(styleFor(group).rowGap)||0)<=.5&&Math.abs(rectFor(previousPage).bottom-r.top)<=1.5);
            const horizontalTouch=Boolean(!panoramaTransition&&!verticalStrip&&previousPage&&!crop&&group&&previousGroup===group
              &&(parseFloat(styleFor(group).columnGap)||0)<=.5&&Math.abs(rectFor(previousPage).right-r.left)<=1.5);
            const adjacent=verticalTouch||horizontalTouch;
            const joinPrevious=adjacent&&previousVisible;
            const joinAxis: 'x'|'y'|undefined = adjacent?(verticalTouch?'y':'x'):undefined;
            const anchor=adjacent&&!previousVisible?nativeRasterRectangle(rectFor(previousPage!),window.devicePixelRatio||1):undefined;
            if(adjacent){
              const prevRect=anchor??slots[slots.length-1].rect;
              if(verticalTouch){
                const edge=prevRect[3];
                rect[3]+=edge-rect[1];
                rect[1]=edge;
              }else{
                const edge=prevRect[2];
                rect[2]+=edge-rect[0];
                rect[0]=edge;
              }
            }
            previousPage=crop?undefined:node;
            previousVisible=true;
            const key=node.closest<HTMLElement>('[data-native-work-key]')?.dataset.nativeWorkKey;
            slots.push({url:node.dataset.nativeImage!,rect,alpha,anchor,joinPrevious:joinPrevious||undefined,...(joinAxis?{joinAxis}:{}),...(cropRect?{clip:cropRect,half:crop!.dataset.readerPageCrop}:{}),...(subpixel?{subpixel:true}:{}),
              ...(scrubTarget && key===scrubTarget ? {target:true} : {})});
            expected.push(cropRect??rect);
            if(key)visible.add(key);
          }
        }
        // Unprepared figures have no native URL yet. Their visible geometry
        // still belongs to this frame; omitting it used to commit a blank edge.
        element.querySelectorAll<HTMLElement>('.reader-page-loading').forEach(node=>{
          const page=node.closest<HTMLElement>('.reader-page-frame');if(!page||page.closest('.reader-panorama-jump-ghost'))return;
          const r=rectFor(page),vr=rotated?rotatedRectBounds(r,pivot,rotation):r;
          if(r.width<=0||r.height<=0||styleFor(page).visibility==='hidden')return;
          const bounds=nativeRasterRectangle(r,window.devicePixelRatio||1);
          if(reportMissingPages&&!describedStrip?.some(slot=>slot.workKey && slot.workKey===page.dataset.nativeWorkKey))missingPages.push(bounds);
          if(vr.right>clip.left&&vr.left<clip.right&&vr.bottom>clip.top&&vr.top<clip.bottom){expected.push(bounds);if(page.dataset.nativeWorkKey)visible.add(page.dataset.nativeWorkKey);}
        });
        const previews:Array<{url:string;rect:number[];clip:number[]}>=[];
        if(previewsOpen)scene?.querySelectorAll<HTMLElement>('[data-native-preview]').forEach(node=>{
          const r=rectFor(node),railNode=node.closest('.mobile-reader-filmstrip'),rail=railNode?rectFor(railNode):undefined;
          if(!rail||r.width<=0||r.height<=0)return;
          const left=Math.max(r.left,rail.left),right=Math.min(r.right,rail.right),top=Math.max(r.top,rail.top),bottom=Math.min(r.bottom,rail.bottom);
          if(right<=left||bottom<=top)return;
          // A sheet, settings panel or dismiss shield must cover the native
          // preview exactly as it covers the rest of the reader's web UI.
          if(modal){
            const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2);
            if(!hit||!(node.contains(hit)||hit===node.closest('button')))return;
          }
          previews.push({url:node.dataset.nativePreview!,rect:nativeRasterRectangle(r,window.devicePixelRatio||1),clip:rectangle(new DOMRect(left,top,right-left,bottom-top))});
        });
        const config=swipeRef.current;
        const nativeSwipe=config?swipeGeometry(config,element,scene,clip,styleFor,rectFor,
          slots.length===config.count&&slots.length===expected.length&&slots.every(slot=>slot.alpha===1),slots):undefined;
        let pendingSlots;
        if(config?.retainedFor&&config.pendingTarget){
          const style=styleFor(element);
          const side=restingSide(config.pendingTarget,config,clip.left+element.clientLeft+(parseFloat(style.paddingLeft)||0),
            clip.top+element.clientTop+(parseFloat(style.paddingTop)||0));
          if(side&&'slots' in side)pendingSlots=side.slots;
        }
        let nativeZoomPan;
        if(zoomPanRef.current&&!element.classList.contains('is-panorama')&&zoom>1.001){
          const {enabled:zpEnabled,anchorKey,bounds}=zoomPanRef.current;
          const state=bounds();
          nativeZoomPan={...state,anchorKey,safeArea:safeArea(scene,clip,styleFor,rectFor),
            enabled:zpEnabled&&state.enabled&&!modal&&!previewsOpen&&slots.length>0&&expected.length===slots.length
              &&!element.hasAttribute('data-reader-restoring')&&!element.hasAttribute('data-reader-scrubbing')
              &&element.dataset.mobileSwiping!=='true'};
        }
        const zoomAnimToken=element.dataset.readerZoomAnim??'';
        let zoomAnim:{id:number;duration:number;restoring:boolean}|undefined;
        if(zoomAnimToken&&zoomAnimToken!==lastZoomAnimToken){
          const parts=zoomAnimToken.split(':');
          const id=Number(parts[0]),duration=Number(parts[1]),restoring=parts[2]==='1';
          if(Number.isSafeInteger(id)&&id>0&&Number.isFinite(duration)&&duration>0)zoomAnim={id,duration,restoring};
        }
        if(nativeZoomPan?.enabled&&config?.enabled&&!rotated){
          const style=styleFor(element);
          const x=clip.left+element.clientLeft+(parseFloat(style.paddingLeft)||0)-element.scrollLeft;
          const y=clip.top+element.clientTop+(parseFloat(style.paddingTop)||0)-element.scrollTop;
          Object.assign(nativeZoomPan,{turn:{pageToken:config.pageToken,safeArea:nativeZoomPan.safeArea,
            left:zoomSide(config.left,config,clip,x,y,zoom,-1),
            right:zoomSide(config.right,config,clip,x,y,zoom,1)}});
        }
        const message={session,pendingSlots,nativePanorama,panoramaSyncAck:nativePanorama?.syncAck,panoramaTransition:panoramaTransition||undefined,nativeZoomPan,zoomPanSyncAck:nativeZoomPan?.syncAck,zoomAnim,commitAck:config?.commitAck??0,retainedFor:config?.retainedFor,pageKey:config?.pageKey,nativeSwipe,viewportWidth:window.innerWidth,clip:rectangle(clip),rotation,rotationPivot:[roundCssPx(pivot.x),roundCssPx(pivot.y)],slots,expected,visible:[...visible],previews,nativeExpected:expected.length>0,loading:expected.length>slots.length,panorama:element.classList.contains('is-panorama'),panoramaVertical:verticalStrip,scrubbing:element.hasAttribute('data-reader-scrubbing'),zoom,restoring:element.hasAttribute('data-reader-restoring')};
        const key=JSON.stringify(message);if(key!==last){last=key;if(zoomAnimToken&&zoomAnim)lastZoomAnimToken=zoomAnimToken;androidNotify('readerFrame',{...message,sequence:++geometrySequence});}
      }
    };
    const paint=()=>{
      sendFrame();
      frame=requestAnimationFrame(paint);
    };
    paint();
    return()=>{if(panoramaRef.current?.gestureArea)panoramaRef.current.gestureArea.current=undefined;force.current=undefined;refresh.current=undefined;cancelAnimationFrame(frame);observer.disconnect();overlays.disconnect();resize.disconnect();element?.removeEventListener('scroll',mark);scene?.removeEventListener('scroll',mark,true);window.removeEventListener('resize',mark);window.visualViewport?.removeEventListener('resize',mark);};
  },[session,enabled,active,stage,previewsOpen,hasSwipe]);
  return useCallback((immediate=false)=>{
    if(immediate)force.current?.();
    else forceRefresh();
  },[]);
}

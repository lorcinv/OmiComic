import { useLayoutEffect, type RefObject } from 'react';
import type { AppSettings } from '../types';
import type { ImageAdjustments } from '../../electron/shared/readerPreferences';
import { androidNotify, hasAndroidRenderer } from './bridge';
import { nativeRasterRectangle } from './readerGeometry';

let geometrySequence=0;

/** Only geometry crosses the bridge. Native Canvas retains decoded pages; Omi
 * continues to own its toolbar, gestures, pagination, overlays and themes. */
export default function useNativeReaderSurface(stage:RefObject<HTMLDivElement>, session:number, enabled:boolean, active:boolean, settings:Pick<AppSettings,'readerMemoryCacheSizeMb'|'readerImageLoadConcurrency'>, effects:ImageAdjustments, previewsOpen=false) {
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
  useLayoutEffect(()=>{
    if(!enabled||!active)return;
    let frame=0,last='',dirty=true,settleFrames=2;
    const element=stage.current;
    const scene=element?.closest('.reader-layout') ?? element?.parentElement;
    const mark=()=>{dirty=true;settleFrames=2;};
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
      mark();
      const changed=records.some(record=>{
        if(record.type==='attributes')return record.attributeName==='data-native-image';
        if(record.type!=='childList'||!element?.contains(record.target))return false;
        return [...record.addedNodes,...record.removedNodes].some(node=>node instanceof Element&&(node.matches(resizeSelector)||!!node.querySelector(resizeSelector)));
      });
      if(changed)observeLayout();
    });
    if(scene)observer.observe(scene,{attributes:true,childList:true,subtree:true,attributeFilter:['style','class','hidden','aria-hidden','width','height','data-native-image','data-native-preview','data-native-work-key','data-reader-page-crop','data-reader-zoom','data-reader-restoring','data-reader-scrubbing','data-reader-scrub-target','data-reader-entry-pending','data-viewport-ready','data-panorama-jump-phase','data-panorama-entry-phase','data-panorama-jump-direction','data-panorama-transition-role','data-swipe-active']});
    const overlays=new MutationObserver(mark);overlays.observe(document.body,{childList:true});
    observeLayout();
    element?.addEventListener('scroll',mark);window.addEventListener('resize',mark);window.visualViewport?.addEventListener('resize',mark);
    scene?.addEventListener('scroll',mark,true);
    // CSS layout uses fractions of a physical pixel. Replaying alternating
    // fractions in a separate Canvas made fine line art shimmer while idle.
    const rectangle=(r:DOMRect)=>[r.left,r.top,r.right,r.bottom].map(n=>Math.round(n*(window.devicePixelRatio||1))/(window.devicePixelRatio||1));
    const paint=()=>{
      if(element&&(dirty||settleFrames>0||element.hasAttribute('data-panorama-jump-phase')||element.hasAttribute('data-panorama-entry-phase'))){
        dirty=false;
        if(settleFrames>0)settleFrames--;
        const clip=element.getBoundingClientRect();
        // Read each ancestor style/rectangle once per frame. Several pages in
        // a spread share ancestors; these caches never cross animation frames.
        const styles=new Map<Element,CSSStyleDeclaration>(),rects=new Map<Element,DOMRect>([[element,clip]]);
        const styleFor=(node:Element)=>{let value=styles.get(node);if(!value){value=getComputedStyle(node);styles.set(node,value);}return value;};
        const rectFor=(node:Element)=>{let value=rects.get(node);if(!value){value=node.getBoundingClientRect();rects.set(node,value);}return value;};
        const scrubTarget=element.dataset.readerScrubTarget;
        const slots:Array<{url:string;rect:number[];alpha:number;clip?:number[];half?:string;target?:boolean}>=[];
        const expected:number[][]=[];
        const visible=new Set<string>();
        const nodes=element.querySelectorAll<HTMLElement>('[data-native-image]');
        for(const node of nodes){
          const r=rectFor(node);
          if(r.width<=0||r.height<=0||r.right<=clip.left||r.left>=clip.right||r.bottom<=clip.top||r.top>=clip.bottom)continue;
          if(styleFor(node).visibility==='hidden')continue;
          let alpha=1;
          for(let parent:HTMLElement|null=node;parent&&parent!==element;parent=parent.parentElement)alpha*=Number(styleFor(parent).opacity);
          if(alpha>0){
            const rect=nativeRasterRectangle(r,window.devicePixelRatio||1);
            const crop=node.closest<HTMLElement>('[data-reader-page-crop]'),cropRect=crop?nativeRasterRectangle(rectFor(crop),window.devicePixelRatio||1):undefined;
            const key=node.closest<HTMLElement>('[data-native-work-key]')?.dataset.nativeWorkKey;
            slots.push({url:node.dataset.nativeImage!,rect,alpha,...(cropRect?{clip:cropRect,half:crop!.dataset.readerPageCrop}:{}),
              ...(scrubTarget && key===scrubTarget ? {target:true} : {})});
            expected.push(cropRect??rect);
            if(key)visible.add(key);
          }
        }
        // Unprepared figures have no native URL yet. Their visible geometry
        // still belongs to this frame; omitting it used to commit a blank edge.
        element.querySelectorAll<HTMLElement>('.reader-page-loading').forEach(node=>{
          const page=node.closest<HTMLElement>('.reader-page-frame');if(!page)return;
          const r=rectFor(page);if(r.width>0&&r.height>0&&r.right>clip.left&&r.left<clip.right&&r.bottom>clip.top&&r.top<clip.bottom&&styleFor(page).visibility!=='hidden'){expected.push(nativeRasterRectangle(r,window.devicePixelRatio||1));if(page.dataset.nativeWorkKey)visible.add(page.dataset.nativeWorkKey);}
        });
        const previews:Array<{url:string;rect:number[];clip:number[]}>=[];
        if(previewsOpen)scene?.querySelectorAll<HTMLElement>('[data-native-preview]').forEach(node=>{
          const r=rectFor(node),railNode=node.closest('.mobile-reader-filmstrip'),rail=railNode?rectFor(railNode):undefined;
          if(!rail||r.width<=0||r.height<=0)return;
          const left=Math.max(r.left,rail.left),right=Math.min(r.right,rail.right),top=Math.max(r.top,rail.top),bottom=Math.min(r.bottom,rail.bottom);
          if(right<=left||bottom<=top)return;
          // A sheet, settings panel or dismiss shield must cover the native
          // preview exactly as it covers the rest of the reader's web UI.
          const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2);
          if(!hit||!(node.contains(hit)||hit===node.closest('button')))return;
          previews.push({url:node.dataset.nativePreview!,rect:nativeRasterRectangle(r,window.devicePixelRatio||1),clip:rectangle(new DOMRect(left,top,right-left,bottom-top))});
        });
        const zoom=Number(element.dataset.readerZoom)||1;
        const message={session,viewportWidth:window.innerWidth,clip:rectangle(clip),slots,expected,visible:[...visible],previews,nativeExpected:expected.length>0,loading:expected.length>slots.length,panorama:element.classList.contains('is-panorama'),scrubbing:element.hasAttribute('data-reader-scrubbing'),zoom,restoring:element.hasAttribute('data-reader-restoring')};
        const key=JSON.stringify(message);if(key!==last){last=key;androidNotify('readerFrame',{...message,sequence:++geometrySequence});}
      }
      frame=requestAnimationFrame(paint);
    };
    paint();
    return()=>{cancelAnimationFrame(frame);observer.disconnect();overlays.disconnect();resize.disconnect();element?.removeEventListener('scroll',mark);scene?.removeEventListener('scroll',mark,true);window.removeEventListener('resize',mark);window.visualViewport?.removeEventListener('resize',mark);};
  },[session,enabled,active,stage,previewsOpen]);
}

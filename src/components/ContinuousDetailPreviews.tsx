import { forwardRef,useImperativeHandle,useLayoutEffect,useRef,useState,type RefObject } from 'react';
import type { 阅读页面项 } from '../types';
import DetailPagePreview from './DetailPagePreview';
import type {DocumentSource} from '../reader/documentSource';

export interface DetailPreviewNavigation { scrollToIndex:(index:number)=>void; }
/** One continuous scrollbar with a bounded number of real thumbnail controls. */
export default forwardRef<DetailPreviewNavigation,{
  container:RefObject<HTMLDivElement>;scrollContainer?:RefObject<HTMLElement>;pages:阅读页面项[];
  pendingCount?:number;columns:number;initialIndex:number;onOpen:(index:number)=>void;onGroupChange?:(group:number)=>void;
  selectedIndex?:number;onSelect?:(index:number)=>void;
  documentSource?:DocumentSource;
  selectedFallbackPreviewUrl?:string|null;
}>(function ContinuousDetailPreviews({container,scrollContainer,pages,pendingCount,columns,initialIndex,onOpen,onGroupChange,selectedIndex,onSelect,documentSource,selectedFallbackPreviewUrl},navigation) {
  const [parentsMounted,setParentsMounted]=useState(false);
  const count=pendingCount??pages.length;
  const [view,setView]=useState({top:scrollContainer?Math.floor(initialIndex/columns)*300:0,height:600,row:300,gap:10,columns});
  const metrics=useRef({row:300,offset:0,columns}),notify=useRef(onGroupChange);notify.current=onGroupChange;
  const renderedRow=useRef(view.row);renderedRow.current=view.row;
  const readRef=useRef<(() => void) | null>(null);
  const lastInitial=useRef(initialIndex);
  const pendingInitial=useRef<number|null>(initialIndex>0||pendingCount!==undefined?initialIndex:null);
  if(initialIndex!==lastInitial.current){
    lastInitial.current=initialIndex;
    pendingInitial.current=initialIndex>0?initialIndex:null;
  }
  const scrollToIndex=(index:number)=>{
    pendingInitial.current=null;
    const scroller=scrollContainer?.current??container.current;if(!scroller)return;
    scroller.scrollTo({top:metrics.current.offset+Math.floor(Math.max(0,Math.min(count-1,index))/metrics.current.columns)*metrics.current.row,behavior:'instant'});
  };
  useImperativeHandle(navigation,()=>({scrollToIndex}));
  useLayoutEffect(()=>{
    const root=container.current,scroller=scrollContainer?scrollContainer.current:root;
    // On a cold detail mount React attaches ancestor refs after child effects.
    if(!root||!scroller){if(!parentsMounted)setParentsMounted(true);return;}
    let frame=0;
    const cancelInitial=()=>{pendingInitial.current=null;};
    const read=()=>{
      frame=0;const first=root.querySelector<HTMLElement>('.resource-detail-thumbnail');
      const style=getComputedStyle(root),gap=Number.parseFloat(style.rowGap)||10;
      // Android density styles can choose a different column count from the
      // desktop scale. Use the rendered grid for both virtualization and jumps.
      const actualColumns=style.gridTemplateColumns.split(/\s+/).filter(track=>/^[\d.]+px$/.test(track)).length||columns;
      const width=(root.clientWidth-(Number.parseFloat(style.paddingLeft)||0)-(Number.parseFloat(style.paddingRight)||0)-(actualColumns-1)*gap)/actualColumns;
      const firstHeight=first?.getBoundingClientRect().height??0;
      const measured=firstHeight>0;
      const row=(firstHeight || Math.max(1,(width-12)*4/3+34))+gap;
      const offset=root===scroller?0:root.getBoundingClientRect().top-scroller.getBoundingClientRect().top+scroller.scrollTop-scroller.clientTop;
      metrics.current={row,offset,columns:actualColumns};
      if(pendingInitial.current!==null&&pendingInitial.current>=0&&count>0){
        const targetIndex=Math.max(0,Math.min(count-1,pendingInitial.current));
        const targetTop=Math.max(0,offset+Math.floor(targetIndex/actualColumns)*row-Math.min(16,Math.round(row*0.1)));
        const maxScroll=Math.max(0,scroller.scrollHeight-scroller.clientHeight);
        scroller.scrollTo({top:targetTop,behavior:'instant'});
        if(measured&&scroller.clientHeight>0&&Math.abs(renderedRow.current-row)<0.5&&Math.abs(scroller.scrollTop-Math.min(targetTop,maxScroll))<=2){
          pendingInitial.current=null;
        }
      }
      const top=Math.max(0,scroller.scrollTop-offset),height=scroller.clientHeight;
      setView(old=>old.top===top&&old.height===height&&Math.abs(old.row-row)<.25&&old.gap===gap&&old.columns===actualColumns?old:{top,height,row,gap,columns:actualColumns});
      const lastGroup=Math.max(0,Math.ceil(count/48)-1);
      const atEnd=scroller.scrollTop>0&&scroller.scrollHeight-scroller.scrollTop-height<=1;
      // scrollTop is rounded to device pixels; tolerate a subpixel row boundary.
      notify.current?.(atEnd?lastGroup:Math.min(lastGroup,Math.floor((Math.floor((top+1)/row)*actualColumns+actualColumns-1)/48)));
    };
    readRef.current=read;
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(read);};
    const resize=new ResizeObserver(schedule);resize.observe(root);if(scroller!==root)resize.observe(scroller);
    scroller.addEventListener('scroll',schedule,{passive:true});
    scroller.addEventListener('wheel',cancelInitial,{passive:true});
    scroller.addEventListener('touchstart',cancelInitial,{passive:true});
    scroller.addEventListener('pointerdown',cancelInitial,{passive:true});
    scroller.addEventListener('keydown',cancelInitial);
    read();
    return()=>{readRef.current=null;cancelAnimationFrame(frame);resize.disconnect();scroller.removeEventListener('scroll',schedule);scroller.removeEventListener('wheel',cancelInitial);scroller.removeEventListener('touchstart',cancelInitial);scroller.removeEventListener('pointerdown',cancelInitial);scroller.removeEventListener('keydown',cancelInitial);};
  },[container,scrollContainer,pages,count,columns,parentsMounted]);
  useLayoutEffect(()=>{
    if(pendingInitial.current!==null)readRef.current?.();
  },[view.row]);
  const rows=Math.ceil(count/view.columns),first=Math.max(0,Math.floor(view.top/view.row)-2);
  const end=Math.min(rows,Math.ceil((view.top+Math.max(1,view.height))/view.row)+2);
  const visibleFirst=Math.max(0,Math.floor(view.top/view.row));
  const visibleEnd=Math.min(rows,Math.ceil((view.top+Math.max(1,view.height))/view.row));
  const focusIndex=selectedIndex??(visibleFirst*view.columns);
  return <>
    {first>0&&<div aria-hidden="true" style={{gridColumn:'1 / -1',height:Math.max(0,first*view.row-view.gap),overflowAnchor:'none'}}/>}
    {pendingCount!==undefined && Array.from({length:Math.max(0,Math.min(count,end*view.columns)-first*view.columns)},(_,i)=>{
      const index=first*view.columns+i,selected=index===selectedIndex;
      return <button key={index} type="button" disabled className={selected?'resource-detail-thumbnail is-selected':'resource-detail-thumbnail'}>
        <span className="resource-detail-thumbnail-image">{selected&&selectedFallbackPreviewUrl?<img src={selectedFallbackPreviewUrl} alt=""/>:<span className="resource-detail-thumbnail-skeleton"/>}</span>
        <span className="resource-detail-thumbnail-caption"><strong>{index+1}</strong></span>
      </button>;
    })}
    {pages.slice(first*view.columns,end*view.columns).map(page=><DetailPagePreview key={page.pageId??`${page.sourcePath}:${page.archiveInnerPath??page.name}`} page={page} documentSource={documentSource} eager={page.index===selectedIndex||(scrollContainer!==undefined&&page.index>=visibleFirst*view.columns&&page.index<visibleEnd*view.columns)} fallbackPreviewUrl={page.index===selectedIndex?selectedFallbackPreviewUrl:undefined} previewPriority={page.index===selectedIndex&&selectedFallbackPreviewUrl?view.columns*2:Math.abs(page.index-focusIndex)} selected={page.index===selectedIndex} selectable={!!onSelect} onSelect={()=>onSelect?.(page.index)} onOpen={()=>onOpen(page.index)}/>)}
    {end<rows&&<div aria-hidden="true" style={{gridColumn:'1 / -1',height:Math.max(0,(rows-end)*view.row-view.gap),overflowAnchor:'none'}}/>}
  </>;
});

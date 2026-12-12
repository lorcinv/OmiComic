import { useEffect, useRef } from 'react';
import type { 文件条目, 缩略图结果, 操作结果 } from '../types';
import { getResourceThumbnail } from '../reader/thumbnailClient';

export interface CoverState {
  byteSize?: number;
  itemCount?: number;
  childFolderCount?: number;
  folderSummary?: { folders: number; books: number; images: number; unsupported: number };
  sourceVersion?: string;
  coverVersion?: string;
  retryAfter?: number;
  status: "idle" | "loading" | "loaded" | "error";
  url: string | null;
}

type CoverUpdate = { file: 文件条目; result: 操作结果<缩略图结果> };
const version=(file:文件条目)=>`${file.size??''}:${file.modifiedAt??''}`;

export function mergeCovers(previous: Record<string, CoverState>, updates: readonly CoverUpdate[]) {
  let next = previous;
  for (const { file, result } of updates) {
    const old = next[file.path], data = result.ok ? result.data : undefined;
    const url = data?.url || null, status = url ? 'loaded' : 'error';
    const sourceVersion = version(file), byteSize = url ? data?.byteSize : undefined;
    const retry = !url && (!result.ok || !!data?.retryable);
    const summary = data?.folderSummary, prior = old?.folderSummary;
    if (old?.status === status && old.url === url && old.sourceVersion === sourceVersion && old.coverVersion === data?.sourceVersion
      && old.itemCount === data?.itemCount && old.childFolderCount === data?.childFolderCount
      && old.byteSize === byteSize && !!old.retryAfter === retry
      && prior?.folders === summary?.folders && prior?.books === summary?.books
      && prior?.images === summary?.images && prior?.unsupported === summary?.unsupported) continue;
    if (next === previous) next = { ...previous };
    next[file.path] = { status, url, sourceVersion, coverVersion: data?.sourceVersion, byteSize, itemCount: data?.itemCount,
      childFolderCount: data?.childFolderCount, folderSummary: summary, retryAfter: retry ? Date.now() + 10_000 : undefined };
  }
  return next;
}

/** Keep visible requests alive across row changes. Desktop can coalesce fast
 * IPC replies without blocking the queue on a slow cover or a pending paint. */
export function useCoverQueue(files:文件条目[], enabled:boolean,
  publish:(updates: readonly CoverUpdate[])=>void, concurrency=2, batchByFrame=false) {
  const state=useRef({wanted:[] as 文件条目[],active:new Map<string,{version:string;controller:AbortController}>(),done:new Map<string,{version:string;expires:number;retry:boolean;result:操作结果<缩略图结果>}>(),enabled:false});
  const retryTimer=useRef<ReturnType<typeof setTimeout>>();
  const callback=useRef(publish);callback.current=publish;
  const pending=useRef(new Map<string,CoverUpdate>());
  const frame=useRef<number>();
  function complete(file:文件条目,result:操作结果<缩略图结果>) {
    if(!batchByFrame){callback.current([{file,result}]);return;}
    pending.current.set(file.path,{file,result});
    frame.current??=requestAnimationFrame(()=>{
      frame.current=undefined;
      const updates=Array.from(pending.current.values());
      pending.current.clear();
      if(updates.length)callback.current(updates);
    });
  }
  const pump=useRef(()=>{});
  pump.current=()=>{
    clearTimeout(retryTimer.current);const s=state.current;if(!s.enabled)return;
    for(const file of s.wanted){
      if(s.active.size>=concurrency)break;
      const key=version(file),saved=s.done.get(file.path);
      if(s.active.has(file.path)||saved?.version===key&&saved.expires>Date.now())continue;
      const task={version:key,controller:new AbortController()};s.active.set(file.path,task);
      void getResourceThumbnail({path:file.path,type:file.type},task.controller.signal,key).then(result=>{
        if(task.controller.signal.aborted)return;
        const retry=!result.ok||Boolean(result.data.retryable);
        s.done.set(file.path,{version:key,expires:Date.now()+(retry?10_000:300_000),retry,result});
        while(s.done.size>512)s.done.delete(s.done.keys().next().value!);
        complete(file,result);
      },()=>{if(!task.controller.signal.aborted){const result:操作结果<缩略图结果>={ok:true,data:{url:null,retryable:true}};s.done.set(file.path,{version:key,expires:Date.now()+10_000,retry:true,result});while(s.done.size>512)s.done.delete(s.done.keys().next().value!);complete(file,result);}}).finally(()=>{
        if(s.active.get(file.path)===task)s.active.delete(file.path);
        pump.current();
      });
    }
    const retries=s.wanted.map(file=>s.done.get(file.path)).filter(entry=>entry?.retry&&entry.expires>Date.now());
    if(retries.length)retryTimer.current=setTimeout(()=>pump.current(),Math.max(50,Math.min(...retries.map(entry=>entry!.expires))-Date.now()+20));
  };
  useEffect(()=>{
    const s=state.current;s.wanted=files;s.enabled=enabled;
    const needed=new Map(files.map(file=>[file.path,version(file)]));
    for(const [path,task] of s.active)if(!enabled||needed.get(path)!==task.version){task.controller.abort();s.active.delete(path);}
    if(enabled) {
      const hits: CoverUpdate[] = [];
      for(const file of files) {
        const saved=s.done.get(file.path);
        if(saved?.version===version(file)&&saved.expires>Date.now()) hits.push({file,result:saved.result});
      }
      if(hits.length) callback.current(hits);
    }
    pump.current();
    return ()=>{
      // On a demand change the next replay includes all still-relevant results.
      if(frame.current!==undefined)cancelAnimationFrame(frame.current);
      frame.current=undefined;pending.current.clear();
    };
  },[files,enabled,concurrency]);
  useEffect(()=>()=>{clearTimeout(retryTimer.current);const s=state.current;s.enabled=false;for(const task of s.active.values())task.controller.abort();s.active.clear();},[]);
  useEffect(()=>{
    const reset=(event:Event)=>{
      const path=(event as CustomEvent<string|undefined>).detail,s=state.current;
      const target=path?.replace(/\\/g,'/').replace(/\/$/,'');
      const affected=(key:string)=>{
        const candidate=key.replace(/\\/g,'/').replace(/\/$/,'');
        return !target||candidate===target||candidate.startsWith(target+'/')||target.startsWith(candidate+'/');
      };
      for(const key of s.done.keys())if(affected(key))s.done.delete(key);
      for(const key of pending.current.keys())if(affected(key))pending.current.delete(key);
      for(const [key,task] of s.active)if(affected(key)){task.controller.abort();s.active.delete(key);}
      pump.current();
    };
    window.addEventListener('omi-thumbnail-invalidated',reset);return()=>window.removeEventListener('omi-thumbnail-invalidated',reset);
  },[]);
}
export { useCoverQueue as useMobileCoverQueue };

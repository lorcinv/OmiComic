import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeCovers, useMobileCoverQueue } from '../src/hooks/useMobileCoverQueue';
import type { 文件条目, 操作结果, 缩略图结果 } from '../src/types';

const read=vi.hoisted(()=>vi.fn());vi.mock('../src/reader/thumbnailClient',()=>({getResourceThumbnail:read}));
const file=(name:string):文件条目=>({id:name,name,path:'/'+name,type:'archive',extension:'cbz',size:100,modifiedAt:1});
let pending:Map<string,{resolve:(v:操作结果<缩略图结果>)=>void;signal:AbortSignal}>;
const flush=()=>act(async()=>{for(let i=0;i<8;i++)await Promise.resolve();});
const publish=vi.fn();
function Queue({names,enabled=true,concurrency=2}:{names:string[];enabled?:boolean;concurrency?:number}){useMobileCoverQueue(names.map(file),enabled,publish,concurrency);return null;}
beforeEach(()=>{pending=new Map();publish.mockClear();read.mockReset();read.mockImplementation((input,signal)=>new Promise(resolve=>pending.set(input.path,{resolve,signal})));});
describe('mobile visible cover demand',()=>{
  it('coalesces desktop replies each frame, keeps fetching and drops stale results',async()=>{
    vi.useFakeTimers();
    try{
      function Desktop({enabled=true}:{enabled?:boolean}){
        useMobileCoverQueue(['a','b','c','d'].map(file),enabled,publish,2,true);
        return null;
      }
      const view=render(<Desktop/>);
      for(const name of ['a','b','c']){
        pending.get('/'+name)!.resolve({ok:true,data:{url:name}});
        await flush();
      }
      expect(read).toHaveBeenCalledTimes(4);
      expect(publish).not.toHaveBeenCalled();
      act(()=>{window.dispatchEvent(new CustomEvent('omi-thumbnail-invalidated',{detail:'/b'}));});
      act(()=>vi.advanceTimersToNextFrame());
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish.mock.calls[0][0].map((item:any)=>item.file.path)).toEqual(['/a','/c']);
      pending.get('/d')!.resolve({ok:true,data:{url:'d'}});await flush();
      view.rerender(<Desktop enabled={false}/>);
      act(()=>vi.advanceTimersToNextFrame());
      expect(publish).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers();}
  });
  it('batches replayed hits, keeps equal snapshots by identity and updates only changed rows',async()=>{
    const view=render(<Queue names={['a','b']}/>);await flush();
    const summary={folders:1,books:2,images:3,unsupported:4};
    for(const name of ['a','b']) {
      pending.get('/'+name)!.resolve({ok:true,data:{url:name,itemCount:4,byteSize:123,childFolderCount:1,folderSummary:summary}});
      await flush();
    }
    expect(publish.mock.calls.map(([batch])=>batch.length)).toEqual([1,1]);
    publish.mockClear();
    view.rerender(<Queue names={['b','a']}/>);await flush();
    expect(publish).toHaveBeenCalledTimes(1);
    const hits=publish.mock.calls[0][0];
    expect(hits.map((item:any)=>item.file.path)).toEqual(['/b','/a']);
    const before=mergeCovers({},hits);
    expect(mergeCovers(before,structuredClone(hits))).toBe(before);
    for(const patch of [{url:null},{url:'new'},{sourceVersion:'cover2'},{itemCount:5},{byteSize:14},{childFolderCount:2},{folderSummary:{...summary,books:1}}]){
      const changed=structuredClone(hits);Object.assign(changed[0].result.data,patch);
      const next=mergeCovers(before,changed);
      expect(next).not.toBe(before);expect(next['/a']).toBe(before['/a']);
    }
    hits[0].file.modifiedAt++;
    expect(mergeCovers(before,hits)).not.toBe(before);
  });
  it('retains a retryable miss across replay and publishes the retry immediately',async()=>{
    vi.useFakeTimers();
    try{
      const view=render(<Queue names={['a']}/>);await flush();
      pending.get('/a')!.resolve({ok:true,data:{url:null,retryable:true}});await flush();
      const first=mergeCovers({},publish.mock.calls[0][0]);
      act(()=>vi.advanceTimersByTime(5000));
      view.rerender(<Queue names={['a']}/>);await flush();
      expect(mergeCovers(first,publish.mock.calls[1][0])).toBe(first);
      act(()=>vi.advanceTimersByTime(5021));expect(read).toHaveBeenCalledTimes(2);
      pending.get('/a')!.resolve({ok:true,data:{url:'ready'}});await flush();
      expect(mergeCovers(first,publish.mock.calls[2][0])['/a'].url).toBe('ready');
    }finally{vi.useRealTimers();}
  });
  it('keeps the desktop six-way budget and retained requests when its viewport changes',async()=>{
    const view=render(<Queue names={['a','b','c','d','e','f','g','h']} concurrency={6}/>);await flush();
    expect(read).toHaveBeenCalledTimes(6);
    const retained=pending.get('/f')!,offscreen=pending.get('/a')!;
    view.rerender(<Queue names={['f','g','h','i','j','k','l']} concurrency={6}/>);await flush();
    expect(retained.signal.aborted).toBe(false);expect(offscreen.signal.aborted).toBe(true);
    expect(read.mock.calls.filter(call=>call[0].path==='/f')).toHaveLength(1);
    retained.resolve({ok:true,data:{url:'visible-cover'}});await flush();
    expect(publish.mock.calls[0][0][0].file.path).toBe('/f');
  });
  it('publishes each completed cover immediately and keeps overlapping work during scrolling',async()=>{
    const view=render(<Queue names={['a','b','c','d']}/>);await flush();expect([...pending.keys()]).toEqual(['/a','/b']);
    pending.get('/b')!.resolve({ok:true,data:{url:'b-cover'}});await flush();expect(publish).toHaveBeenCalledTimes(1);expect(publish.mock.calls[0][0][0].file.path).toBe('/b');
    expect([...pending.keys()]).toEqual(['/a','/b','/c']);
    const oldA=pending.get('/a')!,oldC=pending.get('/c')!;
    view.rerender(<Queue names={['c','d','e']}/>);await flush();
    expect(oldA.signal.aborted).toBe(true);expect(oldC.signal.aborted).toBe(false);
    expect(read.mock.calls.filter(call=>call[0].path==='/c')).toHaveLength(1);
    oldA.resolve({ok:true,data:{url:'obsolete'}});await flush();expect(publish).toHaveBeenCalledTimes(1);
    oldC.resolve({ok:true,data:{url:'c-cover'}});await flush();expect(publish).toHaveBeenCalledTimes(2);
  });
  it('pauses cover work for reader opening and invalidates only affected cached results',async()=>{
    const view=render(<Queue names={['a','b']}/>);await flush();pending.get('/a')!.resolve({ok:true,data:{url:'a-cover'}});await flush();
    const oldB=pending.get('/b')!;view.rerender(<Queue names={['a','b']} enabled={false}/>);await flush();expect(oldB.signal.aborted).toBe(true);
    view.rerender(<Queue names={['a','b']}/>);await flush();expect(read.mock.calls.filter(call=>call[0].path==='/a')).toHaveLength(1);
    await act(async()=>{window.dispatchEvent(new CustomEvent('omi-thumbnail-invalidated',{detail:'/a'}));});await flush();
    expect(read.mock.calls.filter(call=>call[0].path==='/a')).toHaveLength(2);
  });
});

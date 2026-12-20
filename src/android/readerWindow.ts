/** Android's native body cache must lead the drag direction. Visible bodies are
 * independently pinned by the native renderer, including a page behind us. */
export function nativeReaderBodyCapacity(limit:number,states:Iterable<{native?:boolean;decodedBytes?:number;nativeCacheLimitBytes?:number}>){
  let total=0,count=0,deviceLimit=Infinity;
  for(const state of states)if(state.native){
    total+=state.decodedBytes||16*1024*1024;
    count++;
    const ceiling=state.nativeCacheLimitBytes;
    if(ceiling!==undefined&&Number.isFinite(ceiling)&&ceiling>=0)deviceLimit=Math.min(deviceLimit,ceiling);
  }
  const perPage=Math.max(4*1024*1024,count>0?total/count:4*1024*1024);
  return Math.max(2,Math.min(48,Math.floor(Math.min(limit,deviceLimit)/perPage)));
}
export function nativePanoramaWindow(indices:number[],center:number,direction:number,capacity=48,behind=2){
  const sign=direction<0?-1:1;
  const score=(index:number)=>{const distance=(index-center)*sign;return distance>=0?distance:1000-distance;};
  const ordered=[...new Set(indices)].sort((a,b)=>score(a)-score(b)),back=Math.min(16,Math.max(0,behind));
  const slots=Math.max(1,Math.min(48,Math.floor(capacity)));
  const previous=ordered.filter(index=>(index-center)*sign<0);
  const trail=Math.min(back,previous.length,Math.max(0,slots-3));
  const keep=[...ordered.filter(index=>(index-center)*sign>=0).slice(0,slots-trail),...previous.slice(0,trail)];
  const focus=[center,center+sign,center+sign*2].filter(index=>keep.includes(index));
  return {keep,focus,key:JSON.stringify([keep,focus])};
}

export type PaintedPage = {url:string; left:number; top:number; width:number; height:number};
export type EntryPose = {viewportWidth:number; viewportHeight?:number; pages:PaintedPage[]};
export type EntrySource = {index:number; url:string; width:number; height:number};
export type EntryHold = {
  request: number;
  session: number;
  key: string;
  flow: string;
  fit: string;
  dpr: number;
  width: number;
  height: number;
  settledWidth?: number;
  settledHeight?: number;
  pages: NonNullable<ReturnType<typeof entryPages>>;
};

// Canvas reports physical coordinates. Preserve one scale and one content
// centre per page; never derive the height from a clipped viewport.
export function entryPages(pose:EntryPose|null, sources:EntrySource[], viewportWidth:number) {
  if (!pose || !Array.isArray(pose.pages) || !sources.length || sources.length !== pose.pages.length || !(pose.viewportWidth>0)) return;
  const unit=viewportWidth/pose.viewportWidth;
  const pages=[];
  for(const source of sources){
    const rect=pose.pages.find(p=>p.url===source.url);
    if(!rect || !(rect.height>0 && source.width>0 && source.height>0))return;
    const width=Math.round(rect.height*source.width/source.height);
    if(Math.abs(width-rect.width)>1)return;
    pages.push({...source,sourceWidth:source.width,sourceHeight:source.height,
      width:width*unit,height:rect.height*unit,x:(rect.left+rect.width/2)*unit,y:(rect.top+rect.height/2)*unit});
  }
  return pages;
}

// Mode-induced system bar and safe-area changes settle during layout switching.
// Latch the settled viewport once switching ends; release only on real post-settle
// window/orientation/DPR changes, zoom/mode changes, or leaving the anchor pages.
export function shouldRetainEntryViewport(
  hold: EntryHold,
  viewportWidth: number,
  viewportHeight: number,
  dpr: number,
  switching: boolean,
): boolean {
  if (hold.dpr !== dpr) return false;
  if ((hold.width >= hold.height) !== (viewportWidth >= viewportHeight)) return false;
  if (switching) return true;
  if (hold.settledWidth === undefined || hold.settledHeight === undefined) {
    hold.settledWidth = viewportWidth;
    hold.settledHeight = viewportHeight;
    return true;
  }
  return hold.settledWidth === viewportWidth && hold.settledHeight === viewportHeight;
}

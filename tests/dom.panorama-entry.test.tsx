import {expect,it} from 'vitest';
import {entryPages, shouldRetainEntryViewport, type EntryHold} from '../src/android/panoramaEntry';
import {fitPanorama} from '../src/reader/layout';

it.each([[390,844,3,585,844,false],[390,844,3,806,844,false],[390,844,3,844,844,false],
  [844,390,2.5,1224,1266,true],[740,840,2,555,840,false]] as const)(
  'retains projected height at %i x %i, DPR %f, painted height %i',(width,height,dpr,painted,baseline,vertical)=>{
    const source={url:'page',index:8,width:320,height:480};
    expect(fitPanorama(source,{width,height},vertical).height).toBe(baseline);
    const rect={url:'page',left:0,top:12,width:Math.round(painted*dpr*2/3),height:painted*dpr};
    const pose={viewportWidth:width*dpr,viewportHeight:height*dpr,pages:[rect]};
    const page=entryPages(pose,[source],width)![0];
    expect(page.height*dpr).toBeCloseTo(painted*dpr);
    expect(page.y*dpr).toBeCloseTo(12+painted*dpr/2);
    expect(entryPages(pose,[{...source,url:'other'}],width)).toBeUndefined();
  });

it('retains double-page spread heights and positions across LTR and RTL entries',()=>{
  const width=740,height=840,dpr=2,painted=555;
  const sources=[{url:'p8',index:8,width:320,height:480},{url:'p9',index:9,width:320,height:480}];
  const w=Math.round(painted*dpr*2/3),h=painted*dpr;
  const ltrPose={viewportWidth:width*dpr,viewportHeight:height*dpr,pages:[
    {url:'p8',left:width*dpr/2-w,top:120,width:w,height:h},
    {url:'p9',left:width*dpr/2,top:120,width:w,height:h},
  ]};
  const rtlPose={viewportWidth:width*dpr,viewportHeight:height*dpr,pages:[
    {url:'p9',left:width*dpr/2-w,top:120,width:w,height:h},
    {url:'p8',left:width*dpr/2,top:120,width:w,height:h},
  ]};
  const ltr=entryPages(ltrPose,sources,width)!;
  const rtl=entryPages(rtlPose,sources,width)!;
  expect(ltr).toHaveLength(2);
  expect(rtl).toHaveLength(2);
  expect(ltr[0].height).toBeCloseTo(painted);
  expect(ltr[1].height).toBeCloseTo(painted);
  expect((ltr[0].x+ltr[1].x)/2).toBeCloseTo(width/2);
  expect((rtl[0].x+rtl[1].x)/2).toBeCloseTo(width/2);
  expect(ltr[0].x).toBeLessThan(ltr[1].x);
  expect(rtl[0].x).toBeGreaterThan(rtl[1].x);
});

it('retains hold across mode-induced chrome inset resize and releases only on post-settle changes',()=>{
  const hold:EntryHold={
    request:1,session:1,key:'book',flow:'horizontal',fit:'fit-height',dpr:3,
    width:390,height:806,
    pages:[{index:8,url:'p8',width:537,height:806,sourceWidth:320,sourceHeight:480,x:195,y:415}],
  };
  // During layout switch, system bars disappear (806 -> 844): must retain.
  expect(shouldRetainEntryViewport(hold,390,844,3,true)).toBe(true);
  // First settled render latches 390x844 and stays valid without a delayed jump.
  expect(shouldRetainEntryViewport(hold,390,844,3,false)).toBe(true);
  expect(shouldRetainEntryViewport(hold,390,844,3,false)).toBe(true);
  // Post-settle window resize, DPR change, or rotation releases the hold.
  expect(shouldRetainEntryViewport(hold,390,780,3,false)).toBe(false);
  expect(shouldRetainEntryViewport(hold,844,390,3,false)).toBe(false);
  expect(shouldRetainEntryViewport(hold,390,844,2.5,false)).toBe(false);
});

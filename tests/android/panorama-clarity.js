const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const ensure = (condition, message) => { if (!condition) throw Error(message); };
async function until(check, label, timeout = 20000) {
  const deadline = performance.now() + timeout;
  for (;;) {
    const result = await check();
    if (result) return result;
    if (performance.now() > deadline) throw Error('Timed out ' + label);
    await pause(16);
  }
}
const api = window.omicomic;
async function value(promise) {
  const result = await promise;
  ensure(result.ok, JSON.stringify(result));
  return result.data;
}
const fixture = window.__omiFixture;
const baseline = fixture.includes('baseline');
const name = fixture.startsWith('C103') ? 'C103.cbz' : 'C108.cbz';
const root = await value(api.addLibraryRoot({path:window.__omiClarityRoot, name:'OmiSmoke'}));
const base = root.path + '/OmiSeekPrivate';
const source = base + '/' + name;
const book = await value(api.getResourcePages({path:source, type:'archive'}));
ensure(book.total === (name === 'C103.cbz' ? 53 : 49), 'Original sample page count');
const active = selector => document.querySelector('.page-panel.is-visible ' + selector);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let mode = fixture.includes('motion') || fixture.includes('single') ? 'single' : 'double';
let panorama = fixture.includes('motion');
const adjustments = {enabled:false, brightness:100, contrast:100, gamma:1, warmth:0, grayscale:false, invert:false, sharpen:0, denoise:0};
await value(api.updateSettings({mobileReaderAutoHide:false, mobileReaderPreviews:false,
  readerPreloadPages:20, readerImageLoadConcurrency:fixture.includes('concurrency1')?1:8, readerMemoryCacheSizeMb:512,
  readerPageMode:mode, doublePageFirstSingle:false, doublePageDirection:'left-to-right',
  smartDetectSpreadPage:false, readerDefaultPanorama:panorama, readerDefaultImmersive:false,
  mobileImageAdjustments:adjustments}));
async function save(index, flow = 'horizontal') {
  await value(api.saveReadingProgress({resourceKey:book.resourceKey, sourcePath:source, sourceType:'archive',
    title:book.title, currentPageIndex:index, totalPages:book.total,
    readerViewState:{fitMode:'fit-window', pageMode:mode, pageDirection:'left-to-right', flow, panorama, immersive:false}}));
}
await save(0);
await value(api.updateLibraryState({lastActiveRootPath:root.path, lastCurrentPath:base}));
async function tap(node, fraction = .5) {
  ensure(node, 'Missing tap node');
  const rect = node.getBoundingClientRect();
  window.__omiTap = {x:rect.left + Math.max(2, Math.min(rect.width - 2, rect.width * fraction)), y:rect.top + rect.height / 2, viewport:innerWidth};
  await until(() => !window.__omiTap, 'native tap');
}
async function probe() {
  window.__omiNativeProbe = true;
  await until(() => !window.__omiNativeProbe, 'native stats');
  return window.__omiNativeStats;
}
function rows() {
  return [...document.querySelectorAll('.page-panel.is-visible .reader-page-frame:not([aria-hidden="true"]) [data-native-image]')]
    .map(node => ({index:Number(node.closest('figure').dataset.readerPageIndex), url:node.dataset.nativeImage, node}));
}
function exact(index) {
  if (mode === 'single') return [index];
  const first = index - index % 2;
  return [first, first + 1].filter(index => index < book.total);
}
async function painted(expected, previous = -1) {
  return until(async () => {
    const pages = rows();
    if (!panorama && !same(pages.map(row => row.index).sort((a, b) => a - b), expected)) return false;
    const state = await probe();
    if (state.sceneCovered || state.drawnFrames <= previous || state.waitingDetail) return false;
    const wanted = panorama ? pages.filter(row => {
      const rect = row.node.getBoundingClientRect(), stage = active('.reader-stage').getBoundingClientRect();
      return rect.right > stage.left && rect.left < stage.right && rect.bottom > stage.top && rect.top < stage.bottom;
    }) : pages;
    return wanted.length && wanted.every(row => state.rasters.some(raster => raster.url === row.url && !raster.preview)) && state;
  }, 'native clear page ' + expected.join(','));
}
const card = () => [...document.querySelectorAll('.page-panel.is-visible .mobile-resource-card')]
  .find(node => node.querySelector('strong')?.textContent.trim() === name);
const home = document.querySelector('.mobile-home-nav .is-primary,.omi-home__library');
if (home) await tap(home);
const folderCard = () => [...document.querySelectorAll('.page-panel.is-visible .mobile-resource-card')]
  .find(node => node.querySelector('strong')?.textContent.trim() === 'OmiSeekPrivate');
const selected = await until(() => card() || folderCard(), 'fixture directory');
if (selected === folderCard()) await tap(selected);
const entry = await until(card, 'sample card');
const started = performance.now();
entry.querySelector('strong').click();
const opened = await painted(exact(0));
let emptyBaseline = opened.emptyFrames;
const openMs = Math.round(performance.now() - started);
async function motion(start) {
  const key = start ? '__omiReaderMotionStart' : '__omiReaderMotionStop';
  window[key] = true;
  await until(() => !window[key], 'motion trace');
  return window.__omiReaderMotionFrames;
}
async function chrome() {
  if (!active('.reader-layout.is-mobile-chrome-visible')) {
    await tap(active('.reader-stage'));
    await pause(180);
  }
  return until(() => {
    const rail=active('.reader-progress-rail');
    if (!rail) return false;
    const box=rail.getBoundingClientRect(), hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
    return box.width>5 && (hit===rail || rail.contains(hit)) && rail;
  }, 'hittable progress rail');
}
async function seek(index, previous) {
  const rail = await chrome(), events = [];
  function receive(event) {
    const rect = rail.getBoundingClientRect();
    events.push({type:event.type, index:Math.round((event.clientX - rect.left) / rect.width * (book.total - 1)), width:rect.width});
  }
  rail.addEventListener('pointerdown', receive, true);
  rail.addEventListener('pointerup', receive, true);
  const start = performance.now();
  await tap(rail, index / (book.total - 1));
  rail.removeEventListener('pointerdown', receive, true);
  rail.removeEventListener('pointerup', receive, true);
  let state;
  try { state = await painted(exact(index), previous.drawnFrames); }
  catch(error) { throw Error(error.message+' '+JSON.stringify({index,events,shown:rows().map(row=>row.index),rail:rail.getAttribute('aria-valuenow')})); }
  ensure(events.length === 2 && events[0].type === 'pointerdown' && events[0].index === index && events[1].type === 'pointerup', 'Real-layout progress hit ' + JSON.stringify({index, events}));
  ensure(state.emptyFrames === emptyBaseline, 'Blank seek frame');
  return {state, ms:Math.round(performance.now() - start), index, shown:rows().map(row => row.index), events};
}
async function leave() {
  window.dispatchEvent(new Event('omi-reader-back', {cancelable:true}));
  await until(() => !active('.reader-layout') && card(), 'sample library');
  await until(async () => !(await probe()).sceneCovered, 'exit scene');
}
async function reopen(flow = 'horizontal') {
  await leave();
  await save(0, flow);
  const start = performance.now();
  card().querySelector('strong').click();
  const state = await painted(exact(0));
  emptyBaseline = state.emptyFrames;
  return {state, ms:Math.round(performance.now() - start)};
}
function watchVisiblePages() {
  const frames=[],urls=new Map(),clock=window.__omiMotionClock;
  let active=true;
  function record(now) {
    if(!active)return;
    const stage=document.querySelector('.page-panel.is-visible .reader-stage');
    if(stage){
      const clip=stage.getBoundingClientRect(),visible=[];
      for(const figure of stage.querySelectorAll('.reader-page-frame:not([aria-hidden="true"])')){
        const index=Number(figure.dataset.readerPageIndex),image=figure.querySelector('[data-native-image]');
        if(image?.dataset.nativeImage)urls.set(index,image.dataset.nativeImage);
        const rect=figure.getBoundingClientRect();
        if(Math.min(rect.right,clip.right)-Math.max(rect.left,clip.left)>1&&Math.min(rect.bottom,clip.bottom)-Math.max(rect.top,clip.top)>1)visible.push(index);
      }
      frames.push({time:clock.native+now-clock.js,visible});
    }
    requestAnimationFrame(record);
  }
  record(performance.now());
  return {stop(){active=false;return {frames,urls:Object.fromEntries(urls)};}};
}
function pageLatency(geometry,native) {
  const initial=new Set(geometry.frames[0]?.visible),entries=new Map();
  for(const frame of geometry.frames){
    for(const index of frame.visible)if(!initial.has(index)&&!entries.has(index))entries.set(index,{start:frame.time,end:geometry.frames.at(-1).time});
    for(const [index,entry] of entries)if(!frame.visible.includes(index)&&entry.end===geometry.frames.at(-1).time)entry.end=frame.time;
  }
  const pages=[];
  for(const [index,entry] of entries){
    const url=geometry.urls[index];
    const first=native.find(frame=>frame.time>=entry.start&&frame.slots.some(slot=>slot.url===url&&slot.left+slot.width>frame.clip[0]&&slot.left<frame.clip[2]&&slot.top+slot.height>frame.clip[1]&&slot.top<frame.clip[3]));
    const slot=first?.slots.find(slot=>slot.url===url);
    pages.push({index,...entry,shownAt:first?.time??null,latencyMs:first?Math.max(0,first.time-entry.start):null,
      shownBeforeLeaving:Boolean(first&&first.time<=entry.end),cacheReady:Boolean(slot&&slot.decodedAt<=entry.start)});
  }
  const durations=pages.filter(page=>page.shownBeforeLeaving).map(page=>page.latencyMs).sort((a,b)=>a-b);
  const percentile=fraction=>durations[Math.min(durations.length-1,Math.floor(durations.length*fraction))]??null;
  return {pages,wantedPages:pages.length,missedVisiblePages:pages.filter(page=>!page.shownBeforeLeaving).length,
    medianMs:percentile(.5),p95Ms:percentile(.95),maxMs:durations.at(-1)??null,
    cacheReadyEntries:pages.filter(page=>page.cacheReady).length,cacheHitRatio:pages.filter(page=>page.cacheReady).length/Math.max(1,pages.length)};
}
function summarize(frames) {
  let worstStall = 0, stallStart = null, maxLag = 0;
  const seen = new Map(), presented = new Set(), latencies = [], intervals = [];
  for (let index = 0; index < frames.length; index++) {
    const frame = frames[index];
    if (index) intervals.push(frame.time - frames[index - 1].time);
    let lag = 0;
    for (const requested of frame.requested || []) {
      if (!presented.has(requested.url) && !seen.has(requested.url)) seen.set(requested.url, frame.time);
      const shown = frame.slots.find(slot => slot.url === requested.url);
      if (shown) lag = Math.max(lag, Math.abs(shown.left - requested.left), Math.abs(shown.top - requested.top));
    }
    for (const slot of frame.slots) {
      if (seen.has(slot.url)) { latencies.push(frame.time - seen.get(slot.url)); seen.delete(slot.url); }
      presented.add(slot.url);
    }
    maxLag = Math.max(maxLag, lag);
    if (lag > 2) { if (stallStart === null) stallStart = frame.time; }
    else if (stallStart !== null) { worstStall = Math.max(worstStall, frame.time - stallStart); stallStart = null; }
  }
  if (stallStart !== null) worstStall = Math.max(worstStall, frames.at(-1).time - stallStart);
  const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))] || 0;
  return {callbacks:frames.length, maxStallMs:worstStall, maxPoseLagPx:maxLag, frameMedianMs:percentile(intervals,.5),
    frameP95Ms:percentile(intervals,.95), maxFrameMs:Math.max(0,...intervals), over50:intervals.filter(ms => ms > 50).length,
    newPageMedianMs:percentile(latencies,.5), newPageP95Ms:percentile(latencies,.95), newPages:latencies.length};
}
if (fixture.includes('motion')) {
  let admission;
  if(fixture.includes('concurrency1')){
    window.__omiAdmissionRequests=[book.total-3,book.total-2].map(index=>({...book.pages[index],sourcePath:source}));
    await until(()=>!window.__omiAdmissionRequests,'foreground queue reservation');
    admission=window.__omiAdmissionResult;
    ensure(admission.backgroundBusy&&admission.foregroundRunsBeforeDecodeRelease&&admission.repliesBeforeRelease===0,'Preloads occupied the foreground executor '+JSON.stringify(admission));
  }
  window.__omiNativeMovingPendingCheck = true;
  await until(() => !window.__omiNativeMovingPendingCheck, 'withheld-edge regression');
  const movingPending = window.__omiNativeMovingPendingResult;
  if (!baseline) {
    ensure(movingPending.followsFinger && movingPending.retainsPixels && movingPending.mergesDecodedNeighbour, 'Withheld edge froze decoded content ' + JSON.stringify(movingPending));
    ensure(movingPending.foregroundAdmission, 'Foreground preparation lost its reserved channel');
    ensure(Object.values(movingPending.guards).every(Boolean) && movingPending.sceneWaitsForCoverage && movingPending.completeFrameReleasesScene, 'Native coverage guards ' + JSON.stringify(movingPending));
  }
  if(fixture.includes('native'))return {name,openMs,movingPending,admission};
  const scenarios = [];
  for (const flow of ['horizontal', 'vertical']) {
    for (const kind of ['drag', 'fling']) {
      const reopened=await reopen(flow);
      await pause(250);
      const stage = active('.reader-stage').getBoundingClientRect(), before = await probe();
      const horizontal = flow === 'horizontal';
      const paths = Array.from({length:kind === 'drag' ? 10 : 6}, () => ({
        from:{x:stage.left + stage.width * (horizontal ? .84 : .5), y:stage.top + stage.height * (horizontal ? .5 : .84)},
        to:{x:stage.left + stage.width * (horizontal ? .16 : .5), y:stage.top + stage.height * (horizontal ? .5 : .16)},
      }));
      await motion(true);
      const watcher=watchVisiblePages();
      window.__omiNativeGestureBurst = {paths, viewport:innerWidth, steps:kind === 'drag' ? 18 : 5, stepMs:kind === 'drag' ? 16 : 8, gapMs:20};
      await until(() => !window.__omiNativeGestureBurst, 'gesture sequence', 30000);
      await pause(1700);
      const geometry=watcher.stop(),frames = await motion(false), after = await probe();
      const latency=pageLatency(geometry,frames);
      const delta = key => (after[key] || 0) - (before[key] || 0);
      const hits = delta('bitmapHits'), decodes = delta('bitmapDecodes');
      const metrics = {...summarize(frames), drawnFrames:delta('drawnFrames'), movingRetainedFrames:delta('movingRetainedFrames'),
        retainedFrames:delta('retainedFrames'), emptyFrames:delta('emptyFrames'), hits, decodes,
        cacheHitRatio:hits / Math.max(1, hits + decodes), cancelledLoads:delta('cancelledLoads')};
      metrics.cacheHitRatio=latency.cacheHitRatio;
      metrics.newPageMedianMs=latency.medianMs;metrics.newPageP95Ms=latency.p95Ms;
      metrics.newPages=latency.wantedPages;metrics.missedVisiblePages=latency.missedVisiblePages;
      scenarios.push({flow, kind, reopenMs:reopened.ms, metrics, latency, geometry, before, after, frames});
      if (!baseline) ensure(metrics.emptyFrames === 0, 'Empty panorama frames ' + flow + ' ' + kind);
    }
  }
  return {name, openMs, movingPending, scenarios, viewport:[innerWidth, innerHeight, devicePixelRatio]};
}
if(fixture.includes('open')){
  const reopened=await reopen();
  return {name,mode,openMs,reopenMs:reopened.ms,openState:opened,reopenState:reopened.state,viewport:[innerWidth,innerHeight,devicePixelRatio]};
}
const turns = [];
let previous = opened;
for (let step = 0; step < 60; step++) {
  const turn = await seek((step * 17 + 3) % book.total, previous);
  turns.push({index:turn.index, shown:turn.shown, ms:turn.ms, events:turn.events});
  previous = turn.state;
}
const reopened = await reopen();
async function toggleMode() {
  await chrome();
  active('.mobile-reader-more').click();
  const button = await until(() => document.querySelector('.mobile-sheet-overlay .reader-page-count-toggle:not(:disabled)'), 'page mode');
  const pressed = button.getAttribute('aria-pressed');
  button.click();
  await until(() => button.getAttribute('aria-pressed') !== pressed, 'page mode change');
  document.querySelector('.mobile-sheet-backdrop')?.click();
  await until(() => !document.querySelector('.mobile-sheet-overlay'), 'settings dismissed');
}
await toggleMode(); mode = 'single';
await painted([0]);
const singleTurns = [];
previous = await probe();
for (const target of [20,41,12,33,4,25]) {
  const turn = await seek(target, previous);
  singleTurns.push({index:target, ms:turn.ms}); previous = turn.state;
}
await chrome();
active('.mobile-reader-more').click();
const adjustButton = await until(() => document.querySelector('.mobile-sheet-overlay button[aria-label="画面调整"]'), 'image controls');
adjustButton.click();
for (const [label,strength] of [['锐化',45],['降噪',20]]) {
  const slider = await until(() => document.querySelector('input[aria-label="'+label+'"]'), label+' control');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,String(strength));
  slider.dispatchEvent(new Event('input',{bubbles:true}));
}
await until(async () => {const state=await probe();return state.requestedSharpen===45 && state.requestedDenoise===20;}, 'native adjustments enabled');
document.querySelector('.mobile-sheet-backdrop')?.click();
await until(() => !document.querySelector('.mobile-sheet-overlay'), 'image controls dismissed');
await motion(true);
previous = (await seek(20, await probe())).state;
if(!baseline)ensure(previous.adjustmentFailures===0&&previous.rasters.every(raster=>raster.adjustedColor!==null), 'Processed output unavailable '+JSON.stringify(previous));
const image = rows().find(row => row.index === 20).node.getBoundingClientRect();
window.__omiPixelRegion = {left:image.left+8,top:image.top+8,width:image.width-16,height:image.height-16,viewport:innerWidth};
await until(() => !window.__omiPixelRegion, 'processed native pixels');
const pixels = window.__omiPixelResult;
if(!baseline)ensure(pixels.changedSamples === 0, 'Processed fit changed pixels ' + JSON.stringify(pixels));
const fitFrames = await motion(false);
const visibleFrames = fitFrames.filter(frame => !frame.sceneCovered && frame.slots.some(slot => slot.url === previous.rasters[0].url));
ensure(visibleFrames.length > 0 && visibleFrames.every(frame => frame.pixels && frame.slots.every(slot => slot.pixelDensity <= 1.001)), 'Undersampled first fit frame');
async function rotate(orientation) {
  const before = await probe();
  window.__omiRotation = orientation;
  await until(() => window.__omiRotation == null, 'rotation');
  await until(() => orientation === 0 ? innerWidth > innerHeight : innerHeight > innerWidth, 'rotation geometry');
  await until(async () => {const state=await probe();return state.nativeWidth !== before.nativeWidth && state.drawnFrames > before.drawnFrames;}, 'native rotation');
  return painted([20]);
}
const landscape = await rotate(0);
const portrait = await rotate(1);
const area = active('.reader-stage').getBoundingClientRect(), beforeZoom = await probe();
await motion(true);
window.__omiPinch = {x:area.left+area.width/2,y:area.top+area.height/2,from:20,to:96,viewport:innerWidth};
await until(() => !window.__omiPinch, '4.8x pinch');
const zoom = await until(async () => {const state=await probe();return state.currentZoom > 3.5 && state.drawSharp && !state.waitingDetail && state;}, 'original source detail');
const zoomFrames = await motion(false);
const lastZoom = zoomFrames.filter(frame => frame.zoom > 3.5 && frame.pixels).at(-1);
ensure(lastZoom && lastZoom.slots.some(slot => slot.visibleSample === 1), 'Original pixel zoom level');
await toggleMode(); mode = 'double';
const paired = await painted([20,21]);
ensure(paired.emptyFrames === emptyBaseline, 'Blank regression frame');
return {name,openMs,reopenMs:reopened.ms,doubleProgressHits:turns.length,turns,singleTurns,pixels,fitState:previous,
  fitFrames,landscape:[landscape.nativeWidth],portrait:[portrait.nativeWidth],
  zoom:{value:zoom.currentZoom,drawSharp:zoom.drawSharp,detailDecodes:zoom.nativeTileDecodes-beforeZoom.nativeTileDecodes,samples:lastZoom.slots.map(slot=>slot.visibleSample)},
  emptyFrames:paired.emptyFrames-emptyBaseline,viewport:[innerWidth,innerHeight,devicePixelRatio]};

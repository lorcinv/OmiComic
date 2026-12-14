package io.github.lorcinv.omicomic;

import android.app.ActivityManager;
import android.content.Context;
import android.graphics.*;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.widget.Scroller;
import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;

/** Android owns decoded pixels and drawing; the web reader supplies resting layout and navigation.
 * Geometry messages contain no image bytes. The last complete frame survives cache misses. */
final class NativeReaderSurface extends View {
  interface Reply {void complete(JSONObject value,Exception error);}
  private final LocalLibrary library;
  private final ReaderWorkQueue foreground=new ReaderWorkQueue(),prefetch=new ReaderWorkQueue(),details=new ReaderWorkQueue(),previewWork=new ReaderWorkQueue();
  private final ReaderDecodeGate bodyDecodes=new ReaderDecodeGate();
  private int bodyDecodeLimit=2;
  private final Set<String> focusedKeys=new HashSet<>(),visibleKeys=new HashSet<>();
  private long queuedBodyCancellations,joinedBodyLoads;
  // Owned by the UI thread. Decode callbacks always return through post().
  private final Set<String> frameLoads=new HashSet<>(),failedFrameLoads=new HashSet<>();
  private boolean awaitingScrubCompletion;
  private String frameVisibleKey="";
  private final ScheduledThreadPoolExecutor rasterWrites=new ScheduledThreadPoolExecutor(1,work->new Thread(()->{android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);work.run();},"Omi-raster-cache"));
  private final Object cacheLock=new Object();
  private final LinkedHashMap<String,Integer> workingKeys=new LinkedHashMap<>();
  private final LinkedHashMap<String,String> pageKeys=new LinkedHashMap<>(16,.75f,true);
  private final LinkedHashMap<String,AnimatedSource> animatedSources=new LinkedHashMap<>(16,.75f,true);
  private final LinkedHashMap<String,Long> rasterSizes=new LinkedHashMap<>(16,.75f,true);
  private String reheating="",lastReheat="";
  private long windowReheats;
  private final LinkedHashMap<String,RasterWrite> pendingWrites=new LinkedHashMap<>();
  private boolean writeScheduled;
  private long lastNavigation,retainedLoads,clearPrefetches,rasterWriteCount,deferredRasterWrites;
  private final LinkedHashMap<String,Raster> cache=new LinkedHashMap<>(16,.75f,true);
  private final LinkedHashMap<String,Raster> previewCache=new LinkedHashMap<>(16,.75f,true);
  private long previewBytes;
  private final Map<String,PendingRaster> previewRestoring=new HashMap<>();
  private final Set<String> previewRestoreFailed=new HashSet<>();
  private long previewRestores;
  private final Map<String,PendingRaster> pending=new HashMap<>();
  private final Set<String> pinned=new HashSet<>(),peekUrls=new HashSet<>(),peekKeys=new HashSet<>();
  private final Set<String> visibleTiles=new HashSet<>();
  private final Set<String> pendingDetailKeys=new HashSet<>();
  private final Set<String> visibleAdjustments=new HashSet<>();
  private final Map<String,Long> tilesPending=new HashMap<>();
  private final LinkedHashMap<String,Tile> tiles=new LinkedHashMap<>(16,.75f,true);
  private final Paint pagePaint=new Paint(Paint.FILTER_BITMAP_FLAG);
  private final Paint previewPaint=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
  private final long deviceBudget;
  private volatile long budget,session,generation,warmGeneration,seekGeneration;
  private long bytes,tileBytes,drawnFrames,retainedFrames,bitmapDecodes,bitmapHits,tileDecodes,emptyFrames,decodeMs,readMs,nativeBitmapDecodes,nativeTileDecodes;
  private volatile int concurrency=2;
  private volatile boolean stopped;
  private Frame current;
  // Body workers inspect the latest requested URLs; publication is UI-owned.
  private volatile Frame pendingFrame;
  private boolean active,readerOpen;
  private int background=0xffefefed;
  private volatile String effectsKey="";
  private JSONObject effects=new JSONObject();
  private static final class AdjustedRaster {
    final String effectsKey;
    final Bitmap bitmap;
    AdjustedRaster(String effectsKey,Bitmap bitmap){this.effectsKey=effectsKey;this.bitmap=bitmap;}
  }
  private final Map<String,AdjustedRaster> adjusted=new LinkedHashMap<>(8,.75f,true);
  private final Map<String,Long> adjusting=new HashMap<>();
  private final Set<String> failedTiles=new HashSet<>();
  private long adjustedBytes;
  private long cancelledLoads,retiredBytes,previewHits,coalescedFrames,frameSequence,movingRetainedFrames;
  private JSONObject queuedGeometry;
  private boolean frameScheduled;
  private final View previewOverlay;
  private List<Slot> previews=new ArrayList<>();
  private long sharedPreviewDraws;
  private long rasterDiskHits;
  private long rasterSourceSkips;
  private long refinements,refinementFailures,refinementCancellations;
  // Retain compatible diagnostics; fit-size pages use decoded mipmaps directly.
  private long displayBytes,displayBuilds,displayHits,displayBuildMs,tileFilterBuilds;
  private List<String> previewRasterUrls=new ArrayList<>();
  private Map<String,TilePlan> completeTilePlans=new HashMap<>(),restoreTilePlans=new HashMap<>();
  private final Map<String,TilePlan> plannedDetails=new HashMap<>();
  private long detailPlanReuses,detailPlansCreated;
  private boolean wasRestoring;
  private long restoreFadeStart,restoreQualityFrames,restoreFadeFrames;
  private final Map<String,TilePresentation> tilePresentations=new HashMap<>();
  private final Set<String> pendingAdjustments=new HashSet<>();
  private final Set<String> failedAdjustments=new HashSet<>();
  private float lastQualityZoom=1;
  private long lastZoomTime,qualityBlendFrames;
  private boolean lastDrawSharp=true;

  private static final class Raster {
    final String url;final Bitmap bitmap;final int width,height,sample,orientation;final Matrix toOriginal;final long created=SystemClock.uptimeMillis();boolean preview;
    volatile boolean textureWarmRequested;
    PendingRaster request;int fullSample,refinementAttempts;boolean promoting,persistable;long retryAfter,persistedEpoch=-1;CompletableFuture<Raster> clearFuture;
    Raster(String url,Bitmap bitmap,int w,int h,int sample,int orientation){this.url=url;this.bitmap=bitmap;this.orientation=orientation;width=orientation>=5?h:w;height=orientation>=5?w:h;this.sample=sample;Matrix transform=orientationMatrix(orientation);RectF area=new RectF(0,0,w,h);transform.mapRect(area);transform.postTranslate(-area.left,-area.top);toOriginal=new Matrix();transform.invert(toOriginal);}
  }
  private static final class Slot {Bitmap drawBitmap;String url,half="";RectF rect,clip;float alpha;boolean target;Raster raster;}
  private static final class Frame {Frame panoramaUnderlay;boolean landed;PanoramaConfig panoramaConfig;SwipeConfig swipe;RectF clip;boolean panorama,restoring,scrubbing;float zoom=1;float rotation,pivotX,pivotY;List<Slot> slots=new ArrayList<>();List<RectF> expected=new ArrayList<>();}
  private static final class Tile {Bitmap bitmap;Rect source;}
  private static final class TilePlan {Slot slot;int sample;float density;List<Rect> regions=new ArrayList<>();List<String> keys=new ArrayList<>();long bytes;}
  private static final class TilePresentation {TilePlan current,previous;long started;}
  private static final class PendingRaster {
    String url="";
    boolean decoding;
    Closeable bodyPriority;
    volatile long generation,seek;volatile String key="";volatile boolean cancelled,foreground;int threadId=-1,threadPriority;final CompletableFuture<Raster> future=new CompletableFuture<>();
    PendingRaster(long generation,long seek){this.generation=generation;this.seek=seek;}
  }
  private static final class RasterWrite {
    final String url;String key="";boolean oriented;final java.lang.ref.WeakReference<Bitmap> bitmap;final int sample,width,height,orientation;final long epoch;
    RasterWrite(String url,Bitmap bitmap,int sample,int width,int height,int orientation,long epoch){this.url=url;this.bitmap=new java.lang.ref.WeakReference<>(bitmap);this.sample=sample;this.width=width;this.height=height;this.orientation=orientation;this.epoch=epoch;}
  }

  NativeReaderSurface(Context context,LocalLibrary library){
    super(context);
    ViewConfiguration config=ViewConfiguration.get(context);
    density=getResources().getDisplayMetrics().density;
    slopPx=Math.max(6*density,config.getScaledTouchSlop()*.5f);
    maxFlingVelocity=config.getScaledMaximumFlingVelocity();
    scroller=new Scroller(context,t->{float u=t-1f;return u*u*u*u*u+1f;});
    this.library=library;setWillNotDraw(false);
    ActivityManager manager=(ActivityManager)context.getSystemService(Context.ACTIVITY_SERVICE);
    ActivityManager.MemoryInfo memory=new ActivityManager.MemoryInfo();manager.getMemoryInfo(memory);
    boolean lowMemory=manager.isLowRamDevice();
    // Bitmap pixels live in native memory. Keep the Java scratch-work limit
    // separate so a small normal heap does not collapse a large user cache.
    long nativeAllowance=(long)manager.getLargeMemoryClass()*1024*1024*3/4;
    long systemReserve=Math.max(memory.threshold*2,memory.totalMem/8);
    long availableBudget=Math.max(24L*1024*1024,memory.availMem-systemReserve);
    long safeBudget=lowMemory?(long)manager.getMemoryClass()*1024*1024/3:Math.min(nativeAllowance,Math.min(memory.totalMem/6,availableBudget));
    deviceBudget=Math.max(24L*1024*1024,Math.min((lowMemory?96L:768L)*1024*1024,safeBudget));
    budget=Math.min(192L*1024*1024,deviceBudget);
    foreground.setMaximumPoolSize(2);foreground.setCorePoolSize(2);
    prefetch.setThreadFactory(work->new Thread(()->{android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);work.run();},"Omi-reader-prefetch"));
    previewWork.setThreadFactory(work->new Thread(()->{android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);work.run();},"Omi-reader-preview"));
    rasterWrites.setRemoveOnCancelPolicy(true);
    previewOverlay=new View(context){@Override protected void onDraw(Canvas canvas){drawPreviews(canvas);}};
    previewOverlay.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
    library.setReaderPreviewSource(this::preview);
  }
  View previewOverlay(){return previewOverlay;}
  @Override public void invalidate(){super.invalidate();if(previewOverlay!=null&&!previews.isEmpty())previewOverlay.invalidate();}
  boolean isActive(){return active;}
  /** Navigation must reveal a submitted native frame, not just a ready WebView. */
  void afterFrameReady(Runnable ready){
    final long expectedSession=session,deadline=SystemClock.uptimeMillis()+10000;
    new Runnable(){
      public void run(){
        // Leaving, backgrounding or a genuine read timeout must not trap the
        // navigation snapshot. The reader keeps its existing retry/error UI.
        if(!active||stopped||session!=expectedSession||getWindowVisibility()!=View.VISIBLE||SystemClock.uptimeMillis()>=deadline){ready.run();return;}
        Frame prepared=current;
        if(prepared==null||pendingFrame!=null){postOnAnimation(this);return;}
        FrameCommit.after(NativeReaderSurface.this,()->{
          if(current==prepared&&pendingFrame==null)ready.run();else run();
        });
      }
    }.run();
  }
  void configure(JSONObject args){
    long next=args.optLong("session",session);
    if(next!=session||!args.optBoolean("active")){resetSwipe();warmSwipeSides(null);frameLoads.clear();failedFrameLoads.clear();awaitingScrubCompletion=false;}
    if(next!=session){
      current=null;pendingFrame=null;queuedGeometry=null;frameSequence=0;frameVisibleKey="";completeTilePlans.clear();restoreTilePlans.clear();plannedDetails.clear();tilePresentations.clear();pendingAdjustments.clear();failedAdjustments.clear();lastQualityZoom=1;lastZoomTime=0;wasRestoring=false;restoreFadeStart=0;
      synchronized(cacheLock){
        focusedKeys.clear();visibleKeys.clear();peekUrls.clear();peekKeys.clear();
        session=next;evicted.clear();generation++;seekGeneration=0;workingKeys.clear();pageKeys.clear();pinned.clear();visibleTiles.clear();pendingDetailKeys.clear();failedTiles.clear();tilesPending.clear();tiles.clear();tileBytes=0;previewRestoring.clear();previewRestoreFailed.clear();
        // Keep a small recent working set (including the just-warmed first
        // page), not the previous book's whole decoded cache. Disk caches keep
        // the cheap reopen path without forcing a GC during the next opening.
        Iterator<Raster> old=cache.values().iterator();
        while(bytes>budget/4&&cache.size()>2&&old.hasNext()){
          long size=old.next().bitmap.getAllocationByteCount();bytes-=size;retiredBytes+=size;old.remove();
        }
      }
      adjusted.clear();adjusting.clear();adjustedBytes=0;
    }
    if(args.has("memoryMb"))budget=Math.min(deviceBudget,Math.max(0,args.optLong("memoryMb",100))*1024*1024);
    if(args.has("concurrency"))concurrency=Math.max(1,Math.min(8,args.optInt("concurrency",2)));
    JSONObject value=args.optJSONObject("effects");String key=value==null?"":value.toString();
    if(!key.equals(effectsKey)){
      effectsKey=key;effects=value==null?new JSONObject():value;
      if(!NativeImageAdjustments.changed(effects)){adjusted.clear();adjustedBytes=0;}
    }
    long decodeWorkingSet=(NativeImageAdjustments.changed(effects)?64L:48L)*1024*1024;
    int decodeLimit=Math.max(2,Math.min(concurrency,Math.min(Runtime.getRuntime().availableProcessors(),(int)(Runtime.getRuntime().maxMemory()/decodeWorkingSet))));
    bodyDecodeLimit=decodeLimit;
    // Keep entry-time speculative CPU work at the previous two-lane budget.
    // Expand immediately after the first complete native frame is published.
    bodyDecodes.setConcurrency(current==null?2:bodyDecodeLimit);
    int visibleWorkers=Math.min(4,decodeLimit);foreground.setCorePoolSize(Math.min(foreground.getCorePoolSize(),visibleWorkers));foreground.setMaximumPoolSize(visibleWorkers);foreground.setCorePoolSize(visibleWorkers);
    int workers=Math.min(concurrency,decodeLimit);
    prefetch.setCorePoolSize(Math.min(prefetch.getCorePoolSize(),workers));prefetch.setMaximumPoolSize(workers);prefetch.setCorePoolSize(workers);
    try{background=Color.parseColor(args.optString("background","#efefed"));}catch(Exception ignored){}
    boolean wasActive=active;active=args.optBoolean("active");
    boolean wasReading=readerOpen;readerOpen=args.optBoolean("reading",active);
    synchronized(cacheLock){if(readerOpen&&!wasReading)library.beginReaderSession();else if(!readerOpen&&wasReading)library.endReaderSession();}
    if(!active){frameVisibleKey="";current=null;pendingFrame=null;queuedGeometry=null;previews.clear();completeTilePlans.clear();restoreTilePlans.clear();plannedDetails.clear();tilePresentations.clear();lastQualityZoom=1;lastZoomTime=0;wasRestoring=false;restoreFadeStart=0;synchronized(cacheLock){if(wasActive){generation++;warmGeneration++;cache.clear();previewCache.clear();tiles.clear();bytes=0;previewBytes=0;tileBytes=0;adjusted.clear();adjusting.clear();adjustedBytes=0;}workingKeys.clear();pinned.clear();visibleTiles.clear();previewRestoring.clear();previewRestoreFailed.clear();}}
    foreground.reprioritize();prefetch.reprioritize();synchronized(cacheLock){if(!active)visibleKeys.clear();trim();}invalidate();
  }
  void seek(JSONObject args){
    synchronized(cacheLock){
      if(args.optLong("session",-1)!=session)return;
      peekKeys.clear();
      JSONArray peek=args.optJSONArray("peek");
      if(peek!=null)for(int i=0;i<peek.length();i++)peekKeys.add(peek.optString(i));
      if(args.optBoolean("prioritizeOnly")){
        // Panorama keeps a continuous load generation. Only rank its near pages
        // for eviction/writes; do not cancel the already decoding neighbours.
        workingKeys.clear();JSONArray keep=args.optJSONArray("keep");
        if(keep!=null)for(int i=0;i<keep.length()&&i<48;i++)workingKeys.put(keep.optString(i),i);
        focusedKeys.clear();JSONArray focus=args.optJSONArray("focus");if(focus!=null)for(int i=0;i<focus.length();i++)focusedKeys.add(focus.optString(i));else if(keep!=null&&keep.length()>0)focusedKeys.add(keep.optString(0));
        refreshBodyPriorities();lastReheat="";lastNavigation=SystemClock.uptimeMillis();foreground.reprioritize();prefetch.reprioritize();post(()->{warmFocusedPages();reheatAdjacentPage();});return;
      }
      long next=Math.max(seekGeneration,args.optLong("seek",0));if(next==seekGeneration)return;
      seekGeneration=next;lastNavigation=SystemClock.uptimeMillis();workingKeys.clear();
      JSONArray keep=args.optJSONArray("keep");if(keep!=null)for(int i=0;i<keep.length()&&i<48;i++)workingKeys.put(keep.optString(i),i);
      focusedKeys.clear();JSONArray focus=args.optJSONArray("focus");if(focus!=null)for(int i=0;i<focus.length();i++)focusedKeys.add(focus.optString(i));else if(keep!=null&&keep.length()>0)focusedKeys.add(keep.optString(0));
      // Atomically transfer useful work to the new window. Frame sequence and
      // session checks still prevent an old request from displaying old pages.
      for(PendingRaster work:pending.values())if(work.generation==generation&&(workingKeys.containsKey(work.key)||pinned.contains(work.url))){work.seek=next;retainedLoads++;}
      for(Raster raster:cache.values())if(raster.preview&&raster.request!=null&&raster.request.generation==generation&&(workingKeys.containsKey(raster.request.key)||pinned.contains(raster.url))){raster.request.seek=next;retainedLoads++;}
      previewRestoring.clear();previewRestoreFailed.clear();
      refreshBodyPriorities();
      foreground.reprioritize();prefetch.reprioritize();
      post(this::warmFocusedPages);
    }
  }
  private void checkSeek(long seek)throws IOException{if(seek>=0&&seek!=seekGeneration){synchronized(cacheLock){cancelledLoads++;}throw new ReaderCancelledException();}}
  private void checkWork(PendingRaster work)throws IOException{
    synchronized(cacheLock){
      try{
        if(work.cancelled)throw new ReaderCancelledException();
        checkGeneration(work.generation);
        if(pinned.contains(work.url))return;
        checkSeek(work.seek);
        if(work.generation>=0&&!work.key.isEmpty()&&!workingKeys.isEmpty()&&!workingKeys.containsKey(work.key)
            &&!visibleKeys.contains(work.key)&&!pinnedWork(work.key))throw new ReaderCancelledException();
      }catch(ReaderCancelledException obsolete){work.cancelled=true;throw obsolete;}
    }
  }
  private boolean pinnedWork(String key){for(String url:pinned)if(key.equals(pageKeys.get(url)))return true;return false;}
  private boolean backgroundBody(String url,PendingRaster work){
    synchronized(cacheLock){
      if(work.generation<0||visibleKeys.contains(work.key))return false;
      if(peekUrls.contains(url)||peekKeys.contains(work.key))return false;
      return !pinned.contains(url)&&(!work.foreground||work.seek>=0&&work.seek!=seekGeneration);
    }
  }
  private void releaseBodyPriority(PendingRaster work){
    if(work.bodyPriority==null)return;
    try{work.bodyPriority.close();}catch(IOException ignored){}
    work.bodyPriority=null;
  }
  private int nearRankLimit(){return Math.max(focusedKeys.size()+2,focusedKeys.size()*3);}
  private void refreshBodyPriority(String url,PendingRaster work){
    if(!work.decoding||work.threadId<0)return;
    int priority=android.os.Process.THREAD_PRIORITY_DEFAULT;
    if(backgroundBody(url,work)){
      boolean near=focusedKeys.contains(work.key)||workingKeys.getOrDefault(work.key,Integer.MAX_VALUE)<nearRankLimit();
      priority=near?android.os.Process.THREAD_PRIORITY_LESS_FAVORABLE:android.os.Process.THREAD_PRIORITY_BACKGROUND;
    }
    if(priority==android.os.Process.THREAD_PRIORITY_DEFAULT&&work.bodyPriority==null)work.bodyPriority=library.foregroundBody();
    if(priority!=android.os.Process.THREAD_PRIORITY_DEFAULT)releaseBodyPriority(work);
    if(priority==work.threadPriority)return;
    try{android.os.Process.setThreadPriority(work.threadId,priority);work.threadPriority=priority;}catch(IllegalArgumentException|SecurityException ignored){}
  }
  private void refreshBodyPriorities(){for(Map.Entry<String,PendingRaster> entry:pending.entrySet())refreshBodyPriority(entry.getKey(),entry.getValue());}
  // The decoded cache can exceed the GPU working set. Warm each nearby body
  // once, including when a retained bitmap returns to the moving window.
  private final Set<String> adjacentUrls=new HashSet<>();
  private void warmSwipeSides(SwipeConfig config){
    synchronized(cacheLock){
      if(config==null&&adjacentUrls.isEmpty())return;
      Set<String> next=new HashSet<>();
      if(config!=null)for(Side side:new Side[]{config.left,config.right})
        if(side!=null&&side.frame!=null)for(Slot slot:side.frame.slots)next.add(slot.url);
      if(next.equals(adjacentUrls))return;
      adjacentUrls.clear();
      adjacentUrls.addAll(next);
      if(config==null)return;
    }
    warmFocusedPages();
  }
  private void prepareRasterTexture(Raster raster){
    boolean near;
    synchronized(cacheLock){
      PendingRaster work=raster.request;
      if(work==null||raster.textureWarmRequested||NativeImageAdjustments.changed(effects)&&!adjacentUrls.contains(raster.url))return;
      boolean rankedNear=work.generation>=0&&workingKeys.getOrDefault(work.key,Integer.MAX_VALUE)<nearRankLimit();
      near=validGeneration(work.generation)&&(adjacentUrls.contains(raster.url)||work.generation<0||focusedKeys.contains(work.key)||visibleKeys.contains(work.key)||pinned.contains(raster.url)||rankedNear||work.foreground&&focusedKeys.isEmpty());
      if(near)raster.textureWarmRequested=true;
    }
    if(near)raster.bitmap.prepareToDraw();
  }
  private void warmFocusedPages(){
    List<Raster> ready=new ArrayList<>();
    synchronized(cacheLock){
      if(stopped||!active)return;
      for(Raster raster:cache.values()){
        if(raster.request==null)continue;
        boolean rankedNear=raster.request.generation>=0&&workingKeys.getOrDefault(raster.request.key,Integer.MAX_VALUE)<nearRankLimit();
        boolean near=adjacentUrls.contains(raster.url)||focusedKeys.contains(raster.request.key)||visibleKeys.contains(raster.request.key)||rankedNear;
        if(near&&!raster.textureWarmRequested)ready.add(raster);
        else if(!near&&!pinned.contains(raster.url))raster.textureWarmRequested=false;
      }
    }
    if(ready.isEmpty())return;
    prefetch.execute(5,()->{
      for(Raster raster:ready){
        synchronized(cacheLock){if(stopped)return;if(!validGeneration(raster.request.generation))continue;}
        prepareRasterTexture(raster);
      }
    });
  }
  private long requestSeek(long expected,long seek,String key)throws IOException{
    synchronized(cacheLock){checkGeneration(expected);if(seek>=0&&workingKeys.containsKey(key))return seekGeneration;checkSeek(seek);return seek;}
  }
  private static final class AnimatedSource extends IOException {
    final String url;final int width,height,bytes;
    AnimatedSource(String url,int width,int height,int bytes){super("Animated source");this.url=url;this.width=width;this.height=height;this.bytes=bytes;}
    JSONObject result()throws Exception{return new JSONObject().put("url",url).put("width",width).put("height",height).put("encodedBytes",bytes).put("decodedBytes",(long)width*height*4).put("native",false).put("animated",true);}
  }
  private void prepared(Reply reply,Raster raster,long expected,long seek,String key,boolean speculative,int targetHeight){
    try{requestSeek(expected,seek,key);if(speculative)synchronized(cacheLock){clearPrefetches++;}
      synchronized(cacheLock){rasterSizes.put(raster.url,(long)raster.bitmap.getAllocationByteCount());while(rasterSizes.size()>512)rasterSizes.remove(rasterSizes.keySet().iterator().next());}
      prepareRasterTexture(raster);
      long bodyBudget;
      synchronized(cacheLock){
        bodyBudget=Math.max(0,budget-(6L<<20)-displayBytes-adjustedBytes);
      }
      reply.complete(new JSONObject().put("url",raster.url).put("width",raster.width).put("height",raster.height).put("decodedBytes",raster.bitmap.getAllocationByteCount()).put("targetHeight",targetHeight).put("nativeCacheLimitBytes",bodyBudget).put("native",true),null);
    }catch(Exception error){reply.complete(null,error);}
  }
  // Geometry only. Embedded thumbnails belong to filmstrip cards.
  void panoramaPreview(JSONObject args,Reply reply){
    final long expected=generation;
    previewWork.execute(1,()->{
      try{
        checkGeneration(expected);
        if(args.optLong("session")!=session)throw new ReaderCancelledException();
        String url=library.registerReaderPage(args);
        LocalLibrary.JpegHeader header=library.panoramaHeader(url);
        JSONObject result=new JSONObject();
        if(header!=null){
          result.put("width",header.width).put("height",header.height);
        }
        checkGeneration(expected);
        reply.complete(result,null);
      }catch(Exception error){reply.complete(null,error);}
      catch(OutOfMemoryError error){reply.complete(null,new IOException("预览无法读取。",error));}
    });
  }
  void prepare(JSONObject args,Reply reply){
    final long requestSession=args.optLong("session",-1);
    if(requestSession==-1&&args.has("memoryMb"))budget=Math.min(deviceBudget,Math.max(0,args.optLong("memoryMb",100))*1024*1024);
    final int targetW=Math.max(1,args.optInt("width",getResources().getDisplayMetrics().widthPixels));
    final int targetH=Math.max(1,args.optInt("height",getResources().getDisplayMetrics().heightPixels));
    final boolean speculative=args.optBoolean("prefetch");
    final long expectedSeek=args.optLong("seek",-1);
    final String key=args.optString("workKey");
    final long expected;synchronized(cacheLock){expected=requestSession==-1?-2-(++warmGeneration):generation;}
    ReaderWorkQueue.RankedWork job=new ReaderWorkQueue.RankedWork(){
      public int priority(){
        synchronized(cacheLock){
          if(stopped||(requestSession!=-1&&requestSession!=session)||!validGeneration(expected))return Integer.MAX_VALUE;
          if(expected>=0&&!key.isEmpty()&&!workingKeys.isEmpty()&&!workingKeys.containsKey(key)
              &&!visibleKeys.contains(key)&&!pinnedWork(key))return Integer.MAX_VALUE;
          if(visibleKeys.contains(key))return -2;
          if(focusedKeys.contains(key))return 0;
          int rank=workingKeys.getOrDefault(key,Integer.MAX_VALUE);
          // Both immediate sides precede distant reads in workingKeys.
          // Keep their decodes ahead of optional priority-5 texture preparation.
          if(speculative&&rank<nearRankLimit())return 0;
          return (speculative?100:10)+(rank==Integer.MAX_VALUE?0:rank);
        }
      }
      public void cancelled(){synchronized(cacheLock){queuedBodyCancellations++;}reply.complete(null,new ReaderCancelledException());}
      public void run(){
      if(priority()==Integer.MAX_VALUE){cancelled();return;}
      int threadId=android.os.Process.myTid(),originalPriority=android.os.Process.getThreadPriority(threadId);
      boolean raisedPriority=false;
      try{
        if(stopped||(requestSession!=-1&&requestSession!=session))throw new ReaderCancelledException();
        boolean near;
        synchronized(cacheLock){
          near=!speculative||visibleKeys.contains(key)||focusedKeys.contains(key)||workingKeys.getOrDefault(key,Integer.MAX_VALUE)<nearRankLimit();
        }
        if(speculative&&near){
          try{android.os.Process.setThreadPriority(threadId,android.os.Process.THREAD_PRIORITY_LESS_FAVORABLE);raisedPriority=true;}
          catch(IllegalArgumentException|SecurityException ignored){}
        }
        requestSeek(expected,expectedSeek,key);
        String url=args.optString("url");
        // requestRaster owns the format probe. Register without opening the
        // archive entry a second time to check the same animation header.
        if (url.isEmpty()) url = library.registerReaderPage(args);
        synchronized(cacheLock){requestSeek(expected,expectedSeek,key);library.beginReaderSession();if(!key.isEmpty()){pageKeys.put(url,key);while(pageKeys.size()>512)pageKeys.remove(pageKeys.keySet().iterator().next());}}
        // Prepared callers wait for a clear body, including first-page warm-up.
        // Building a thumbnail and queuing a second decode only delays that reply.
        loadAsync(url,targetW,targetH,expected,requestSeek(expected,expectedSeek,key),key,true,speculative,args.optBoolean("contain"),args.optString("fitAxis"),(raster,readError)->{
        if(readError!=null){
          Throwable cause=readError;while(cause.getCause()!=null&&!(cause instanceof AnimatedSource))cause=cause.getCause();
          if(cause instanceof AnimatedSource){try{requestSeek(expected,expectedSeek,key);reply.complete(((AnimatedSource)cause).result(),null);}catch(Exception invalid){reply.complete(null,invalid);}}
          else reply.complete(null,readError);return;
        }
        prepared(reply,raster,expected,expectedSeek,key,speculative,targetH);
        });
      }catch(Exception error){reply.complete(null,error);}catch(OutOfMemoryError memory){reply.complete(null,new IOException("图片过大，请降低阅读图片缓存后重试。"));}
      finally{
        if(raisedPriority)try{android.os.Process.setThreadPriority(threadId,originalPriority);}catch(IllegalArgumentException|SecurityException ignored){}
      }
      }
    };
    (speculative?prefetch:foreground).execute(job.priority(),job);
  }
  private boolean validGeneration(long expected){return !stopped&&(expected==-1||(expected>=0?expected==generation:-expected-2==warmGeneration));}
  private void checkGeneration(long expected)throws IOException{
    if(!validGeneration(expected)){synchronized(cacheLock){cancelledLoads++;}throw new ReaderCancelledException();}
  }
  private Raster load(String url,int targetW,int targetH,long expected)throws Exception{
    return load(url,targetW,targetH,expected,expected>=0?seekGeneration:-1);
  }
  private Raster load(String url,int targetW,int targetH,long expected,long seek)throws Exception{
    String key;synchronized(cacheLock){key=pageKeys.getOrDefault(url,"");}
    return load(url,targetW,targetH,expected,seek,key,false);
  }
  private Raster load(String url,int targetW,int targetH,long expected,long seek,String key,boolean clear)throws Exception{
    return requestRaster(url,targetW,targetH,expected,seek,key,clear,true).get();
  }
  private interface RasterReply {void complete(Raster raster,Exception error);}
  private void loadAsync(String url,int targetW,int targetH,long expected,long seek,String key,boolean clear,boolean speculative,boolean contain,String fitAxis,RasterReply reply){
    try{requestRaster(url,targetW,targetH,expected,seek,key,clear,speculative,contain,fitAxis).whenComplete((raster,error)->reply.complete(raster,error==null?null:error instanceof Exception?(Exception)error:new IOException(error)));}
    catch(Exception error){reply.complete(null,error);}catch(OutOfMemoryError error){reply.complete(null,new IOException("图片过大。",error));}
  }
  // A clear caller may join an older speculative load or hit its cached preview.
  // Never block a foreground worker waiting for promotion on the same queue.
  private CompletableFuture<Raster> clearBody(Raster raster){
    synchronized(cacheLock){
      if(!raster.preview)return CompletableFuture.completedFuture(raster);
      Raster latest=cache.get(raster.url);
      if(latest!=null&&!latest.preview)return CompletableFuture.completedFuture(latest);
      if(latest==raster){
        promote(raster,null,raster.orientation>=5?raster.height:raster.width,raster.orientation>=5?raster.width:raster.height,raster.fullSample);
        if(raster.clearFuture!=null)return raster.clearFuture;
      }
      CompletableFuture<Raster> cancelled=new CompletableFuture<>();
      cancelled.completeExceptionally(new ReaderCancelledException());
      return cancelled;
    }
  }
  private CompletableFuture<Raster> requestRaster(String url,int targetW,int targetH,long expected,long seek,String key,boolean clear,boolean speculative)throws Exception{
    return requestRaster(url,targetW,targetH,expected,seek,key,clear,speculative,false,null);
  }
  private boolean needsUpgrade(Raster raster,int targetW,int targetH,boolean contain,String fitAxis){
    if(raster.preview||raster.sample<=1||library.isDocumentPage(raster.url))return false;
    int effectiveW=effectiveTargetWidth(raster.width,raster.height,targetW,contain,fitAxis);
    Point target=bodyTarget(raster.width,raster.height,effectiveW,targetH,contain,fitAxis);
    return target.x>raster.bitmap.getWidth()*1.04+2||target.y>raster.bitmap.getHeight()*1.04+2;
  }
  private CompletableFuture<Raster> requestRaster(String url,int targetW,int targetH,long expected,long seek,String key,boolean clear,boolean speculative,boolean contain,String fitAxis)throws Exception{
    checkGeneration(expected);
    PendingRaster work;boolean owner=false;
    synchronized(cacheLock){
      seek=seek>=0&&pinned.contains(url)?seekGeneration:requestSeek(expected,seek,key);
      AnimatedSource animation=animatedSources.get(url);if(animation!=null)throw animation;
      Raster cached=cache.get(url);
      if(cached!=null&&cached.preview&&clear&&(cached.request==null||cached.request.cancelled
          ||cached.clearFuture!=null&&cached.clearFuture.isCompletedExceptionally())){
        cache.remove(url);bytes-=cached.bitmap.getAllocationByteCount();cached=null;
      }
      // Keep the old pixels pinned until publication atomically replaces them.
      if(cached!=null&&!needsUpgrade(cached,targetW,targetH,contain,fitAxis)){
        bitmapHits++;
        if(!speculative&&cached.request!=null)cached.request.foreground=true;
        if(!key.isEmpty()&&cached.request!=null){
          cached.request.key=key;RasterWrite write=pendingWrites.get(url);if(write!=null)write.key=key;
        }
        if(cached.preview){
          if(expected>=0||cached.request.generation<0||!validGeneration(cached.request.generation))cached.request.generation=expected;
          if(seek>=0)cached.request.seek=seek;
          if(clear)return clearBody(cached);
          promote(cached,null,cached.orientation>=5?cached.height:cached.width,cached.orientation>=5?cached.width:cached.height,cached.fullSample);
        }
        return CompletableFuture.completedFuture(cached);
      }
      work=pending.get(url);if(work==null||work.cancelled||work.future.isCompletedExceptionally()||!validGeneration(work.generation)){work=new PendingRaster(expected,seek);work.url=url;pending.put(url,work);owner=true;}
      // The real reader adopts its first-page warm-up. A later speculative
      // book must not cancel work now needed by the visible reader.
      else if(expected>=0&&work.generation<-1)work.generation=expected;
      if(seek>=0)work.seek=seek;
      if(!key.isEmpty())work.key=key;
      // Foreground preparation precedes its first native geometry message.
      // Preserve that intent when it joins an already queued preload.
      if(!speculative)work.foreground=true;
      refreshBodyPriority(url,work);
    }
    if(!owner){
      synchronized(cacheLock){joinedBodyLoads++;}
      CompletableFuture<Raster> joined=clear?work.future.thenCompose(this::clearBody):work.future;
      final long requestedSeek=seek;
      return joined.thenCompose(raster->{
        if(!needsUpgrade(raster,targetW,targetH,contain,fitAxis))return CompletableFuture.completedFuture(raster);
        // The owner still holds its decode permit during completion.
        CompletableFuture<Raster> upgraded=new CompletableFuture<>();
        (speculative?prefetch:foreground).execute(0,()->loadAsync(url,targetW,targetH,expected,requestedSeek,key,true,speculative,contain,fitAxis,
          (body,error)->{if(error!=null)upgraded.completeExceptionally(error);else upgraded.complete(body);}));
        return upgraded;
      });
    }
    final PendingRaster decoding=work;
    final int threadId=android.os.Process.myTid(),originalPriority=android.os.Process.getThreadPriority(threadId);
    synchronized(cacheLock){work.threadId=threadId;work.threadPriority=originalPriority;}
    try(ReaderDecodeGate.Permit permit=bodyDecodes.enter(()->backgroundBody(url,decoding),()->checkWork(decoding))){
      synchronized(cacheLock){checkWork(work);work.decoding=true;refreshBodyPriority(url,work);}
      long restoreStart=SystemClock.uptimeMillis();
      Raster restored=restoreRaster(url,targetW,targetH,work,contain,fitAxis);
      if(restored!=null){
        synchronized(cacheLock){rasterSourceSkips++;}
        publishRaster(url,restored,work,0,SystemClock.uptimeMillis()-restoreStart);
        return work.future;
      }
      long start=SystemClock.uptimeMillis();
      checkWork(work);
      LocalLibrary.DocumentRaster pdf=library.readerDocument(url,targetW,targetH,null,1,true);
      if(pdf!=null){
        try{checkWork(work);}catch(Exception cancelled){pdf.bitmap.recycle();throw cancelled;}
        Raster raster=new Raster(url,pdf.bitmap,pdf.width,pdf.height,pdf.sample,1);raster.request=work;raster.fullSample=pdf.sample;
        // An exact-fit PDF base needs no mip pyramid for a 1:1 page drag.
        // pagePaint still filters downscaled spread slots in both draw paths.
        if(!pdf.exactFit)pdf.bitmap.setHasMipMap(true);prepareRasterTexture(raster);
        publishRaster(url,raster,work,0,SystemClock.uptimeMillis()-start);return work.future;
      }
      ImageAnimation.Info info=library.readerAnimation(url);checkWork(work);
      if(info!=null){
        AnimatedSource animation=new AnimatedSource(url,info.width,info.height,(int)Math.max(0,info.bytes));
        synchronized(cacheLock){animatedSources.put(url,animation);while(animatedSources.size()>512)animatedSources.remove(animatedSources.keySet().iterator().next());}
        throw animation;
      }
      byte[] data=library.readerImage(url);long readTime=SystemClock.uptimeMillis()-start;start=SystemClock.uptimeMillis();
      checkWork(work);
      BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(data,0,data.length,bounds);
      if(bounds.outWidth<=0||bounds.outHeight<=0||(long)bounds.outWidth*bounds.outHeight>100000000L)throw new IOException("图片尺寸超出上限。");
      if(ImageAnimation.animated(data)){
        AnimatedSource animation=new AnimatedSource(url,bounds.outWidth,bounds.outHeight,data.length);
        synchronized(cacheLock){animatedSources.put(url,animation);while(animatedSources.size()>512)animatedSources.remove(animatedSources.keySet().iterator().next());}
        throw animation;
      }
      int orientation=1;try{orientation=new android.media.ExifInterface(new ByteArrayInputStream(data)).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION,1);}catch(IOException ignored){}
      if(orientation<1||orientation>8)orientation=1;
      int displayWidth=orientation>=5?bounds.outHeight:bounds.outWidth,displayHeight=orientation>=5?bounds.outWidth:bounds.outHeight;
      int effectiveW=effectiveTargetWidth(displayWidth,displayHeight,targetW,contain,fitAxis);
      int sample=sampleFor(displayWidth,displayHeight,effectiveW,targetH,contain,fitAxis);
      Point target=bodyTarget(displayWidth,displayHeight,effectiveW,targetH,contain,fitAxis);
      boolean exact=exactBody(displayWidth,displayHeight,sample,target);
      byte[] filtered=!exact&&sample>1?library.readerRaster(url,sample):null;
      LocalLibrary.ReaderPreview thumbnail=!exact&&!clear&&filtered==null&&(long)bounds.outWidth*bounds.outHeight>16000000L?library.readerPreview(url):null;
      Bitmap bitmap=thumbnail==null?null:BitmapFactory.decodeByteArray(thumbnail.bytes,0,thumbnail.bytes.length);
      boolean preview=bitmap!=null;int fullSample=sample;
      if(preview)sample=Math.max(1,Math.round((float)(thumbnail.oriented?displayWidth:bounds.outWidth)/bitmap.getWidth()));
      else {
        final PendingRaster request=work;
        if(exact){
          Bitmap raw=ReaderBitmapDecoder.decodeNative(data,sample,()->checkWork(request));
          bitmap=ReaderBitmapDecoder.fit(raw,orientation>=5?target.y:target.x,orientation>=5?target.x:target.y,()->checkWork(request));
          synchronized(cacheLock){nativeBitmapDecodes++;}
          sample=(int)Math.ceil(Math.max(bounds.outWidth/(double)bitmap.getWidth(),bounds.outHeight/(double)bitmap.getHeight()));
        }else bitmap=decodeRaster(url,data,sample,filtered,()->checkWork(request),bounds.outWidth,bounds.outHeight,orientation);
      }
      if(!preview||!thumbnail.oriented)bitmap=orient(bitmap,orientation);
      Raster raster=new Raster(url,bitmap,bounds.outWidth,bounds.outHeight,sample,orientation);bitmap.setHasMipMap(true);
      raster.preview=preview;raster.request=work;raster.fullSample=fullSample;prepareRasterTexture(raster);
      raster.persistable=!exact&&fullSample>1&&data.length>8&&data[0]==(byte)137&&data[1]==80;
      if(filtered!=null&&!preview)raster.persistedEpoch=library.readerRasterEpoch();
      publishRaster(url,raster,work,readTime,SystemClock.uptimeMillis()-start);
      if(preview)promote(raster,data,bounds.outWidth,bounds.outHeight,fullSample);
      return work.future;
    }catch(Throwable error){synchronized(cacheLock){if(pending.get(url)==work)pending.remove(url);}work.future.completeExceptionally(error);if(error instanceof OutOfMemoryError)throw (OutOfMemoryError)error;throw error instanceof Exception?(Exception)error:new IOException(error);}
    finally{synchronized(cacheLock){
      work.threadId=-1;work.decoding=false;
      releaseBodyPriority(work);
      try{android.os.Process.setThreadPriority(threadId,originalPriority);}catch(IllegalArgumentException|SecurityException ignored){}
    }}
  }
  private static final double BODY_SUPERSAMPLE=1.4;
  private static final double SAMPLE_SUPERSAMPLE=1.33;
  private long bodyAllocation(){return Math.min(48L*1024*1024,Math.max(4L*1024*1024,budget/2));}
  private long supersampleAllocation(){
    long usable=Math.max(4L*1024*1024,budget-(6L<<20));
    return Math.min(bodyAllocation(),Math.max(15L*1024*1024,usable/5));
  }
  private int effectiveTargetWidth(int displayWidth,int displayHeight,int targetW,boolean contain,String fitAxis){
    if(contain&&(fitAxis==null||fitAxis.isEmpty())&&displayWidth>displayHeight&&getWidth()>0&&targetW<getWidth()*3/4){
      return getWidth();
    }
    return targetW;
  }
  private Point bodyTarget(int width,int height,int targetW,int targetH,boolean contain,String fitAxis){
    double x=Math.max(1,targetW)/(double)width,y=Math.max(1,targetH)/(double)height;
    double fit="width".equals(fitAxis)?x:"height".equals(fitAxis)?y:contain?Math.min(x,y):Math.max(x,y);
    double baseFit=Math.min(1.0,fit);
    long minFitBytes=Math.max(1L,(long)Math.ceil(width*baseFit))*Math.max(1L,(long)Math.ceil(height*baseFit))*4L;
    long cap=Math.min(bodyAllocation(),Math.max(supersampleAllocation(),minFitBytes));
    double scale=Math.min(1.0,fit*BODY_SUPERSAMPLE);
    scale=Math.min(scale,Math.min(1.0,8192.0/Math.max(width,height)));
    scale=Math.min(scale,Math.sqrt(cap/(4.0*width*height)));
    int w=Math.max(1,(int)Math.round(width*scale)),h=Math.max(1,(int)Math.round(height*scale));
    if((long)w*h*4>bodyAllocation()){
      w=Math.max(1,(int)(width*scale));h=Math.max(1,(int)(height*scale));
    }
    return new Point(w,h);
  }
  // Never store viewport-specific pixels under a sample-only PNG disk key.
  private boolean exactBody(int w,int h,int sample,Point target){
    int sw=(w+sample-1)/sample,sh=(h+sample-1)/sample;
    if(sw<target.x||sh<target.y)return false;
    long nativeBytes=(long)sw*sh*4;
    if(nativeBytes<=supersampleAllocation()&&(long)sw*sh<=1.65*(long)target.x*target.y)return false;
    return ((long)w*h>16000000L||nativeBytes>supersampleAllocation())&&(long)sw*sh>1.25*(long)target.x*target.y;
  }
  private int sampleFor(int width,int height,int targetW,int targetH){
    return sampleFor(width,height,targetW,targetH,false);
  }
  private int sampleFor(int width,int height,int targetW,int targetH,boolean contain){
    return sampleFor(width,height,targetW,targetH,contain,null);
  }
  private int sampleFor(int width,int height,int targetW,int targetH,boolean contain,String fitAxis){
    double x=Math.max(1,targetW)/(double)width,y=Math.max(1,targetH)/(double)height;
    boolean byWidth="width".equals(fitAxis),byHeight="height".equals(fitAxis);
    double fit=Math.min(1,byWidth?x:byHeight?y:contain?Math.min(x,y):Math.max(x,y));
    double supersample=Math.min(1.0,fit*SAMPLE_SUPERSAMPLE);
    double neededW=byHeight?0:Math.ceil(width*supersample);
    double neededH=byWidth?0:Math.ceil(height*supersample);
    int sample=1;long allocation=bodyAllocation();
    while(width/(sample*2)>=neededW&&height/(sample*2)>=neededH)sample*=2;
    // Memory/hardware bounds remain authoritative for genuinely giant pages.
    while((long)((width+sample-1)/sample)*((height+sample-1)/sample)*4>allocation||(width+sample-1)/sample>8192||(height+sample-1)/sample>8192)sample*=2;
    return sample;
  }
  private Raster restoreRaster(String url,int targetW,int targetH,PendingRaster work,boolean contain,String fitAxis)throws IOException{
    JSONObject info=library.readerRasterInfo(url);if(info==null)return null;
    int w=info.optInt("width"),h=info.optInt("height"),orientation=info.optInt("orientation",1);
    if(w<=0||h<=0||(long)w*h>100000000L||orientation<1||orientation>8)return null;
    int dw=orientation>=5?h:w,dh=orientation>=5?w:h;
    int effectiveW=effectiveTargetWidth(dw,dh,targetW,contain,fitAxis);
    int sample=sampleFor(dw,dh,effectiveW,targetH,contain,fitAxis);
    if(exactBody(dw,dh,sample,bodyTarget(dw,dh,effectiveW,targetH,contain,fitAxis)))return null;
    byte[] saved=library.readerRaster(url,sample);if(saved==null)return null;
    Bitmap bitmap=BitmapFactory.decodeByteArray(saved,0,saved.length);if(bitmap==null)return null;
    checkWork(work);bitmap=orient(bitmap,orientation);bitmap.setHasMipMap(true);
    Raster raster=new Raster(url,bitmap,w,h,sample,orientation);raster.request=work;raster.fullSample=sample;
    prepareRasterTexture(raster);
    raster.persistable=true;raster.persistedEpoch=library.readerRasterEpoch();
    synchronized(cacheLock){rasterDiskHits++;}return raster;
  }
  private void publishRaster(String url,Raster raster,PendingRaster work,long readTime,long decodeTime)throws IOException{
    synchronized(cacheLock){checkWork(work);bitmapDecodes++;readMs+=readTime;decodeMs+=decodeTime;Raster old=cache.put(url,raster);bytes+=raster.bitmap.getAllocationByteCount()-(old==null?0:old.bitmap.getAllocationByteCount());if(pending.get(url)==work)pending.remove(url);trim();}
    work.future.complete(raster);
    // A cached neighbour can complete without changing the body geometry.
    // Wake both native surfaces so it appears in the filmstrip immediately.
    post(()->{
      if(stopped||!active||!validGeneration(work.generation))return;
      replaceLowerResolution(current,raster);
      replaceLowerResolution(pendingFrame,raster);
      replaceLowerResolution(swipeNeighbour,raster);
      if(panoramaBase!=null)replaceLowerResolution(panoramaBase.panoramaConfig.strip,raster);
      refreshPixels();
    });
    if(work.seek>=0){
      // Optional previews cannot delay the clear body or retain evicted bitmaps.
      java.lang.ref.WeakReference<Raster> source=new java.lang.ref.WeakReference<>(raster);
      java.lang.ref.WeakReference<PendingRaster> request=new java.lang.ref.WeakReference<>(work);
      try{previewWork.execute(10,()->{
        Raster input=source.get();PendingRaster owner=request.get();
        if(input==null||owner==null||stopped||input.bitmap.isRecycled())return;
        try{rememberPreview(input,owner);}catch(IOException ignored){}
      });}catch(RejectedExecutionException ignored){/* The reader already closed. */}
    }
  }
  private void replaceLowerResolution(Frame frame,Raster raster){
    if(frame==null||raster.preview)return;
    for(Slot slot:frame.slots)if(slot.url.equals(raster.url)&&slot.raster!=null&&slot.raster.bitmap.getWidth()<raster.bitmap.getWidth())slot.raster=raster;
  }
  private void cachePreview(Raster preview){
    Raster old=previewCache.put(preview.url,preview);
    previewBytes+=preview.bitmap.getAllocationByteCount()-(old==null?0:old.bitmap.getAllocationByteCount());
    Iterator<Raster> it=previewCache.values().iterator();
    while(previewBytes>6L*1024*1024&&it.hasNext()){previewBytes-=it.next().bitmap.getAllocationByteCount();it.remove();}
  }
  private void rememberPreview(Raster raster,PendingRaster work)throws IOException{
    checkWork(work);
    try{
      float factor=Math.min(1f,480f/Math.max(raster.bitmap.getWidth(),raster.bitmap.getHeight()));
      Bitmap small=Bitmap.createScaledBitmap(raster.bitmap,Math.max(1,Math.round(raster.bitmap.getWidth()*factor)),Math.max(1,Math.round(raster.bitmap.getHeight()*factor)),true);
      Raster preview=new Raster(raster.url,small,raster.orientation>=5?raster.height:raster.width,raster.orientation>=5?raster.width:raster.height,raster.sample,raster.orientation);
      synchronized(cacheLock){
        checkWork(work);cachePreview(preview);
      }
    }catch(OutOfMemoryError ignored){/* Optional thumbnail; the body remains usable. */}
  }
  private Bitmap decodeRaster(String url,byte[] data,int sample,byte[] saved,ReaderBitmapDecoder.Check check,int width,int height,int orientation)throws IOException {
    long diskEpoch=library.readerRasterEpoch();
    if(saved!=null){Bitmap bitmap=BitmapFactory.decodeByteArray(saved,0,saved.length);if(bitmap!=null){check.run();synchronized(cacheLock){rasterDiskHits++;}prefetch.execute(3,()->library.saveReaderRasterInfo(url,width,height,orientation));return bitmap;}}
    Bitmap result=ReaderBitmapDecoder.decodeNative(data,sample,check);
    synchronized(cacheLock){nativeBitmapDecodes++;}
    if(sample>1&&data.length>8&&data[0]==(byte)137&&data[1]==80){
      enqueueRasterWrite(new RasterWrite(url,result,sample,width,height,orientation,diskEpoch));
    }
    return result;
  }
  private void enqueueRasterWrite(RasterWrite write){
    synchronized(cacheLock){
      if(stopped)return;
      PendingRaster work=pending.get(write.url);Raster cached=cache.get(write.url);
      if(work!=null)write.key=work.key;else if(cached!=null&&cached.request!=null)write.key=cached.request.key;
      pendingWrites.remove(write.url);pendingWrites.put(write.url,write);
      while(pendingWrites.size()>2){RasterWrite worst=null;for(RasterWrite item:pendingWrites.values())if(worst==null||writeRank(item)>=writeRank(worst))worst=item;pendingWrites.remove(worst.url);}
      scheduleRasterWrite(600);
    }
  }
  private void rememberVisibleRaster(Raster raster){
    synchronized(cacheLock){
      long epoch=library.readerRasterEpoch();
      if(!raster.persistable||raster.preview||raster.persistedEpoch==epoch)return;
      RasterWrite write=new RasterWrite(raster.url,raster.bitmap,raster.sample,raster.orientation>=5?raster.height:raster.width,raster.orientation>=5?raster.width:raster.height,raster.orientation,epoch);
      write.oriented=true;enqueueRasterWrite(write);
    }
  }
  private int writeRank(RasterWrite write){return pinned.contains(write.url)?-1:workingKeys.getOrDefault(write.key,Integer.MAX_VALUE);}
  private void scheduleRasterWrite(long delay){
    if(writeScheduled||stopped||pendingWrites.isEmpty())return;
    writeScheduled=true;rasterWrites.schedule(this::writeRasterWhenIdle,delay,TimeUnit.MILLISECONDS);
  }
  private void writeRasterWhenIdle(){
    RasterWrite write;
    synchronized(cacheLock){
      writeScheduled=false;if(stopped||pendingWrites.isEmpty())return;
      if(SystemClock.uptimeMillis()-lastNavigation<600||foreground.getActiveCount()>0||prefetch.getActiveCount()>0||!foreground.getQueue().isEmpty()||!prefetch.getQueue().isEmpty()){
        deferredRasterWrites++;scheduleRasterWrite(200);return;
      }
      write=null;for(RasterWrite candidate:pendingWrites.values())if(write==null||writeRank(candidate)<writeRank(write))write=candidate;
      pendingWrites.remove(write.url);
    }
    // Weak references prevent deferred encoding from pinning evicted pages or
    // retaining a whole book after exit. One running encoding is bounded.
    Bitmap bitmap=write.bitmap.get(),unoriented=null;
    try{
      boolean saved=library.hasReaderRaster(write.url,write.sample);
      if(!saved&&bitmap!=null){
        if(write.oriented&&write.orientation!=1){Matrix inverse=new Matrix();orientationMatrix(write.orientation).invert(inverse);unoriented=Bitmap.createBitmap(bitmap,0,0,bitmap.getWidth(),bitmap.getHeight(),inverse,true);}
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        if((unoriented==null?bitmap:unoriented).compress(Bitmap.CompressFormat.PNG,100,out)){
          library.persistReaderRaster(write.url,write.sample,out.toByteArray(),write.width,write.height,write.orientation,write.epoch);
          saved=library.hasReaderRaster(write.url,write.sample);if(saved)synchronized(cacheLock){rasterWriteCount++;}
        }
      }
      if(saved)synchronized(cacheLock){Raster cached=cache.get(write.url);if(cached!=null&&cached.sample==write.sample)cached.persistedEpoch=write.epoch;}
    }catch(Exception|OutOfMemoryError ignored){}
    finally{if(unoriented!=null&&unoriented!=bitmap)unoriented.recycle();}
    synchronized(cacheLock){scheduleRasterWrite(200);}
  }
  private void promote(Raster preview,byte[] data,int width,int height,int sample){
    // Queued/cancelled previews must not pin a 10-60 MB encoded PNG each.
    final java.lang.ref.WeakReference<byte[]> encodedHint=new java.lang.ref.WeakReference<>(data);
    final int priority;final CompletableFuture<Raster> completion;
    synchronized(cacheLock){if(preview.promoting||preview.refinementAttempts>=3||SystemClock.uptimeMillis()<preview.retryAfter)return;preview.promoting=true;preview.clearFuture=completion=new CompletableFuture<>();priority=pinned.contains(preview.url)?0:1;}
    // A visible page's clear bitmap must not wait behind neighbour decoding.
    foreground.execute(priority,()->{
      try(Closeable body=library.foregroundBody()){
        checkWork(preview.request);synchronized(cacheLock){if(cache.get(preview.url)!=preview)throw new ReaderCancelledException();}
        byte[] encoded=encodedHint.get();if(encoded==null)encoded=library.readerImage(preview.url);
        checkWork(preview.request);
        long started=SystemClock.uptimeMillis();Bitmap bitmap=orient(decodeRaster(preview.url,encoded,sample,library.readerRaster(preview.url,sample),()->checkWork(preview.request),width,height,preview.orientation),preview.orientation);
        Raster full=new Raster(preview.url,bitmap,width,height,sample,preview.orientation);full.request=preview.request;full.persistable=preview.persistable;bitmap.setHasMipMap(true);prepareRasterTexture(full);
        synchronized(cacheLock){checkWork(preview.request);if(cache.get(preview.url)!=preview)throw new ReaderCancelledException();cache.put(preview.url,full);bytes+=bitmap.getAllocationByteCount()-preview.bitmap.getAllocationByteCount();bitmapDecodes++;refinements++;decodeMs+=SystemClock.uptimeMillis()-started;trim();}
        completion.complete(full);
        post(()->{if(current!=null)for(Slot slot:current.slots)if(slot.raster==preview){slot.raster=full;rememberVisibleRaster(full);}if(pendingFrame!=null)for(Slot slot:pendingFrame.slots)if(slot.raster==preview)slot.raster=full;invalidate();});
      }catch(Exception|OutOfMemoryError error){
        completion.completeExceptionally(error);
        synchronized(cacheLock){
          boolean cancelled=!validGeneration(preview.request.generation)||(preview.request.seek>=0&&preview.request.seek!=seekGeneration)||error.getMessage()!=null&&error.getMessage().contains("已取消");
          if(cancelled)refinementCancellations++;
          else{refinementFailures++;preview.refinementAttempts++;preview.retryAfter=SystemClock.uptimeMillis()+250L*preview.refinementAttempts;android.util.Log.w("OmiComic","Clear page refinement failed (attempt "+preview.refinementAttempts+")",error);
            if(preview.refinementAttempts==3)post(()->{if(active&&current!=null)for(Slot slot:current.slots)if(slot.raster==preview){android.widget.Toast.makeText(getContext(),"此页清晰图加载失败，请重新打开漫画重试。",android.widget.Toast.LENGTH_LONG).show();break;}});
          }
        }
      }finally{
        synchronized(cacheLock){preview.promoting=false;}
        postDelayed(this::refineVisiblePages,Math.max(0,preview.retryAfter-SystemClock.uptimeMillis()));
      }
    });
  }
  private void refineVisiblePages(){
    if(stopped||!active||current==null||pendingFrame!=null)return;
    for(Slot slot:current.slots){Raster raster=slot.raster;if(raster==null||!raster.preview)continue;
      synchronized(cacheLock){
        if(cache.get(raster.url)!=raster)continue;
        if(raster.request.generation!=generation||raster.request.seek!=seekGeneration){raster.refinementAttempts=0;raster.retryAfter=0;}
        raster.request.generation=generation;raster.request.seek=seekGeneration;
      }
      promote(raster,null,raster.orientation>=5?raster.height:raster.width,raster.orientation>=5?raster.width:raster.height,raster.fullSample);
    }
  }
  private static Matrix orientationMatrix(int orientation){Matrix matrix=new Matrix();switch(orientation){case 2:matrix.setScale(-1,1);break;case 3:matrix.setRotate(180);break;case 4:matrix.setScale(1,-1);break;case 5:matrix.setRotate(90);matrix.postScale(-1,1);break;case 6:matrix.setRotate(90);break;case 7:matrix.setRotate(-90);matrix.postScale(-1,1);break;case 8:matrix.setRotate(-90);break;}return matrix;}
  private static Bitmap orient(Bitmap source,int orientation){if(orientation==1)return source;Bitmap rotated=Bitmap.createBitmap(source,0,0,source.getWidth(),source.getHeight(),orientationMatrix(orientation),true);return rotated;}
  private byte[] preview(String url)throws IOException{
    Raster raster;synchronized(cacheLock){raster=cache.get(url);}
    if(raster==null||raster.preview||raster.bitmap.isRecycled()||stopped)return null;
    // This runs on WebView's media worker, never the Android UI thread. The
    // reader owns the source bitmap; only the small temporary bitmap is freed.
    Bitmap source=raster.bitmap;float factor=Math.min(1f,480f/Math.max(source.getWidth(),source.getHeight()));
    Bitmap small=Bitmap.createScaledBitmap(source,Math.max(1,Math.round(source.getWidth()*factor)),Math.max(1,Math.round(source.getHeight()*factor)),true);
    try{
      ByteArrayOutputStream output=new ByteArrayOutputStream();
      if(!small.compress(Bitmap.CompressFormat.JPEG,80,output))throw new IOException("预览生成失败。");
      synchronized(cacheLock){previewHits++;}return output.toByteArray();
    }finally{if(small!=source)small.recycle();}
  }
  // Bridge URLs outlive bitmaps. Coalesce a trim into one UI-thread event
  // and omit anything that was republished before delivery.
  private final Set<String> evicted=new HashSet<>();
  private void notifyEviction(String url){
    if(swipeListener==null||!active)return;
    boolean schedule=evicted.isEmpty();
    evicted.add(url);
    if(schedule)post(()->{
      JSONObject data=new JSONObject();
      synchronized(cacheLock){
        evicted.removeAll(cache.keySet());
        if(evicted.isEmpty())return;
        try{data.put("session",session).put("urls",new JSONArray(evicted));}
        catch(JSONException ignored){return;}
        finally{evicted.clear();}
      }
      if(!stopped&&active&&swipeListener!=null)swipeListener.send("native-reader-evict",data);
    });
  }
  private void trim(){
    // Visible pages stay pinned even with caching disabled. Do not recycle a
    // bitmap still referenced by a queued hardware display list.
    // Evict outside the moving window first, then its farthest/lowest-priority
    // neighbour. Loading a distant page must not evict the very next page.
    Iterator<Map.Entry<String,Tile>> ti=tiles.entrySet().iterator();
    while((tileBytes>tileBudget()||bytes+tileBytes+displayBytes+adjustedBytes+previewBytes>budget)&&ti.hasNext()){
      Map.Entry<String,Tile> tile=ti.next();if(visibleTiles.contains(tile.getKey()))continue;
      tileBytes-=tile.getValue().bitmap.getAllocationByteCount();ti.remove();
    }
    List<Raster> candidates=new ArrayList<>(cache.values());
    candidates.sort((a,b)->Integer.compare(workingKeys.getOrDefault(b.request==null?"":b.request.key,Integer.MAX_VALUE),workingKeys.getOrDefault(a.request==null?"":a.request.key,Integer.MAX_VALUE)));
    long now=SystemClock.uptimeMillis();
    for(Raster raster:candidates){if(bytes+tileBytes+displayBytes+adjustedBytes+previewBytes<=budget)break;if(pinned.contains(raster.url)||(raster.request!=null&&visibleKeys.contains(raster.request.key))||(cache.size()<=2&&now-raster.created<1500))continue;cache.remove(raster.url);notifyEviction(raster.url);bytes-=raster.bitmap.getAllocationByteCount();}
  }
  private static String panoramaAxis(Frame frame){
    return frame.panoramaConfig==null?null:frame.panoramaConfig.vertical?"width":"height";
  }
  private void reheatAdjacentPage(){
    if(stopped||!active||current==null||!current.panorama)return;
    final String fitAxis=panoramaAxis(current);
    final String url,key,attempt;final long expected=generation,seek=seekGeneration;final int width=getWidth(),height=getHeight();
    synchronized(cacheLock){
      if(!reheating.isEmpty())return;
      String candidate=null,workKey=null;int candidateRank=3;
      for(Map.Entry<String,String> entry:pageKeys.entrySet()){
        int rank=workingKeys.getOrDefault(entry.getValue(),-1);
        if(rank<1||rank>=candidateRank||cache.containsKey(entry.getKey())||pending.containsKey(entry.getKey())||!rasterSizes.containsKey(entry.getKey()))continue;
        candidate=entry.getKey();workKey=entry.getValue();candidateRank=rank;
      }
      if(candidate==null)return;
      long reserved=displayBytes;for(String visible:pinned){Raster raster=cache.get(visible);if(raster!=null)reserved+=raster.bitmap.getAllocationByteCount();}
      for(Map.Entry<String,Tile> entry:tiles.entrySet())if(visibleTiles.contains(entry.getKey()))reserved+=entry.getValue().bitmap.getAllocationByteCount();
      if(reserved+rasterSizes.get(candidate)>budget)return;
      url=candidate;key=workKey;attempt=expected+":"+url+":"+pinned.hashCode();
      if(attempt.equals(lastReheat))return;lastReheat=attempt;reheating=url;
    }
    // The web URL can outlive its evicted native bitmap. Refill only the next
    // previously prepared page when a visible body leaves the screen; do not
    // wait for another bridge read after that page has already become visible.
    // The second upcoming page also needs a lead while current/next are pinned.
    prefetch.execute(0,()->{
      try{
        synchronized(cacheLock){if(stopped||expected!=generation||workingKeys.getOrDefault(key,99)>2||cache.containsKey(url))return;}
        Raster raster=requestRaster(url,width,height,expected,seek,key,true,true,false,fitAxis).get();
        synchronized(cacheLock){if(expected==generation){rasterSizes.put(url,(long)raster.bitmap.getAllocationByteCount());windowReheats++;}}
      }catch(Exception|OutOfMemoryError ignored){/* Foreground retains the normal retry/error path. */}
      finally{synchronized(cacheLock){if(reheating.equals(url))reheating="";}post(()->{if(expected==generation)reheatAdjacentPage();});}
    });
  }
  // Two physical-screen regions must fit for a sharp replacement. Charge them
  // to the same reader budget; evict speculative bodies before reducing detail.
  private long tileBudget(){
    synchronized(cacheLock){
      long visibleBodies=0;for(String url:pinned){Raster raster=cache.get(url);if(raster!=null)visibleBodies+=raster.bitmap.getAllocationByteCount();}
      // Reserve the actual visible bodies, then let detail use the remaining
      // shared cache. A fixed half-budget rejected a valid sharp region on
      // 64 MiB devices even when evicting one speculative body made it fit.
      return Math.min(48L*1024*1024,Math.max(4L*1024*1024,budget-visibleBodies-displayBytes));
    }
  }
  private static void readSlots(Frame frame,JSONArray slots,float factor)throws JSONException{
    readSlots(frame,slots,factor,48);
  }
  private static void readSlots(Frame frame,JSONArray slots,float factor,int limit)throws JSONException{
    for(int i=0;i<slots.length()&&i<limit;i++){
      JSONObject item=slots.getJSONObject(i);
      Slot slot=new Slot();
      slot.url=item.getString("url");
      slot.rect=rasterRect(item.getJSONArray("rect"),factor);
      slot.clip=item.has("clip")?rasterRect(item.getJSONArray("clip"),factor):null;
      slot.half=item.optString("half","");
      slot.alpha=(float)item.optDouble("alpha",1);
      slot.target=item.optBoolean("target");
      if(item.has("anchor")||i>0&&item.optBoolean("joinPrevious")){
        RectF previous=item.has("anchor")?rasterRect(item.getJSONArray("anchor"),factor):frame.slots.get(i-1).rect;
        slot.rect.offsetTo(previous.right,slot.rect.top);
        if(i<frame.expected.size())frame.expected.get(i).set(slot.rect);
      }
      frame.slots.add(slot);
    }
  }

  private static final class PanoramaConfig {
    final String anchorKey;
    final boolean enabled,vertical,rtl;
    final float factor;
    final int minDelta,maxDelta;
    final RectF safeArea;
    final Frame strip=new Frame();
    PanoramaConfig(JSONObject data,float factor,RectF clip)throws JSONException{
      this.factor=factor;
      anchorKey=data.getString("anchorKey");
      enabled=data.optBoolean("enabled");
      vertical=data.optBoolean("vertical");
      rtl=data.optBoolean("rtl");
      minDelta=Math.round((float)data.getDouble("minDelta")*factor);
      maxDelta=Math.round((float)data.getDouble("maxDelta")*factor);
      safeArea=rect(data.getJSONArray("safeArea"),factor);
      strip.clip=clip;
      readSlots(strip,data.getJSONArray("strip"),factor,97);
    }
  }

  private static final class Side {
    final Frame frame;
    final int direction,token;
    final String key;
    final boolean pending;
    Side(JSONObject data,float factor,RectF clip)throws JSONException{
      direction=data.getInt("direction");
      token=data.optInt("token");
      key=data.optString("key");
      pending="pending".equals(data.optString("kind"));
      if(pending||"native".equals(data.optString("kind"))){
        frame=new Frame();
        frame.clip=clip;
        readRotation(frame,data,factor);
        JSONArray slots=data.optJSONArray("slots");
        if(slots!=null)readSlots(frame,slots,factor);
      }else frame=null; // Only a book boundary has no frame.
    }
    Side(Frame departed,SwipeConfig old,int direction){
      frame=departed;
      this.direction=direction;
      token=old.pageToken;
      key=old.pageKey;
      pending=departed.slots.isEmpty();
    }
    static Side parse(JSONObject data,float factor,RectF clip)throws JSONException{
      if(data==null)return null;
      String kind=data.optString("kind");
      return "boundary".equals(kind)||"pending".equals(kind)||"native".equals(kind)&&data.getJSONArray("slots").length()>0
        ?new Side(data,factor,clip):null;
    }
  }
  private static final class SwipeConfig {
    final RectF safeArea;
    final String pageKey;
    final int pageToken;
    final boolean chained;
    final Side left,right,left2,right2;
    SwipeConfig(String pageKey,JSONObject data,float factor,RectF clip)throws JSONException{
      this.pageKey=pageKey;
      pageToken=data.optInt("pageToken");
      chained=false;
      safeArea=rect(data.getJSONArray("safeArea"),factor);
      left=Side.parse(data.optJSONObject("left"),factor,clip);
      right=Side.parse(data.optJSONObject("right"),factor,clip);
      left2=Side.parse(data.optJSONObject("left2"),factor,clip);
      right2=Side.parse(data.optJSONObject("right2"),factor,clip);
    }
    SwipeConfig(SwipeConfig old,Side target,Frame departed){
      pageKey=target.key;
      pageToken=target.token;
      chained=true;
      safeArea=old.safeArea;
      Side back=target.frame!=null&&Math.abs(departed.rotation-target.frame.rotation)>0.001f
        ?null:new Side(departed,old,-target.direction);
      boolean forward=target==old.right;
      left=forward?back:old.left2;
      right=forward?old.right2:back;
      left2=forward?old.left:null;
      right2=forward?null:old.right;
    }
    Side side(float travel){return travel>0?left:right;}
  }

  interface SwipeListener {void send(String event,JSONObject data);}
  private SwipeListener swipeListener;
  void setSwipeListener(SwipeListener listener){swipeListener=listener;}
  private final Scroller scroller;
  private final float density,slopPx;
  private final int maxFlingVelocity;
  private VelocityTracker velocity;
  private int activePointerId,swipeOffsetPx,destination;
  private float downX,downY,dragOriginPx,slopOffset,travel,releaseVelocity,lastMoveX,lastMoveDx;
  private Frame swipeBase;
  private Frame swipeNeighbour;
  private Side swipeNeighbourSide,landing;
  private final RectF swipeDrawRect=new RectF(),swipeClipRect=new RectF();
  private final Set<String> preparedSides=new HashSet<>();
  private boolean swipeDragging;
  private String awaitingCommitKey;
  private long commitSequence,awaitingCommitSeq,commitDeadline;
  private JSONObject deferredGeometry,commitFallbackGeometry;
  // Offset is relative to the last acknowledged DOM pose. The cumulative
  // physical totals let React coalesce several sync messages into one frame.
  private Frame panoramaBase;
  // UI thread only. Keep the last drawable pose independent of mutable strip
  // bindings. Reuse slot storage and share the bitmaps, never copy their pixels.
  private final Frame panoramaFallback=new Frame();
  private void rememberPanoramaSlot(int index,Slot source,Bitmap bitmap,int dx,int dy){
    if(index==panoramaFallback.slots.size())panoramaFallback.slots.add(new Slot());
    Slot saved=panoramaFallback.slots.get(index);
    if(saved.rect==null)saved.rect=new RectF();
    saved.rect.set(source.rect);saved.rect.offset(dx,dy);
    if(source.clip==null)saved.clip=null;
    else{
      if(saved.clip==null)saved.clip=new RectF();
      saved.clip.set(source.clip);saved.clip.offset(dx,dy);
    }
    saved.alpha=source.alpha;saved.drawBitmap=bitmap;
  }
  private boolean panoramaCandidate,panoramaDragging,panoramaFlinging,panoramaTickPosted;
  private int panoramaOffsetPx,panoramaTotal,panoramaSent,panoramaBoundary;
  private double panoramaPosition,panoramaSpeed,panoramaTau;
  private float panoramaLastPos,panoramaLastDelta;
  private long panoramaTime,lastSyncTime,syncSeq,lastRebasedAck,panoramaLastMove;
  private final NavigableMap<Long,Integer> panoramaAcks=new TreeMap<>();
  private final Runnable panoramaSettleTimeout=()->{
    if(panoramaBase!=null&&!panoramaDragging&&!panoramaFlinging){
      resetPanorama();
      invalidate();
    }
  };
  private final Runnable finishPanoramaAfterDraw=()->{
    if(panoramaFlinging)settlePanorama();
  };
  private final Runnable panoramaTick=()->{
    panoramaTickPosted=false;
    if(!panoramaFlinging)return;
    bindPanoramaPixels();
    syncPanorama(false);
  };

  private boolean panoramaEnabled(Frame frame){
    return frame!=null&&frame.panorama&&frame.panoramaConfig!=null&&frame.panoramaConfig.enabled
      &&frame.zoom<=1.001f&&!frame.restoring&&!frame.scrubbing;
  }
  boolean draggingPanorama(){return panoramaDragging;}
  private void resetPanorama(){
    removeCallbacks(panoramaSettleTimeout);
    if(panoramaCandidate||panoramaDragging)releaseTracker();
    removeCallbacks(finishPanoramaAfterDraw);
    removeCallbacks(panoramaTick);
    panoramaCandidate=panoramaDragging=panoramaFlinging=panoramaTickPosted=false;
    panoramaBase=null;
    panoramaFallback.slots.clear();
    panoramaAcks.clear();
    panoramaPosition=panoramaSpeed=0;
    panoramaOffsetPx=panoramaTotal=panoramaSent=panoramaBoundary=0;
    lastRebasedAck=0;
  }
  private boolean beginPanorama(MotionEvent event,Frame frame){
    PanoramaConfig config=frame.panoramaConfig;
    if(!config.safeArea.contains(event.getX(),event.getY()))return false;
    removeCallbacks(panoramaSettleTimeout);
    boolean caught=panoramaFlinging;
    if(caught){
      removeCallbacks(finishPanoramaAfterDraw);
      panoramaFlinging=false;
      panoramaPosition=panoramaOffsetPx;
    }
    velocity=VelocityTracker.obtain();
    trackPointer(event,0,0);
    panoramaLastPos=config.vertical?downY:downX;
    panoramaLastDelta=0;
    panoramaLastMove=event.getEventTime();
    panoramaBoundary=0;
    panoramaSpeed=0;
    panoramaCandidate=!caught;
    panoramaDragging=caught;
    lastSyncTime=SystemClock.uptimeMillis();
    return caught;
  }
  private boolean cancelPanoramaCandidate(){
    panoramaCandidate=false;
    releaseTracker();
    // A tap or cross-axis gesture may have interrupted the final ACK wait.
    if(panoramaBase!=null)postDelayed(panoramaSettleTimeout,500);
    return false;
  }
  private boolean interceptPanorama(MotionEvent event){
    Frame base=panoramaBase!=null?panoramaBase:current;
    if(event.getActionMasked()!=MotionEvent.ACTION_MOVE||event.getPointerCount()!=1||!panoramaEnabled(base)){
      return cancelPanoramaCandidate();
    }
    velocity.addMovement(event);
    boolean vertical=base.panoramaConfig.vertical;
    float x=Math.abs(event.getX()-downX),y=Math.abs(event.getY()-downY);
    float axis=vertical?y:x,cross=vertical?x:y;
    if(cross>=slopPx&&cross>axis)return cancelPanoramaCandidate();
    if(axis<slopPx||axis<=cross)return false;
    if(panoramaBase==null){
      for(Slot slot:base.slots)if(slot.raster!=null&&slot.alpha>0&&RectF.intersects(slot.rect,base.clip))
        rememberPanoramaSlot(panoramaFallback.slots.size(),slot,slot.raster.bitmap,0,0);
    }
    panoramaBase=base;
    pendingFrame=null;
    panoramaCandidate=false;
    panoramaDragging=true;
    panoramaLastMove=event.getEventTime();
    movePanorama(vertical?event.getY():event.getX());
    return true;
  }
  private void movePanorama(float pos){
    PanoramaConfig config=panoramaBase.panoramaConfig;
    float delta=pos-panoramaLastPos;
    if(Math.abs(delta)>=.5f)panoramaLastDelta=delta;
    panoramaLastPos=pos;
    velocity.computeCurrentVelocity(1000,maxFlingVelocity);
    panoramaSpeed=(config.vertical?velocity.getYVelocity(activePointerId):velocity.getXVelocity(activePointerId))/1000d;
    double overflow=panoramaPosition-panoramaOffsetPx;
    if(overflow!=0&&delta*overflow<0)panoramaPosition=panoramaOffsetPx+delta;
    else panoramaPosition+=delta;
    panoramaOffsetPx=Math.max(config.minDelta,Math.min(config.maxDelta,(int)Math.round(panoramaPosition)));
    double pull=panoramaPosition-panoramaOffsetPx;
    int sign=!config.vertical&&config.rtl?-1:1;
    panoramaBoundary=Math.abs(pull)>=40*config.factor?(pull<0?sign:-sign):0;
    bindPanoramaPixels();
    invalidate();
    syncPanorama(false);
  }
  private boolean touchPanorama(MotionEvent event){
    int action=event.getActionMasked(),index=event.findPointerIndex(activePointerId);
    PanoramaConfig config=panoramaBase.panoramaConfig;
    if(action==MotionEvent.ACTION_POINTER_DOWN||action==MotionEvent.ACTION_CANCEL||index<0){
      panoramaBoundary=0;
      settlePanorama();
      return action!=MotionEvent.ACTION_POINTER_DOWN;
    }
    float pos=config.vertical?event.getY(index):event.getX(index);
    if(action==MotionEvent.ACTION_MOVE){
      velocity.addMovement(event);
      panoramaLastMove=event.getEventTime();
      movePanorama(pos);
    }else if(action==MotionEvent.ACTION_UP){
      if((pos-panoramaLastPos)*panoramaLastDelta>0)movePanorama(pos);
      velocity.computeCurrentVelocity(1000,maxFlingVelocity);
      panoramaSpeed=(config.vertical?velocity.getYVelocity(activePointerId):velocity.getXVelocity(activePointerId))/1000d;
      if(event.getEventTime()-panoramaLastMove>=120)panoramaSpeed=0;
      double speed=Math.abs(panoramaSpeed/config.factor);
      if(speed<=.015||panoramaSpeed<0&&panoramaOffsetPx<=config.minDelta||panoramaSpeed>0&&panoramaOffsetPx>=config.maxDelta){
        settlePanorama();
      }else{
        releaseTracker();
        panoramaDragging=false;
        panoramaFlinging=true;
        panoramaPosition=panoramaOffsetPx;
        panoramaTau=240+160*Math.min(1,speed/4);
        panoramaTime=SystemClock.uptimeMillis();
        postInvalidateOnAnimation();
      }
    }
    return true;
  }
  private void settlePanorama(){
    releaseTracker();
    panoramaCandidate=panoramaDragging=panoramaFlinging=false;
    panoramaPosition=panoramaOffsetPx;
    panoramaSpeed=0;
    // A layout change can drop the final ACK. Bound the held pose.
    postDelayed(panoramaSettleTimeout,500);
    syncPanorama(true);
    invalidate();
  }
  private void syncPanorama(boolean settling){
    if(swipeListener==null||panoramaBase==null)return;
    PanoramaConfig config=panoramaBase.panoramaConfig;
    long now=SystemClock.uptimeMillis();
    int total=panoramaTotal+panoramaOffsetPx,delta=total-panoramaSent;
    if(!settling&&(delta==0||now-lastSyncTime<80&&Math.abs(delta)<(config.vertical?getHeight():getWidth())/3f))return;
    try{
      long seq=++syncSeq;
      panoramaAcks.put(seq,total);
      panoramaSent=total;
      lastSyncTime=now;
      swipeListener.send("native-panorama-sync",new JSONObject().put("session",session).put("anchorKey",config.anchorKey)
        .put("syncSeq",seq).put("deltaCssPx",delta/(double)config.factor).put("velocityCss",panoramaSpeed/config.factor)
        .put("settling",settling).put("boundaryDirection",settling?panoramaBoundary:0));
    }catch(JSONException invalid){android.util.Log.w("OmiComic","Panorama sync",invalid);}
  }
  private boolean rebasePanorama(Frame next,long ack){
    PanoramaConfig config=next.panoramaConfig,old=panoramaBase.panoramaConfig;
    if(!panoramaEnabled(next)||!old.anchorKey.equals(config.anchorKey)||old.vertical!=config.vertical||old.rtl!=config.rtl){
      resetPanorama();
      return false;
    }
    if(ack<lastRebasedAck||ack>syncSeq)return true;
    Integer total=panoramaAcks.get(ack);
    if(total!=null){
      int applied=total-panoramaTotal;
      panoramaTotal=total;
      panoramaOffsetPx-=applied;
      panoramaPosition-=applied;
      panoramaAcks.headMap(ack,true).clear();
      lastRebasedAck=ack;
    }
    if(!panoramaDragging&&!panoramaFlinging&&panoramaAcks.isEmpty()){
      // If a neighbour is still missing, retain the last translated position
      // instead of revealing the old pre-drag frame behind it.
      Frame held=new Frame();
      held.clip=next.clip;held.panorama=true;held.panoramaConfig=config;
      for(Slot slot:config.strip.slots)if(RectF.intersects(slot.rect,next.clip)){
        synchronized(cacheLock){slot.raster=cachedBody(slot.url);}
        if(slot.raster!=null)held.slots.add(slot);
      }
      bindPanoramaUnderlay(held);
      if(!held.slots.isEmpty()||held.panoramaUnderlay!=null)current=held;
      boolean observing=panoramaCandidate;
      panoramaCandidate=false;
      resetPanorama();
      panoramaCandidate=observing;
      return false;
    }
    panoramaBase=next;
    synchronized(cacheLock){
      pinned.clear();
      for(Slot slot:config.strip.slots)if(RectF.intersects(slot.rect,next.clip))pinned.add(slot.url);
      refreshBodyPriorities();
    }
    bindPanoramaPixels();
    invalidate();
    return true;
  }
  // Bind near pixels on the UI thread outside draw. Do not keep evicted
  // bitmaps alive for the entire mounted strip.
  private void bindPanoramaPixels(){
    PanoramaConfig config=panoramaBase.panoramaConfig;
    RectF clip=panoramaBase.clip;
    float start=(config.vertical?clip.top-clip.height():clip.left-clip.width())-panoramaOffsetPx;
    float end=(config.vertical?clip.bottom+clip.height():clip.right+clip.width())-panoramaOffsetPx;
    for(Slot slot:config.strip.slots){
      if((config.vertical?slot.rect.bottom:slot.rect.right)<=start||(config.vertical?slot.rect.top:slot.rect.left)>=end){
        slot.raster=null;slot.drawBitmap=null;
        continue;
      }
      if(slot.raster==null){
        boolean visible;
        synchronized(cacheLock){
          slot.raster=cachedBody(slot.url);
          visible=pinned.contains(slot.url);
          if(slot.raster==null)slot.drawBitmap=null;
        }
        if(slot.raster==null){
          if(visible&&slot.drawBitmap==null)reloadBody(slot,panoramaBase);
          continue;
        }
      }
      slot.drawBitmap=NativeImageAdjustments.changed(effects)?adjust(rasterAdjustmentKey(slot.raster),slot.raster.bitmap):slot.raster.bitmap;
    }
  }
  private void drawPanorama(Canvas canvas){
    PanoramaConfig config=panoramaBase.panoramaConfig;
    if(panoramaFlinging){
      long now=SystemClock.uptimeMillis();
      double decay=Math.exp(-(now-panoramaTime)/panoramaTau);
      panoramaTime=now;
      panoramaPosition+=panoramaSpeed*panoramaTau*(1-decay);
      panoramaSpeed*=decay;
      panoramaOffsetPx=Math.max(config.minDelta,Math.min(config.maxDelta,(int)Math.round(panoramaPosition)));
      if(Math.abs(panoramaSpeed/config.factor)<.015||panoramaPosition<=config.minDelta||panoramaPosition>=config.maxDelta){
        post(finishPanoramaAfterDraw);
      }else{
        if(!panoramaTickPosted){panoramaTickPosted=true;post(panoramaTick);}
        postInvalidateOnAnimation();
      }
    }
    int dx=config.vertical?0:panoramaOffsetPx,dy=config.vertical?panoramaOffsetPx:0;
    canvas.save();
    canvas.clipRect(panoramaBase.clip);
    int drawn=0;
    for(int i=0;i<config.strip.slots.size();i++){
      Slot slot=config.strip.slots.get(i);
      if(slot.drawBitmap==null)continue;
      swipeDrawRect.set(slot.rect);
      swipeDrawRect.offset(dx,dy);
      if(slot.alpha<=0||!RectF.intersects(swipeDrawRect,panoramaBase.clip))continue;
      if(slot.clip!=null){
        swipeClipRect.set(slot.clip);
        swipeClipRect.offset(dx,dy);
        if(!RectF.intersects(swipeClipRect,panoramaBase.clip)||!RectF.intersects(swipeClipRect,swipeDrawRect))continue;
        canvas.save();
        canvas.clipRect(swipeClipRect);
      }
      pagePaint.setAlpha(Math.round(slot.alpha*255));
      canvas.drawBitmap(slot.drawBitmap,null,swipeDrawRect,pagePaint);
      if(slot.clip!=null)canvas.restore();
      rememberPanoramaSlot(drawn++,slot,slot.drawBitmap,dx,dy);
    }
    if(drawn==0)drawSwipeGroup(canvas,panoramaFallback,0);
    else while(panoramaFallback.slots.size()>drawn)panoramaFallback.slots.remove(panoramaFallback.slots.size()-1);
    canvas.restore();
    drawnFrames++;
  }

  private final Runnable finishAfterDraw=this::finishSwipe;
  private final Runnable commitTimeoutRunnable=this::onCommitTimeout;
  private void onCommitTimeout(){
    if(swipeBase!=null){postDelayed(commitTimeoutRunnable,200);return;}
    JSONObject fallback=commitFallbackGeometry;
    clearCommit();
    if(fallback!=null&&queuedGeometry==null)applyFrame(fallback);
  }
  private void clearCommit(){
    removeCallbacks(commitTimeoutRunnable);
    awaitingCommitSeq=0;
    awaitingCommitKey=null;
    commitFallbackGeometry=null;
  }
  private void releaseTracker(){
    if(velocity!=null)velocity.recycle();
    velocity=null;
    swipeDragging=false;
  }
  private void stopSettle(){
    removeCallbacks(finishAfterDraw);
    scroller.forceFinished(true);
    landing=null;
  }
  void cancelSwipe(){
    if(panoramaDragging||panoramaFlinging){panoramaBoundary=0;settlePanorama();return;}
    if(swipeBase!=null||velocity!=null)resetSwipe();
  }
  private void resetSwipe(){
    resetPanorama();
    releaseTracker();
    stopSettle();
    clearCommit();
    deferredGeometry=null;
    if(swipeBase!=null)restoreRestingFrame(swipeBase);
  }
  @Override protected void onSizeChanged(int w,int h,int oldW,int oldH){
    super.onSizeChanged(w,h,oldW,oldH);
    resetSwipe();
    if(current!=null){current.swipe=null;current.panoramaConfig=null;}
    if(pendingFrame!=null){pendingFrame.swipe=null;pendingFrame.panoramaConfig=null;}
    queuedGeometry=null;
  }
  private void trackPointer(MotionEvent e,int index,float origin){
    activePointerId=e.getPointerId(index);
    lastMoveX=downX=e.getX(index);
    lastMoveDx=0;
    downY=e.getY(index);
    dragOriginPx=travel=origin;
    slopOffset=0;
    velocity.clear();
    velocity.addMovement(e);
  }
  // A same-page ACK can still be waiting for one evicted bitmap. Its
  // incoming geometry must not take the chained controls away from the user.
  private boolean pendingNavigation(){
    return pendingFrame!=null&&(current==null||current.swipe==null||!current.swipe.chained
      ||pendingFrame.swipe==null||!current.swipe.pageKey.equals(pendingFrame.swipe.pageKey));
  }
  boolean trackingSwipe(){return velocity!=null;}
  boolean onInterceptSwipeTouch(MotionEvent e){
    int action=e.getActionMasked();
    if(action==MotionEvent.ACTION_DOWN){
      boolean settling=swipeBase!=null&&!swipeDragging;
      releaseTracker();
      panoramaCandidate=false;
      Frame panorama=panoramaBase!=null?panoramaBase:current;
      if(active&&panoramaEnabled(panorama))return beginPanorama(e,panorama);
      if(settling&&destination!=0&&landing!=null&&Math.abs(destination-swipeOffsetPx)<=getWidth()*.18f
          &&swipeBase.swipe!=null&&swipeBase.swipe.safeArea.contains(e.getX(),e.getY()))finishSwipe();
      Frame base=swipeBase!=null?swipeBase:current;
      if(!active||base==null||base.swipe==null||!base.swipe.safeArea.contains(e.getX(),e.getY())
          ||swipeBase==null&&(pendingNavigation()||queuedGeometry!=null&&awaitingCommitSeq==0))return false;
      velocity=VelocityTracker.obtain();
      float origin=swipeOffsetPx;
      if(swipeBase!=null){
        stopSettle();
        selectNeighbour(base.swipe.side(origin));
        if(swipeNeighbourSide!=null&&swipeNeighbour==null)origin/=Math.max(.01f,.35f-Math.abs(origin)/(getWidth()*.45f));
        swipeDragging=true;
      }
      trackPointer(e,0,origin);
      return swipeDragging;
    }
    if(panoramaCandidate)return interceptPanorama(e);
    if(panoramaDragging)return true;
    if(velocity==null)return false;
    if(swipeDragging)return true;
    if(action!=MotionEvent.ACTION_MOVE||e.getPointerCount()!=1||current==null||current.swipe==null||pendingNavigation()){
      releaseTracker();
      return false;
    }
    velocity.addMovement(e);
    float dx=e.getX()-downX,dy=Math.abs(e.getY()-downY);
    if(dy>Math.max(16*density,Math.abs(dx)*1.5f)){releaseTracker();return false;}
    if(Math.abs(dx)<slopPx||Math.abs(dx)<dy)return false;
    if(current.swipe.side(dx)==null||!current.swipe.safeArea.contains(downX,downY)){
      releaseTracker();
      return false;
    }
    if(pendingFrame!=null){
      current=pendingFrame;
      pendingFrame=null;
    }
    swipeBase=current;
    bindSwipePixels(swipeBase);
    swipeDragging=true;
    slopOffset=Math.signum(dx)*slopPx;
    // ViewGroup sends this first winning MOVE only to the cancelled child.
    moveTo(e.getX());
    return true;
  }
  boolean onSwipeTouchEvent(MotionEvent e){
    if(panoramaDragging)return touchPanorama(e);
    if(!swipeDragging)return false;
    int action=e.getActionMasked(),index=e.findPointerIndex(activePointerId);
    if(action!=MotionEvent.ACTION_UP)velocity.addMovement(e);
    if(action==MotionEvent.ACTION_POINTER_UP&&index==e.getActionIndex()&&e.getPointerCount()>1){
      trackPointer(e,index==0?1:0,travel);
    }else if(action==MotionEvent.ACTION_MOVE&&index>=0){
      moveTo(e.getX(index));
    }else if(action==MotionEvent.ACTION_UP||action==MotionEvent.ACTION_CANCEL){
      boolean up=action==MotionEvent.ACTION_UP&&index>=0;
      velocity.computeCurrentVelocity(1000,maxFlingVelocity);
      releaseVelocity=up?velocity.getXVelocity(activePointerId):0;
      if(up){
        float upX=e.getX(index);
        if((upX-lastMoveX)*lastMoveDx>0)dragTo(upX);
      }
      releaseTracker();
      boolean fling=Math.abs(releaseVelocity)>300*density&&Math.abs(travel)>18*density;
      boolean commit=up&&(fling?releaseVelocity*travel>0:Math.abs(travel)>getWidth()*.22f);
      landing=commit&&swipeBase!=null&&swipeBase.swipe!=null?swipeBase.swipe.side(travel):null;
      destination=landing!=null&&landing.frame!=null?(travel>0?getWidth():-getWidth()):0;
      // Keep the incoming pixels visible on a snap-back as well.
      if(landing!=null)selectNeighbour(landing);
      startSettle();
    }
    return true;
  }
  private void moveTo(float x){
    float dx=x-lastMoveX;
    if(Math.abs(dx)>=.5f){
      lastMoveDx=dx;
      lastMoveX=x;
    }
    dragTo(x);
    invalidate();
  }
  private void dragTo(float x){
    travel=dragOriginPx+x-downX-slopOffset;
    Side side=swipeBase.swipe==null?null:swipeBase.swipe.side(travel);
    selectNeighbour(side);
    float offset=side==null?0:side.frame==null?travel*.35f/(1+Math.abs(travel)/(getWidth()*.45f))
      :Math.max(-getWidth(),Math.min(getWidth(),travel));
    swipeOffsetPx=Math.round(offset);
  }
  private static void releasePixels(Frame frame){
    if(frame!=null)for(Slot slot:frame.slots){slot.raster=null;slot.drawBitmap=null;}
  }
  private void selectNeighbour(Side side){
    if(side==swipeNeighbourSide&&swipeNeighbour==(side==null?null:side.frame))return;
    releasePixels(swipeNeighbour);
    swipeNeighbourSide=side;
    swipeNeighbour=side==null?null:side.frame;
    pendingAdjustments.clear();
    pinPages(swipeBase,swipeNeighbour);
    if(swipeNeighbour==null)return;
    failedFrameLoads.removeIf(url->!needsBody(swipeNeighbour,url)&&!needsBody(swipeBase,url));
    boolean ready=bindSwipePixels(swipeNeighbour);
    if((side.pending||!ready)&&swipeListener!=null&&preparedSides.add(side.key)){
      try{
        swipeListener.send("native-swipe-prepare",new JSONObject().put("session",session)
          .put("direction",side.direction).put("token",side.token).put("key",side.key));
      }catch(JSONException invalid){android.util.Log.w("OmiComic","Swipe prepare",invalid);}
    }
  }
  private void pinPages(Frame base,Frame neighbour){
    synchronized(cacheLock){
      pinned.clear();
      peekUrls.clear();
      if(neighbour==null)peekKeys.clear();
      for(Slot slot:base.slots)pinned.add(slot.url);
      if(neighbour!=null)for(Slot slot:neighbour.slots)if(pinned.add(slot.url))peekUrls.add(slot.url);
      refreshBodyPriorities();
      trim();
    }
  }
  // UI-thread binding only. onDraw never consults a cache while paging.
  private boolean bindSwipePixels(Frame frame){
    boolean ready=true;
    for(Slot slot:frame.slots){
      if(slot.raster==null)synchronized(cacheLock){slot.raster=cachedBody(slot.url);}
      if(slot.raster==null){
        ready=false;
        synchronized(cacheLock){
          Raster preview=previewCache.get(slot.url);
          if(preview!=null)slot.drawBitmap=preview.bitmap;
        }
        reloadBody(slot,frame);
        continue;
      }
      if(!NativeImageAdjustments.changed(effects)){slot.drawBitmap=slot.raster.bitmap;continue;}
      String key=rasterAdjustmentKey(slot.raster);
      if(frame==swipeNeighbour)pendingAdjustments.add(key);
      else visibleAdjustments.add(key);
      slot.drawBitmap=adjust(key,slot.raster.bitmap);
    }
    return ready;
  }
  private void refreshPixels(){
    if(panoramaBase!=null){bindPanoramaPixels();invalidate();return;}
    if(swipeBase!=null){
      bindSwipePixels(swipeBase);
      if(swipeNeighbour!=null)bindSwipePixels(swipeNeighbour);
    }else if(current!=null&&current.swipe!=null){
      for(Slot slot:current.slots)if(slot.raster==null){bindSwipePixels(current);break;}
    }
    if(pendingFrame!=null)commitFrame();
    invalidate();
  }
  private void startSettle(){
    int delta=destination-swipeOffsetPx;
    if(delta==0){finishSwipe();return;}
    float fraction=Math.min(1,Math.abs(delta)/(float)getWidth());
    float base=220f+120f*fraction;
    float vDuration=delta*releaseVelocity>0&&Math.abs(releaseVelocity)>300f*density
      ?5000f*Math.abs(delta)/Math.abs(releaseVelocity):base;
    int duration=Math.round(Math.max(170f,Math.min(base,vDuration)));
    scroller.startScroll(swipeOffsetPx,0,delta,0,duration);
    if(scroller.isFinished())finishSwipe();
    else postInvalidateOnAnimation();
  }
  private void restoreRestingFrame(Frame frame){
    if(frame!=swipeNeighbour)releasePixels(swipeNeighbour);
    if(frame!=swipeBase){
      releasePixels(swipeBase);
      visibleAdjustments.clear();
      visibleAdjustments.addAll(pendingAdjustments);
    }
    if(!frame.landed)for(Slot slot:frame.slots)slot.drawBitmap=null;
    preparedSides.clear();
    current=frame;
    swipeBase=swipeNeighbour=null;
    swipeNeighbourSide=null;
    pendingAdjustments.clear();
    swipeOffsetPx=0;
    pinPages(frame,null);
    invalidate();
  }
  private void finishSwipe(){
    if(swipeBase==null||swipeDragging)return;
    Side target=landing;
    stopSettle();
    JSONObject deferred=deferredGeometry;
    deferredGeometry=null;
    boolean turned=target!=null&&target.frame!=null&&swipeBase.swipe!=null;
    if(turned){
      synchronized(cacheLock){
        peekKeys.clear();
        refreshBodyPriorities();
      }
      target.frame.landed=true;
      target.frame.swipe=new SwipeConfig(swipeBase.swipe,target,swipeBase);
      swipeBase.swipe=null; // The reverse side retains geometry only.
      clearCommit();
      awaitingCommitSeq=++commitSequence;
      awaitingCommitKey=target.key;
      commitDeadline=SystemClock.uptimeMillis()+500;
      postDelayed(commitTimeoutRunnable,500);
    }
    restoreRestingFrame(turned?target.frame:swipeBase);
    if(turned){
      bindSwipePixels(current);
      warmSwipeSides(current.swipe);
    }
    else if(deferred!=null&&queuedGeometry==null)applyFrame(deferred);
    if(target==null||swipeListener==null)return;
    try{
      JSONObject data=new JSONObject().put("session",session).put("direction",target.direction);
      if(turned)data.put("key",target.key).put("token",target.token).put("commitSeq",commitSequence);
      swipeListener.send(turned?"native-swipe-commit":"native-swipe-boundary",data);
    }catch(JSONException invalid){android.util.Log.w("OmiComic","Swipe event",invalid);}
  }

  void frame(JSONObject args){
    if(!active||args.optLong("session")!=session||getWidth()==0)return;
    long sequence=args.optLong("sequence",frameSequence+1);if(sequence<=frameSequence)return;frameSequence=sequence;
    if(queuedGeometry!=null)coalescedFrames++;queuedGeometry=args;
    if(frameScheduled)return;frameScheduled=true;
    // WebView may send several geometry updates before the next display frame.
    // Draw only the latest one, rather than visibly replaying stale positions.
    post(()->{frameScheduled=false;JSONObject next=queuedGeometry;queuedGeometry=null;if(next!=null&&active&&next.optLong("session")==session)applyFrame(next);});
  }
  private void applyFrame(JSONObject args){
    try{
      String pageKey=args.optString("pageKey");
      if(awaitingCommitSeq>0){
        if(args.optLong("commitAck",0)<awaitingCommitSeq&&!pageKey.equals(awaitingCommitKey)
            &&(swipeBase!=null||SystemClock.uptimeMillis()<commitDeadline)){
          // The timeout is armed at landing, even if no frame ever arrives.
          commitFallbackGeometry=args;
          return;
        }
        clearCommit();
      }
      // React retains the previous spread while the destination is decoding.
      // An ACK for that transition must not rewind a chained native turn.
      float factor=getWidth()/(float)args.getDouble("viewportWidth");
      if(current!=null&&current.swipe!=null&&current.swipe.pageKey.equals(args.optString("retainedFor",null))){
        JSONArray partial=args.optJSONArray("pendingSlots");
        if(current.landed&&partial!=null&&partial.length()>current.slots.size()){
          Frame ready=new Frame();
          readSlots(ready,partial,factor);
          current.slots=ready.slots;
          pinPages(current,swipeNeighbour);
          bindSwipePixels(current);
          invalidate();
        }
        return;
      }
      if(swipeBase!=null){
        JSONObject config=args.optJSONObject("nativeSwipe");
        SwipeConfig old=swipeBase.swipe;
        if(old!=null&&old.pageKey.equals(pageKey)&&config!=null&&config.optBoolean("enabled")){
          SwipeConfig updated=new SwipeConfig(pageKey,config,factor,swipeBase.clip);
          // A chained base may itself have landed before decoding completed.
          if(swipeBase.slots.size()<args.getJSONArray("slots").length()){
            Frame ready=new Frame();
            ready.clip=swipeBase.clip;
            readSlots(ready,args.getJSONArray("slots"),factor);
            swipeBase=current=ready;
            bindSwipePixels(ready);
          }
          swipeBase.swipe=updated;
          float dir=swipeOffsetPx!=0?swipeOffsetPx:travel;
          Side side=swipeNeighbourSide!=null&&swipeNeighbourSide==old.left?updated.left:
            swipeNeighbourSide!=null&&swipeNeighbourSide==old.right?updated.right:
            dir!=0?updated.side(dir):null;
          if(landing!=null){
            landing=landing==old.left?updated.left:updated.right;
            if(destination!=0&&(landing==null||landing.frame==null)){
              destination=0;
              startSettle();
              if(swipeBase==null)return;
            }
          }
          selectNeighbour(side);
          warmSwipeSides(updated);
          deferredGeometry=args;
          invalidate();
          return;
        }
        resetSwipe();
      }
      Frame next=new Frame();next.clip=rect(args.getJSONArray("clip"),factor);next.panorama=args.optBoolean("panorama");next.restoring=args.optBoolean("restoring");next.scrubbing=next.panorama&&args.optBoolean("scrubbing");next.zoom=(float)Math.max(.25,Math.min(6,args.optDouble("zoom",1)));
      if(!next.panorama)readRotation(next,args,factor);
      JSONObject panorama=args.optJSONObject("nativePanorama");
      if(next.panorama&&panorama!=null&&panorama.optBoolean("enabled"))next.panoramaConfig=new PanoramaConfig(panorama,factor,next.clip);
      if(panoramaCandidate&&!panoramaEnabled(next)){panoramaCandidate=false;releaseTracker();}
      JSONArray visible=args.optJSONArray("visible");
      if(visible!=null&&!visible.toString().equals(frameVisibleKey)){
        frameVisibleKey=visible.toString();Set<String> wanted=new HashSet<>();
        for(int i=0;i<visible.length()&&i<48;i++)wanted.add(visible.optString(i));
        boolean changed;
        synchronized(cacheLock){changed=!wanted.equals(visibleKeys);if(changed){visibleKeys.clear();visibleKeys.addAll(wanted);refreshBodyPriorities();}}
        if(changed){foreground.reprioritize();prefetch.reprioritize();warmFocusedPages();}
      }
      JSONArray expected=args.optJSONArray("expected");if(expected!=null)for(int i=0;i<expected.length()&&i<48;i++)next.expected.add(rasterRect(expected.getJSONArray(i),factor));
      List<Slot> nextPreviews=new ArrayList<>();JSONArray previewRects=args.optJSONArray("previews");
      if(previewRects!=null)for(int i=0;i<previewRects.length()&&i<12;i++){JSONObject item=previewRects.getJSONObject(i);Slot p=new Slot();p.url=item.getString("url");p.rect=rect(item.getJSONArray("rect"),factor);p.clip=rect(item.getJSONArray("clip"),factor);nextPreviews.add(p);}
      if(!previews.isEmpty()||!nextPreviews.isEmpty()){previews=nextPreviews;previewOverlay.invalidate();}
      if(panoramaBase!=null&&rebasePanorama(next,args.optLong("panoramaSyncAck",panorama==null?0:panorama.optLong("syncAck"))))return;
      if(current!=null&&!panoramaEnabled(next))current.panoramaConfig=null;
      JSONArray slots=args.getJSONArray("slots");
      if(!next.panorama&&!next.restoring&&next.zoom<=1.001&&slots.length()>0&&!args.optBoolean("loading")){
        JSONObject config=args.optJSONObject("nativeSwipe");
        if(config!=null&&config.optBoolean("enabled"))next.swipe=new SwipeConfig(args.optString("pageKey"),config,factor,next.clip);
      }
      if(next.swipe==null&&current!=null)current.swipe=null;
      if(next.swipe!=null||!adjacentUrls.isEmpty())warmSwipeSides(next.swipe);
      if(next.scrubbing)awaitingScrubCompletion=true;
      // An empty DOM strip describes a pending destination, never a frame
      // that can replace the last visible panorama or disable the next drag.
      if(current!=null&&current.panorama&&panoramaEnabled(next))current.panoramaConfig=next.panoramaConfig;
      if(slots.length()==0&&(panoramaEnabled(next)||args.optBoolean("nativeExpected")||args.optBoolean("loading"))){
        pendingFrame=null;return;
      }
      synchronized(cacheLock){
        pinned.clear();if(current!=null)for(Slot slot:current.slots)pinned.add(slot.url);
        readSlots(next,slots,factor);
        for(Slot slot:next.slots){slot.raster=cachedBody(slot.url);pinned.add(slot.url);}
        Set<String> views=new HashSet<>();if(current!=null)for(Slot slot:current.slots)views.add(viewKey(slot));for(Slot slot:next.slots)views.add(viewKey(slot));plannedDetails.keySet().retainAll(views);
      }
      failedFrameLoads.removeIf(url->!needsBody(next,url));
      pendingFrame=next;commitFrame();
    }catch(Exception invalid){android.util.Log.w("OmiComic","Invalid reader geometry",invalid);}
  }
  private static RectF rect(JSONArray a,float scale)throws JSONException{return new RectF((float)a.getDouble(0)*scale,(float)a.getDouble(1)*scale,(float)a.getDouble(2)*scale,(float)a.getDouble(3)*scale);}
  private static RectF rasterRect(JSONArray a,float scale)throws JSONException{RectF r=rect(a,scale);float left=Math.round(r.left),top=Math.round(r.top);return new RectF(left,top,left+Math.round(r.width()),top+Math.round(r.height()));}
  private static void readRotation(Frame frame,JSONObject data,float factor){
    frame.rotation=(float)data.optDouble("rotation",0);
    JSONArray pivot=data.optJSONArray("rotationPivot");
    if(pivot!=null&&pivot.length()>=2&&!pivot.isNull(0)&&!pivot.isNull(1)){
      frame.pivotX=(float)pivot.optDouble(0)*factor;
      frame.pivotY=(float)pivot.optDouble(1)*factor;
    }else{
      frame.pivotX=frame.clip!=null?frame.clip.centerX():0f;
      frame.pivotY=frame.clip!=null?frame.clip.centerY():0f;
    }
  }
  private static RectF frameDetailClip(Frame frame){
    if(Math.abs(frame.rotation)<=0.001f)return frame.clip;
    android.graphics.Matrix m=new android.graphics.Matrix();
    m.setRotate(-frame.rotation,frame.pivotX,frame.pivotY);
    RectF mapped=new RectF();
    m.mapRect(mapped,frame.clip);
    return mapped;
  }
  // Presentation differs per half during a swipe; source rasters and tiles stay shared.
  private static String viewKey(Slot slot){return slot.half.isEmpty()?slot.url:slot.url+"\n"+slot.half;}
  private static boolean coversExpected(Frame frame,List<RectF> expected){
    if(expected.isEmpty())return true;
    RectF clip=frameDetailClip(frame);
    Region covered=new Region();
    for(Slot slot:frame.slots)if(slot.raster!=null&&slot.alpha>0){RectF area=new RectF(slot.rect);if(slot.clip!=null&&!area.intersect(slot.clip))continue;if(area.intersect(clip))covered.op(new Rect((int)Math.floor(area.left-.25f),(int)Math.floor(area.top-.25f),(int)Math.ceil(area.right+.25f),(int)Math.ceil(area.bottom+.25f)),Region.Op.UNION);}
    for(RectF wanted:expected){RectF area=new RectF(wanted);if(!area.intersect(clip))continue;
      Rect bounds=new Rect((int)Math.ceil(area.left),(int)Math.ceil(area.top),(int)Math.floor(area.right),(int)Math.floor(area.bottom));
      if(bounds.isEmpty())continue;Region missing=new Region(bounds);missing.op(covered,Region.Op.DIFFERENCE);if(!missing.isEmpty())return false;
    }
    return true;
  }
  // After the final motion ACK the DOM can still have only a subset of the
  // visible bodies. Keep the other slots at their destination until decoded.
  // These pixels never participate in readiness, pinning or detail planning.
  private void bindPanoramaUnderlay(Frame frame){
    if(!panoramaEnabled(frame))return;
    for(Slot slot:frame.panoramaConfig.strip.slots){
      if(slot.alpha<=0||!RectF.intersects(slot.rect,frame.clip))continue;
      boolean covered=false;
      for(Slot body:frame.slots)if(body.url.equals(slot.url)&&body.rect.equals(slot.rect)){covered=true;break;}
      if(covered)continue;
      Raster pixels;
      synchronized(cacheLock){
        pixels=cachedBody(slot.url);
      }
      if(pixels==null)continue;
      if(frame.panoramaUnderlay==null)frame.panoramaUnderlay=new Frame();
      Slot edge=new Slot();
      edge.rect=slot.rect;edge.clip=slot.clip;edge.alpha=slot.alpha;edge.drawBitmap=pixels.bitmap;
      frame.panoramaUnderlay.slots.add(edge);
    }
  }
  private void followPendingPanorama(){
    if(current==null||pendingFrame==null||!current.panorama||!pendingFrame.panorama||current.restoring||pendingFrame.restoring)return;
    if(pendingFrame.scrubbing){
      // A held progress thumb can jump beyond every old slot. Publish the
      // destination's clear bodies as they arrive instead of freezing the
      // unrelated previous page until every edge has loaded. Entry and ordinary
      // paging still require the complete frame; no low-resolution substitute.
      Frame following=new Frame();following.clip=pendingFrame.clip;following.panorama=true;following.scrubbing=true;following.zoom=pendingFrame.zoom;
      boolean targetReady=false;
      for(Slot slot:pendingFrame.slots)if(displayReady(slot.raster)){
        following.slots.add(slot);
        if(slot.target&&slot.alpha>0&&RectF.intersects(slot.rect,following.clip))targetReady=true;
      }
      if(targetReady){prepareFrameDetail(following);current=following;movingRetainedFrames++;}
      return;
    }
    // A released scrub must settle on a complete frame before ordinary panning resumes.
    if(awaitingScrubCompletion||Math.abs(current.zoom-pendingFrame.zoom)>.0001f)return;
    Map<String,Slot> latest=new HashMap<>();for(Slot slot:pendingFrame.slots)latest.put(viewKey(slot),slot);
    Slot before=null,after=null;
    for(Slot slot:current.slots){Slot next=latest.get(viewKey(slot));if(next!=null&&slot.raster!=null){before=slot;after=next;break;}}
    float dx=before==null?0:after.rect.left-before.rect.left,dy=before==null?0:after.rect.top-before.rect.top;
    Frame following=new Frame();following.clip=pendingFrame.clip;following.panorama=true;following.panoramaConfig=pendingFrame.panoramaConfig;following.zoom=pendingFrame.zoom;following.restoring=pendingFrame.restoring;Set<String> drawn=new HashSet<>();
    // Retain decoded pixels while following the latest finger position. Waiting
    // for a new neighbour must never freeze or replay the whole strip's pose.
    if(before!=null)for(Slot old:current.slots){
      Slot next=latest.get(viewKey(old)),slot=new Slot();slot.url=old.url;slot.half=old.half;slot.raster=next!=null&&displayReady(next.raster)?next.raster:old.raster;
      slot.rect=next==null?new RectF(old.rect):new RectF(next.rect);if(next==null)slot.rect.offset(dx,dy);slot.alpha=next==null?old.alpha:next.alpha;
      RectF clip=next==null?old.clip:next.clip;slot.clip=clip==null?null:new RectF(clip);if(next==null&&slot.clip!=null)slot.clip.offset(dx,dy);
      if(displayReady(slot.raster)&&RectF.intersects(slot.rect,following.clip)){following.slots.add(slot);drawn.add(viewKey(slot));}
    }
    for(Slot slot:pendingFrame.slots)if(displayReady(slot.raster)&&!drawn.contains(viewKey(slot)))following.slots.add(slot);
    bindPanoramaUnderlay(following);
    if(!following.slots.isEmpty()||following.panoramaUnderlay!=null){current=following;movingRetainedFrames++;}
  }
  // Called under cacheLock. The separate filmstrip overlay can still use previews.
  private Raster cachedBody(String url){
    Raster raster=cache.get(url);
    return raster!=null&&!raster.preview?raster:null;
  }
  private static boolean needsBody(Frame frame,String url){
    if(frame!=null)for(Slot slot:frame.slots)if(slot.url.equals(url)&&slot.raster==null)return true;
    return false;
  }
  private void reloadBody(Slot slot,Frame frame){
    String url=slot.url;
    // Reload an evicted pair at the fitted slot size. A zoomed frame keeps
    // its viewport base and lets the region decoder supply source detail.
    String fitAxis=panoramaAxis(frame);
    boolean rotatedFits;
    if(Math.abs(frame.rotation)<=0.001f){
      rotatedFits=slot.rect.width()<=getWidth()+2f&&slot.rect.height()<=getHeight()+2f;
    }else{
      double rad=Math.toRadians(Math.abs(frame.rotation));
      double c=Math.abs(Math.cos(rad)),s=Math.abs(Math.sin(rad));
      double rw=c*slot.rect.width()+s*slot.rect.height();
      double rh=s*slot.rect.width()+c*slot.rect.height();
      rotatedFits=rw<=getWidth()+2f&&rh<=getHeight()+2f;
    }
    boolean fitWindow=!frame.panorama&&frame.zoom<=1.001f&&slot.half.isEmpty()
      &&(frame.slots.size()==2||rotatedFits);
    boolean exactSlot=fitWindow&&(frame.slots.size()==2||Math.abs(frame.rotation)>0.001f);
    int width=exactSlot?Math.max(1,Math.round(slot.rect.width())):getWidth();
    int height=exactSlot?Math.max(1,Math.round(slot.rect.height())):getHeight();
    if(failedFrameLoads.contains(url))return;
    final long expected=generation,seek=seekGeneration;
    final String loadKey=expected+":"+url;
    if(!frameLoads.add(loadKey))return;
    foreground.execute(-1,()->{
      boolean wanted;
      synchronized(cacheLock){wanted=expected==generation&&pinned.contains(url);}
      if(!wanted){
        post(()->{frameLoads.remove(loadKey);if(expected==generation)refreshPixels();});
        return;
      }
      String key;boolean peek;
      synchronized(cacheLock){key=pageKeys.getOrDefault(url,"");peek=peekUrls.contains(url);}
      loadAsync(url,width,height,expected,seek,key,true,peek,fitWindow,fitAxis,(raster,error)->post(()->{
        frameLoads.remove(loadKey);
        if(!active||expected!=generation||!(needsBody(pendingFrame,url)||needsBody(current,url)||needsBody(swipeNeighbour,url)||panoramaBase!=null&&needsBody(panoramaBase.panoramaConfig.strip,url)))return;
        if(error!=null&&seek==seekGeneration&&!ReaderCancelledException.causedBy(error)){
          // Do not retry a corrupt page on every draw. Leaving and revisiting it allows a retry.
          if(failedFrameLoads.add(url)){
            android.util.Log.w("OmiComic","Clear page reload failed",error);
            android.widget.Toast.makeText(getContext(),"此页清晰图加载失败，请翻页后重试。",android.widget.Toast.LENGTH_LONG).show();
          }
        }
        refreshPixels();
      }));
    });
  }
  private void commitFrame(){
    // A completion must not publish an older request ahead of queued input.
    if(pendingFrame==null||queuedGeometry!=null)return;
    if(swipeBase!=null)return;
    boolean complete=true,targetPresent=!pendingFrame.scrubbing||pendingFrame.slots.isEmpty();
    for(Slot slot:pendingFrame.slots){
      if(slot.raster==null||slot.raster.preview){synchronized(cacheLock){slot.raster=cachedBody(slot.url);}}
      if(slot.raster==null){complete=false;reloadBody(slot,pendingFrame);}
      else if(slot.target&&slot.alpha>0&&RectF.intersects(slot.rect,pendingFrame.clip))targetPresent=true;
    }
    // A decoded body owns presentation readiness. Source detail is refinement,
    // never a motion gate: waiting for it freezes the visible pose while input
    // and inertia keep advancing, then jumps to the accumulated destination.
    // Keep decoded detail in source coordinates and move it with the body.
    complete=complete&&targetPresent&&coversExpected(pendingFrame,pendingFrame.expected);
    complete=prepareFrameAdjustments(pendingFrame)&&complete;
    if(complete&&current!=null&&!pendingFrame.restoring)prepareFrameDetail(pendingFrame);
    if(complete){
      current=pendingFrame;
      awaitingScrubCompletion=current.scrubbing;
      pendingFrame=null;
      bodyDecodes.setConcurrency(bodyDecodeLimit);
      visibleAdjustments.addAll(pendingAdjustments);
      pendingAdjustments.clear();
      synchronized(cacheLock){
        pendingDetailKeys.clear();
        pinned.clear();
        for(Slot slot:current.slots){pinned.add(slot.url);rememberVisibleRaster(slot.raster);}
        trim();
      }
      refineVisiblePages();
      reheatAdjacentPage();
    }else{
      retainedFrames++;
      followPendingPanorama();
    }
    invalidate();
  }
  private void prepareFrameDetail(Frame frame){
    List<TilePlan> plans=new ArrayList<>();Set<String> wanted=new HashSet<>();
    RectF detailClip=frameDetailClip(frame);
    for(Slot slot:frame.slots){TilePlan plan=tilePlan(slot,detailClip,tileBudget()/Math.max(1,frame.slots.size()),true);if(plan!=null){plans.add(plan);wanted.addAll(plan.keys);TilePlan ahead=plannedDetails.get(viewKey(slot));if(ahead!=null)wanted.addAll(ahead.keys);}}
    synchronized(cacheLock){pendingDetailKeys.clear();pendingDetailKeys.addAll(wanted);visibleTiles.addAll(wanted);}
    for(TilePlan plan:plans)tilesReady(plan,true);
  }
  private void drawSwipeGroup(Canvas canvas,Frame group,int dx){
    boolean rotated=Math.abs(group.rotation)>0.001f;
    if(rotated){canvas.save();canvas.rotate(group.rotation,group.pivotX+dx,group.pivotY);}
    for(int i=0;i<group.slots.size();i++){
      Slot slot=group.slots.get(i);
      if(slot.drawBitmap==null)continue;
      swipeDrawRect.set(slot.rect);
      swipeDrawRect.offset(dx,0);
      if(slot.clip!=null){
        swipeClipRect.set(slot.clip);
        swipeClipRect.offset(dx,0);
        canvas.save();
        canvas.clipRect(swipeClipRect);
      }
      pagePaint.setAlpha(Math.round(slot.alpha*255));
      canvas.drawBitmap(slot.drawBitmap,null,swipeDrawRect,pagePaint);
      if(slot.clip!=null)canvas.restore();
    }
    if(rotated)canvas.restore();
  }
  @Override protected void onDraw(Canvas canvas){
    super.onDraw(canvas);if(!active)return;canvas.drawColor(background);
    if(panoramaBase!=null){drawPanorama(canvas);return;}
    if(swipeBase!=null){
      if(!swipeDragging){
        scroller.computeScrollOffset();
        swipeOffsetPx=scroller.getCurrX();
        boolean landed=scroller.isFinished()||swipeOffsetPx==destination;
        if(landed){
          scroller.forceFinished(true);
          post(finishAfterDraw);
        }else postInvalidateOnAnimation();
      }
      canvas.save();
      canvas.clipRect(swipeBase.clip);
      drawSwipeGroup(canvas,swipeBase,swipeOffsetPx);
      if(swipeNeighbour!=null&&swipeOffsetPx!=0){
        drawSwipeGroup(canvas,swipeNeighbour,swipeOffsetPx+(swipeOffsetPx>0?-getWidth():getWidth()));
      }
      canvas.restore();
      drawnFrames++;
      return;
    }
    Frame frame=current;
    if(frame!=null&&frame.panoramaUnderlay!=null){
      canvas.save();
      canvas.clipRect(frame.clip);
      drawSwipeGroup(canvas,frame.panoramaUnderlay,0);
      canvas.restore();
      if(frame.slots.isEmpty()){drawnFrames++;return;}
    }
    if(frame==null||frame.slots.isEmpty()){emptyFrames++;return;}drawnFrames++;
    long now=SystemClock.uptimeMillis();
    if(Math.abs(frame.zoom-lastQualityZoom)>.0001f){lastQualityZoom=frame.zoom;lastZoomTime=now;}
    // Request detail on the first geometry update. Only the existing restore
    // animation retains its previous complete region; no zoom quiet period.
    boolean holdQuality=frame.restoring;
    if(frame.restoring&&!wasRestoring)restoreTilePlans=new HashMap<>(completeTilePlans);
    if(frame.restoring&&!restoreTilePlans.isEmpty())restoreQualityFrames++;
    wasRestoring=frame.restoring;
    List<TilePlan> plans=new ArrayList<>();Set<String> wanted=new HashSet<>();visibleAdjustments.clear();
    Set<String> pageUrls=new HashSet<>();
    RectF detailClip=frameDetailClip(frame);
    for(Slot slot:frame.slots){
      pageUrls.add(viewKey(slot));
      TilePresentation shown=tilePresentations.get(viewKey(slot));
      if(shown==null){shown=new TilePresentation();tilePresentations.put(viewKey(slot),shown);}
      TilePlan plan=holdQuality?atSlotOrNull(shown.current,slot):tilePlan(slot,detailClip,tileBudget()/Math.max(1,frame.slots.size()));
      plans.add(plan);if(plan!=null)wanted.addAll(plan.keys);if(slot.raster!=null)visibleAdjustments.add(rasterAdjustmentKey(slot.raster));
      if(shown.current!=null)wanted.addAll(shown.current.keys);
      if(shown.previous!=null)wanted.addAll(shown.previous.keys);
      TilePlan ahead=plannedDetails.get(viewKey(slot));if(!holdQuality&&plan!=null&&ahead!=null)wanted.addAll(ahead.keys);
    }
    tilePresentations.keySet().retainAll(pageUrls);completeTilePlans.keySet().retainAll(pageUrls);
    visibleAdjustments.addAll(wanted);
    synchronized(cacheLock){
      wanted.addAll(pendingDetailKeys);
      if(!visibleTiles.equals(wanted)){visibleTiles.clear();visibleTiles.addAll(wanted);trim();}
    }
    // Decode the next complete sharp region while the current one still covers
    // the viewport. Its keys share the existing two-region memory reservation.
    if(!holdQuality)for(int i=0;i<frame.slots.size();i++){Slot slot=frame.slots.get(i);TilePlan ahead=plannedDetails.get(viewKey(slot));if(plans.get(i)!=null&&ahead!=null)tilesReady(atSlot(ahead,slot),true);}
    canvas.save();canvas.clipRect(frame.clip);if(Math.abs(frame.rotation)>0.001f)canvas.rotate(frame.rotation,frame.pivotX,frame.pivotY);lastDrawSharp=true;
    for(int i=0;i<frame.slots.size();i++){Slot slot=frame.slots.get(i);
      Raster raster=slot.raster;
      if(raster==null){
        if(frame.landed&&slot.drawBitmap!=null){
          if(slot.clip!=null){canvas.save();canvas.clipRect(slot.clip);}
          pagePaint.setAlpha(Math.round(slot.alpha*255));
          canvas.drawBitmap(slot.drawBitmap,null,slot.rect,pagePaint);
          if(slot.clip!=null)canvas.restore();
        }
        continue;
      }
      if(slot.clip!=null){canvas.save();canvas.clipRect(slot.clip);}
      pagePaint.setAlpha(Math.round(slot.alpha*255));
      // Ordinary pages draw their original bitmap at every zoom level.
      Bitmap base=adjust(rasterAdjustmentKey(raster),raster.bitmap);
      if(base==raster.bitmap)raster.textureWarmRequested=true;
      canvas.drawBitmap(base,null,slot.rect,pagePaint);
      TilePresentation shown=tilePresentations.get(viewKey(slot));TilePlan target=plans.get(i);
      if(!sameTiles(shown.current,target)&&tilesReady(target,true)&&(target==null||coversDetail(target,slot,detailClip))){
        shown.previous=null;shown.current=target;shown.started=0;
      }
      if(shown.current!=null){pagePaint.setAlpha(Math.round(slot.alpha*255));drawTiles(canvas,atSlot(shown.current,slot),false);completeTilePlans.put(viewKey(slot),shown.current);}
      else completeTilePlans.remove(viewKey(slot));
      if(!holdQuality&&raster.sample>1&&!fitsBody(slot,raster)){
        TilePlan detail=shown.current;RectF visible=new RectF(slot.rect);visible.intersect(detailClip);if(slot.clip!=null)visible.intersect(slot.clip);
        if(detail==null)lastDrawSharp=false;
        else{Rect area=detail.regions.get(0);RectF coverage=new RectF(slot.rect.left+area.left*slot.rect.width()/raster.width,slot.rect.top+area.top*slot.rect.height()/raster.height,slot.rect.left+area.right*slot.rect.width()/raster.width,slot.rect.top+area.bottom*slot.rect.height()/raster.height);coverage.inset(-1,-1);float scale=Math.max(slot.rect.width()/raster.width,slot.rect.height()/raster.height);if(!coverage.contains(visible)||detail.density+.0001f<Math.min(1,scale)||!tilesReady(detail,false))lastDrawSharp=false;}
      }
      if(slot.clip!=null)canvas.restore();
    }
    canvas.restore();
    if(!holdQuality)restoreTilePlans.clear();
    reheatAdjacentPage();
  }
  private static boolean sameTiles(TilePlan left,TilePlan right){return left==right||left!=null&&right!=null&&left.keys.equals(right.keys);}
  private static String rasterAdjustmentKey(Raster raster){return raster.url+":"+(raster.preview?"preview":"body")+":"+raster.sample+":"+raster.bitmap.getWidth()+"x"+raster.bitmap.getHeight();}
  private boolean displayReady(Raster raster){
    if(raster==null||raster.preview)return false;
    if(!NativeImageAdjustments.changed(effects))return true;
    String key=rasterAdjustmentKey(raster);
    if(failedAdjustments.contains(key+"\n"+effectsKey))return true;
    AdjustedRaster result=adjusted.get(key);
    return result!=null&&result.effectsKey.equals(effectsKey);
  }
  private boolean prepareFrameAdjustments(Frame frame){
    pendingAdjustments.clear();
    if(!NativeImageAdjustments.changed(effects))return true;
    boolean ready=true;
    for(Slot slot:frame.slots){
      if(slot.raster==null)continue;
      String key=rasterAdjustmentKey(slot.raster);pendingAdjustments.add(key);
      if(!displayReady(slot.raster)){adjust(key,slot.raster.bitmap);ready=false;}
    }
    return ready;
  }
  private TilePlan atSlot(TilePlan old,Slot slot){
    TilePlan plan=new TilePlan();plan.slot=slot;plan.sample=old.sample;plan.density=old.density;plan.regions=old.regions;plan.keys=old.keys;plan.bytes=old.bytes;return plan;
  }
  private TilePlan atSlotOrNull(TilePlan old,Slot slot){return old==null?null:atSlot(old,slot);}
  private boolean coversDetail(TilePlan plan,Slot slot,RectF clip){
    if(plan==null||plan.regions.size()!=1)return false;
    RectF visible=new RectF(slot.rect);if(!visible.intersect(clip)||slot.clip!=null&&!visible.intersect(slot.clip))return true;
    Rect area=plan.regions.get(0);Raster raster=slot.raster;
    RectF covered=new RectF(slot.rect.left+(float)area.left/raster.width*slot.rect.width(),slot.rect.top+(float)area.top/raster.height*slot.rect.height(),slot.rect.left+(float)area.right/raster.width*slot.rect.width(),slot.rect.top+(float)area.bottom/raster.height*slot.rect.height());
    covered.inset(-.25f,-.25f);return covered.contains(visible);
  }
  private boolean tilesReady(TilePlan plan,boolean requestMissing){return plan==null||drawTiles(null,plan,requestMissing);}
  private TilePlan coveringPlan(TilePlan old,Slot slot,Rect required,int sample,long allocation){
    if(old==null||old.sample>sample||old.density+.00001f<detailDensity(slot,sample)||old.bytes>allocation/2||old.regions.size()!=1||!old.regions.get(0).contains(required))return null;
    detailPlanReuses++;return atSlot(old,slot);
  }
  private TilePlan regionPlan(Slot slot,int sample,Rect area){
    TilePlan plan=new TilePlan();plan.slot=slot;plan.sample=sample;plan.density=detailDensity(slot,sample);plan.regions.add(area);
    plan.keys.add(slot.raster.url+":"+sample+":"+plan.density+":"+area.left+":"+area.top+":"+area.right+":"+area.bottom);
    plan.bytes=(long)Math.ceil(area.width()*plan.density)*(long)Math.ceil(area.height()*plan.density)*4;return plan;
  }
  private float detailDensity(Slot slot,int sample){
    if(!library.isPdfPage(slot.raster.url))return 1f/sample;
    float scale=Math.max(slot.rect.width()/slot.raster.width,slot.rect.height()/slot.raster.height);
    // Round upwards to stable 1/16 levels. Every accepted frame keeps at
    // least one rendered PDF pixel per physical screen pixel (up to source).
    return Math.min(1f/sample,Math.max(1f/16,(float)Math.ceil(scale*16)/16));
  }
  private static boolean fitsBody(Slot slot,Raster raster){
    return slot.rect.width()<=raster.bitmap.getWidth()*1.005f+2f
      &&slot.rect.height()<=raster.bitmap.getHeight()*1.005f+2f;
  }
  private TilePlan tilePlan(Slot slot,RectF clip,long allocation){
    return tilePlan(slot,clip,allocation,false);
  }
  private TilePlan tilePlan(Slot slot,RectF clip,long allocation,boolean prepareAhead){
    Raster raster=slot.raster;
    // A preview is a valid bottom layer, never a prerequisite for source detail.
    // The region decoder reads the original regardless of body promotion state.
    if(raster==null||raster.sample<=1||slot.rect.width()<=0||slot.rect.height()<=0)return null;
    float scale=Math.max(slot.rect.width()/raster.width,slot.rect.height()/raster.height);
    // At fit size the filtered base already supplies the screen's detail. Never
    // force a sharper level merely because the source was sampled at decode.
    if(fitsBody(slot,raster))return null;
    int sample=1;while(sample*2<=raster.sample&&sample*2*scale<=1)sample*=2;
    RectF visible=new RectF(slot.rect);if(!visible.intersect(clip)||slot.clip!=null&&!visible.intersect(slot.clip))return null;
    Rect required=new Rect(Math.max(0,(int)Math.floor((visible.left-slot.rect.left)/slot.rect.width()*raster.width)),Math.max(0,(int)Math.floor((visible.top-slot.rect.top)/slot.rect.height()*raster.height)),Math.min(raster.width,(int)Math.ceil((visible.right-slot.rect.left)/slot.rect.width()*raster.width)),Math.min(raster.height,(int)Math.ceil((visible.bottom-slot.rect.top)/slot.rect.height()*raster.height)));
    TilePresentation shown=tilePresentations.get(viewKey(slot));
    TilePlan reuse=coveringPlan(shown==null?null:shown.current,slot,required,sample,allocation);
    TilePlan planned=coveringPlan(plannedDetails.get(viewKey(slot)),slot,required,sample,allocation);
    // Let useful in-flight work finish. A moving viewport must not continually
    // discard its almost-ready pixels and restart decoding at a new rectangle.
    // The next draw plans the latest viewport after this job completes.
    TilePlan inFlight=plannedDetails.get(viewKey(slot));
    if(planned==null&&inFlight!=null&&inFlight.sample<=sample&&inFlight.density+.00001f>=detailDensity(slot,sample)&&inFlight.bytes<=allocation/2&&inFlight.regions.size()==1&&Rect.intersects(inFlight.regions.get(0),required)){
      synchronized(cacheLock){if(!Collections.disjoint(tilesPending.keySet(),inFlight.keys))return reuse!=null?reuse:atSlot(inFlight,slot);}
    }
    // Keep the displayed region until its coverage is exhausted. Switching
    // as soon as look-ahead finishes wastes its remaining apron, creates more
    // decoding work and makes an immediate reversal lose its sharp coverage.
    if(planned!=null&&reuse==null)return planned;
    int aheadX=0,aheadY=0;
    if(reuse!=null){
      if(!prepareAhead||planned!=null&&!sameTiles(reuse,planned))return reuse;
      Rect area=reuse.regions.get(0);
      float dx=required.exactCenterX()-area.exactCenterX(),dy=required.exactCenterY()-area.exactCenterY();
      if(Math.abs(dx)>Math.max(32*sample,(area.width()-required.width())*.2f))aheadX=dx>0?1:-1;
      if(Math.abs(dy)>Math.max(32*sample,(area.height()-required.height())*.2f))aheadY=dy>0?1:-1;
      if(aheadX==0&&aheadY==0)return reuse;
    }
    while(sample<raster.sample){
    // A modest source-space apron absorbs many pinch/pan frames. Prefer the
    // required sharp level with a smaller apron over reducing its resolution.
    for(float margin:new float[]{.25f,.125f,.0625f,0}){
      int unit=(margin==0?64:128)*sample,padX=Math.round(required.width()*margin),padY=Math.round(required.height()*margin);
      int left=Math.max(0,(required.left-padX)/unit*unit),top=Math.max(0,(required.top-padY)/unit*unit);
      int right=Math.min(raster.width,(int)Math.ceil((required.right+padX)/(double)unit)*unit),bottom=Math.min(raster.height,(int)Math.ceil((required.bottom+padY)/(double)unit)*unit);
      // Put the same apron budget in the direction of travel without changing
      // the requested sharpness level. Geometry follows independently.
      if(aheadX!=0){left=Math.max(0,(required.left-(aheadX<0?2*padX:0))/unit*unit);right=Math.min(raster.width,(int)Math.ceil((required.right+(aheadX>0?2*padX:0))/(double)unit)*unit);}
      if(aheadY!=0){top=Math.max(0,(required.top-(aheadY<0?2*padY:0))/unit*unit);bottom=Math.min(raster.height,(int)Math.ceil((required.bottom+(aheadY>0?2*padY:0))/(double)unit)*unit);}
      TilePlan plan=regionPlan(slot,sample,new Rect(left,top,right,bottom));
      long retained=shown==null||shown.current==null||sameTiles(plan,shown.current)?0:shown.current.bytes;
      // Keep both complete regions within the existing allocation. The apron
      // never takes memory reserved for the old sharp frame or a second page.
      if(plan.bytes<=allocation/2&&plan.bytes+retained<=allocation&&(!library.isDocumentPage(raster.url)||plan.bytes<=24_000_000L)){
        if(reuse!=null){Rect old=reuse.regions.get(0);boolean extendsAhead=aheadX<0&&left<old.left||aheadX>0&&right>old.right||aheadY<0&&top<old.top||aheadY>0&&bottom>old.bottom;if(!extendsAhead||sample!=reuse.sample)return reuse;}
        plannedDetails.put(viewKey(slot),plan);detailPlansCreated++;return reuse==null?plan:reuse;
      }
    }
    sample*=2;
    }
    return null;
  }
  private boolean drawTiles(Canvas canvas,TilePlan plan,boolean requestMissing){
    if(plan==null)return false;Slot slot=plan.slot;Raster raster=slot.raster;
    List<Rect> missing=new ArrayList<>();List<String> keys=new ArrayList<>();List<Tile> ready=new ArrayList<>();boolean complete=true;
    synchronized(cacheLock){for(int i=0;i<plan.keys.size();i++){String key=plan.keys.get(i);Tile tile=tiles.get(key);ready.add(tile);if(tile==null){complete=false;if(requestMissing&&!tilesPending.containsKey(key)&&!failedTiles.contains(key)){tilesPending.put(key,generation);missing.add(plan.regions.get(i));keys.add(key);}}}}
    List<Bitmap> processed=new ArrayList<>();
    String settings=null;boolean matching=true;
    if(complete)for(int i=0;i<ready.size();i++){
      String key=plan.keys.get(i);Bitmap raw=ready.get(i).bitmap;
      Bitmap bitmap=adjust(key,raw);processed.add(bitmap);
      AdjustedRaster result=bitmap==raw?null:adjusted.get(key);
      if(NativeImageAdjustments.changed(effects)&&result==null&&!failedAdjustments.contains(key+"\n"+effectsKey))complete=false;
      String revision=result==null?"":result.effectsKey;
      if(i==0)settings=revision;else matching&=Objects.equals(settings,revision);
    }
    // Geometry and decoding determine the pixel density. Changes to the
    // filters must never send a complete detail region back to the base bitmap.
    if(complete&&canvas!=null)for(int i=0;i<ready.size();i++){
      Rect region=plan.regions.get(i);RectF dst=new RectF(slot.rect.left+(float)region.left/raster.width*slot.rect.width(),slot.rect.top+(float)region.top/raster.height*slot.rect.height(),slot.rect.left+(float)region.right/raster.width*slot.rect.width(),slot.rect.top+(float)region.bottom/raster.height*slot.rect.height());canvas.drawBitmap(matching?processed.get(i):ready.get(i).bitmap,null,dst,pagePaint);
    }
    if(missing.isEmpty()||!requestMissing)return complete;
    final int resolution=plan.sample;final float density=plan.density;final long expected=generation;
    details.execute(0,()->{
      BitmapRegionDecoder decoder=null;
      List<Tile> decoded=new ArrayList<>();List<String> decodedKeys=new ArrayList<>();
      try{
        synchronized(cacheLock){if(stopped||expected!=generation||Collections.disjoint(visibleTiles,keys))return;}
        boolean pdf=library.isDocumentPage(raster.url);byte[] data=pdf?null:library.readerImage(raster.url);
        if(!pdf)decoder=BitmapRegionDecoder.newInstance(data,0,data.length,false);
        boolean nativeSampling=pdf||ReaderBitmapDecoder.useNativeSampling(data.length,decoder.getWidth(),decoder.getHeight());
        for(int i=0;i<missing.size();i++){
          synchronized(cacheLock){if(stopped||expected!=generation||!visibleTiles.contains(keys.get(i)))break;}
          Rect content=missing.get(i),coverage=new Rect(content);
          RectF raw=new RectF(coverage);raster.toOriginal.mapRect(raw);Rect region=new Rect();raw.roundOut(region);region.intersect(0,0,pdf?raster.width:decoder.getWidth(),pdf?raster.height:decoder.getHeight());
          Bitmap bitmap=pdf?library.readerDocument(raster.url,1,1,region,resolution,false,density).bitmap:ReaderBitmapDecoder.region(decoder,region,resolution,false,()->{checkGeneration(expected);synchronized(cacheLock){if(Collections.disjoint(visibleTiles,keys))throw new IOException("阅读请求已取消。");}});if(bitmap==null)continue;bitmap=orient(bitmap,raster.orientation);
          bitmap.setHasMipMap(true);bitmap.prepareToDraw();Tile tile=new Tile();tile.bitmap=bitmap;tile.source=content;
          decoded.add(tile);decodedKeys.add(keys.get(i));
        }
        // Publish a visible region together. Publishing each tile separately
        // made the upper part repeatedly sharpen while the rest was unchanged.
        synchronized(cacheLock){
          if(stopped||expected!=generation)return;
          for(int i=0;i<decoded.size();i++){if(!visibleTiles.contains(decodedKeys.get(i)))continue;Tile tile=decoded.get(i),old=tiles.put(decodedKeys.get(i),tile);tileBytes+=tile.bitmap.getAllocationByteCount()-(old==null?0:old.bitmap.getAllocationByteCount());decoded.set(i,null);tileDecodes++;if(nativeSampling)nativeTileDecodes++;}
          trim();
        }
        post(()->{if(expected==generation){if(pendingFrame!=null)commitFrame();postInvalidateOnAnimation();}});
      }catch(Exception|OutOfMemoryError ignored){synchronized(cacheLock){if(expected==generation&&(ignored.getMessage()==null||!ignored.getMessage().contains("已取消"))){if(failedTiles.size()>1024)failedTiles.clear();failedTiles.addAll(keys);}}/* Keep the base without retrying unsupported tiles every frame. */}
      finally{for(Tile tile:decoded)if(tile!=null)tile.bitmap.recycle();if(decoder!=null)decoder.recycle();synchronized(cacheLock){for(String key:keys)if(Objects.equals(tilesPending.get(key),expected))tilesPending.remove(key);}post(()->{if(expected==generation&&active){if(pendingFrame!=null)commitFrame();postInvalidateOnAnimation();}});}
    });
    return complete;
  }
  private void drawPreviews(Canvas canvas){
    previewRasterUrls.clear();
    if(!active||current==null)return;
    boolean missing=false;
    for(Slot preview:previews){
      Raster raster=null;for(Slot body:current.slots)if(body.url.equals(preview.url)){raster=body.raster;break;}
      if(raster==null)synchronized(cacheLock){raster=cache.get(preview.url);}
      if(raster==null)synchronized(cacheLock){raster=previewCache.get(preview.url);}
      if(raster==null){missing=true;continue;}
      RectF dst=new RectF(preview.rect);float fit=Math.min(dst.width()/raster.width,dst.height()/raster.height),w=raster.width*fit,h=raster.height*fit;
      float x=dst.centerX(),y=dst.centerY();dst.set(x-w/2,y-h/2,x+w/2,y+h/2);
      canvas.save();canvas.clipRect(preview.clip);Path rounded=new Path();rounded.addRoundRect(preview.rect,4*getResources().getDisplayMetrics().density,4*getResources().getDisplayMetrics().density,Path.Direction.CW);canvas.clipPath(rounded);
      previewPaint.setAlpha(255);AdjustedRaster bitmap=adjusted.get(rasterAdjustmentKey(raster));canvas.drawBitmap(bitmap==null?raster.bitmap:bitmap.bitmap,null,dst,previewPaint);canvas.restore();sharedPreviewDraws++;previewRasterUrls.add(raster.url);
    }
    if(missing)restoreVisiblePreviews();
  }
  private void restoreVisiblePreviews(){
    // A frontend URL can outlive both native caches. Recover only genuinely
    // missing previews. A just-published body is already drawn by the strip.
    Set<String> wanted=new LinkedHashSet<>();for(Slot slot:previews)wanted.add(slot.url);
    synchronized(cacheLock){previewRestoring.keySet().retainAll(wanted);previewRestoreFailed.retainAll(wanted);}
    for(String url:wanted){
      final PendingRaster request;
      synchronized(cacheLock){
        if(cache.containsKey(url)||previewCache.containsKey(url)||previewRestoring.containsKey(url)||previewRestoreFailed.contains(url))continue;
        request=new PendingRaster(generation,seekGeneration);previewRestoring.put(url,request);
      }
      previewWork.execute(0,()->{
        try{
          library.awaitPreviewTurn();
          checkGeneration(request.generation);
          synchronized(cacheLock){if(previewRestoring.get(url)!=request||cache.containsKey(url)||previewCache.containsKey(url))return;}
          // Recover a tiny preview, never a full body raster just for the strip.
          LocalLibrary.DocumentRaster document=library.readerDocument(url,480,480,null,1);
          int w,h,sample,orientation=1;Bitmap bitmap;
          if(document!=null){bitmap=document.bitmap;w=document.width;h=document.height;sample=document.sample;}
          else{
            byte[] data=library.readerImage(url);BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
            BitmapFactory.decodeByteArray(data,0,data.length,options);w=options.outWidth;h=options.outHeight;
            if(w<=0||h<=0||(long)w*h>100000000L)throw new IOException("图片尺寸无效。");
            options.inJustDecodeBounds=false;options.inSampleSize=1;while(Math.max(w,h)/(options.inSampleSize*2)>=480)options.inSampleSize*=2;
            library.awaitPreviewTurn();
            checkGeneration(request.generation);
            synchronized(cacheLock){if(previewRestoring.get(url)!=request||cache.containsKey(url)||previewCache.containsKey(url))return;}
            sample=options.inSampleSize;bitmap=BitmapFactory.decodeByteArray(data,0,data.length,options);if(bitmap==null)throw new IOException("预览无法读取。");
            try{orientation=new android.media.ExifInterface(new ByteArrayInputStream(data)).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION,1);}catch(IOException ignored){}
          }
          if(orientation<1||orientation>8)orientation=1;bitmap=orient(bitmap,orientation);
          int bw=bitmap.getWidth(),bh=bitmap.getHeight();
          if(Math.max(bw,bh)>480){
            float factor=480f/Math.max(bw,bh);
            Bitmap scaled=Bitmap.createScaledBitmap(bitmap,Math.max(1,Math.round(bw*factor)),Math.max(1,Math.round(bh*factor)),true);
            if(scaled!=bitmap){bitmap.recycle();bitmap=scaled;}
          }
          synchronized(cacheLock){
            if(previewRestoring.get(url)!=request||!validGeneration(request.generation)){bitmap.recycle();return;}
            cachePreview(new Raster(url,bitmap,w,h,sample,orientation));
            previewRestores++;
          }
        }catch(Exception|OutOfMemoryError error){
          synchronized(cacheLock){if(validGeneration(request.generation)&&request.seek==seekGeneration&&previewRestoring.get(url)==request)previewRestoreFailed.add(url);}
        }finally{
          synchronized(cacheLock){if(previewRestoring.get(url)==request)previewRestoring.remove(url);}
          post(()->{if(active&&!stopped)invalidate();});
        }
      });
    }
  }
  private Bitmap adjust(String key,Bitmap source){
    if(!NativeImageAdjustments.changed(effects))return source;
    AdjustedRaster ready=adjusted.get(key);
    if(ready!=null&&ready.effectsKey.equals(effectsKey))return ready.bitmap;
    String cacheKey=key+"\n"+effectsKey;
    if(failedAdjustments.contains(cacheKey))return ready==null?source:ready.bitmap;
    if(!adjusting.containsKey(cacheKey)){
      final String settingsKey=effectsKey;final JSONObject settings=effects;final long expected=generation;
      adjusting.put(cacheKey,expected);
      prefetch.execute(-1,()->{
        Bitmap processed=null;try{if(expected==generation&&settingsKey.equals(effectsKey))processed=NativeImageAdjustments.apply(source,settings);}catch(OutOfMemoryError ignored){}
        final Bitmap result=processed;
        if(result!=null)result.prepareToDraw();
        post(()->{
          if(Objects.equals(adjusting.get(cacheKey),expected))adjusting.remove(cacheKey);
          if(expected!=generation||!settingsKey.equals(effectsKey))return;
          if(result==null){
            // A memory failure keeps one stable fallback for this source and
            // setting, then releases navigation instead of retrying forever.
            failedAdjustments.add(cacheKey);
            refreshPixels();return;
          }
          AdjustedRaster previous=adjusted.put(key,new AdjustedRaster(settingsKey,result));
          adjustedBytes+=result.getAllocationByteCount()-(previous==null?0:previous.bitmap.getAllocationByteCount());
          Iterator<Map.Entry<String,AdjustedRaster>> it=adjusted.entrySet().iterator();
          while(adjustedBytes>Math.max(8L*1024*1024,budget/3)&&it.hasNext()){
            Map.Entry<String,AdjustedRaster> entry=it.next();if(visibleAdjustments.contains(entry.getKey())||pendingAdjustments.contains(entry.getKey()))continue;
            adjustedBytes-=entry.getValue().bitmap.getAllocationByteCount();it.remove();
          }
          synchronized(cacheLock){trim();}
          refreshPixels();
        });
      });
    }
    return ready==null?source:ready.bitmap;
  }
  void trimMemory(){library.releaseReaderDetails();synchronized(cacheLock){Iterator<Map.Entry<String,Raster>> it=cache.entrySet().iterator();while(it.hasNext()){Map.Entry<String,Raster> e=it.next();if(!pinned.contains(e.getKey())){notifyEviction(e.getKey());bytes-=e.getValue().bitmap.getAllocationByteCount();it.remove();}}tiles.clear();tileBytes=0;}tilePresentations.clear();completeTilePlans.clear();restoreTilePlans.clear();plannedDetails.clear();adjusted.clear();adjustedBytes=0;}
  JSONObject stats()throws JSONException{synchronized(cacheLock){return new JSONObject().put("active",active).put("movingRetainedFrames",movingRetainedFrames).put("deviceBudget",deviceBudget).put("decodeConcurrency",bodyDecodes.concurrency()).put("drawnFrames",drawnFrames).put("emptyFrames",emptyFrames).put("retainedFrames",retainedFrames).put("bitmapDecodes",bitmapDecodes).put("bitmapHits",bitmapHits).put("nativeBitmapDecodes",nativeBitmapDecodes).put("nativeTileDecodes",nativeTileDecodes).put("tileDecodes",tileDecodes).put("decodeMs",decodeMs).put("readMs",readMs).put("bitmapBytes",bytes).put("tileBytes",tileBytes).put("displayRasterBytes",displayBytes).put("displayRasterBuilds",displayBuilds).put("displayRasterHits",displayHits).put("displayRasterBuildMs",displayBuildMs).put("tileFilterBuilds",tileFilterBuilds).put("budget",budget).put("visiblePages",current==null?0:current.slots.size()).put("previewHits",previewHits).put("sharedPreviewDraws",sharedPreviewDraws).put("rasterDiskHits",rasterDiskHits).put("rasterSourceSkips",rasterSourceSkips).put("refinements",refinements).put("refinementFailures",refinementFailures).put("refinementCancellations",refinementCancellations).put("previewRestores",previewRestores).put("previewSlots",previews.size()).put("previewRasterUrls",new JSONArray(previewRasterUrls)).put("tileBudget",tileBudget()).put("cancelledLoads",cancelledLoads).put("retiredBytes",retiredBytes).put("coalescedFrames",coalescedFrames).put("retainedLoads",retainedLoads).put("clearPrefetches",clearPrefetches).put("rasterWriteCount",rasterWriteCount).put("deferredRasterWrites",deferredRasterWrites).put("pendingRasterWrites",pendingWrites.size());}}
  void close(){resetSwipe();synchronized(cacheLock){stopped=true;generation++;warmGeneration++;pendingWrites.clear();workingKeys.clear();pageKeys.clear();}library.setReaderPreviewSource(null);foreground.getQueue().clear();prefetch.getQueue().clear();foreground.shutdownNow();prefetch.shutdownNow();details.shutdownNow();previewWork.shutdownNow();rasterWrites.shutdownNow();current=null;pendingFrame=null;queuedGeometry=null;plannedDetails.clear();synchronized(cacheLock){cache.clear();previewCache.clear();previewRestoring.clear();previewRestoreFailed.clear();tiles.clear();bytes=0;previewBytes=0;tileBytes=0;}adjusted.clear();}
}

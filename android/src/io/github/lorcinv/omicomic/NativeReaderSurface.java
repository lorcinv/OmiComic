package io.github.lorcinv.omicomic;

import android.app.ActivityManager;
import android.content.Context;
import android.graphics.*;
import android.os.SystemClock;
import android.view.Choreographer;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.animation.PathInterpolator;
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
  private final ExecutorService textureWarm=Executors.newSingleThreadExecutor(work->new Thread(()->{android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DISPLAY);work.run();},"Omi-texture-warm"));
  private final ThreadPoolExecutor adjustWork=new ThreadPoolExecutor(
    2,2,15,TimeUnit.SECONDS,new LinkedBlockingQueue<>(),
    work->new Thread(()->{
      android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DEFAULT);
      work.run();
    },"Omi-reader-adjust"));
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
  private volatile boolean effectsChanged;
  private JSONObject effects=new JSONObject();
  private static final class AdjustedRaster {
    final String effectsKey;
    final Bitmap bitmap;
    AdjustedRaster(String effectsKey,Bitmap bitmap){this.effectsKey=effectsKey;this.bitmap=bitmap;}
  }
  private final Map<String,AdjustedRaster> adjusted=new LinkedHashMap<>(8,.75f,true);
  private final Map<String,Long> adjusting=new HashMap<>();
  private final Map<String,List<Runnable>> adjustWaiters=new HashMap<>();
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
    PendingRaster request;int fullSample,refinementAttempts;boolean promoting,persistable,ultraLarge;long retryAfter,persistedEpoch=-1;CompletableFuture<Raster> clearFuture;
    Raster(String url,Bitmap bitmap,int w,int h,int sample,int orientation){this.url=url;this.bitmap=bitmap;this.orientation=orientation;width=orientation>=5?h:w;height=orientation>=5?w:h;this.sample=sample;Matrix transform=orientationMatrix(orientation);RectF area=new RectF(0,0,w,h);transform.mapRect(area);transform.postTranslate(-area.left,-area.top);toOriginal=new Matrix();transform.invert(toOriginal);}
  }
  private static final class Slot {Bitmap drawBitmap;String url,half="",workKey="";RectF rect,clip;float alpha;boolean target;Raster raster;}
  private static final class Frame {Frame panoramaUnderlay;boolean landed,painted;PanoramaConfig panoramaConfig;ZoomPanConfig zoomPanConfig;SwipeConfig swipe;RectF clip;boolean panorama,restoring,scrubbing;float zoom=1;float rotation,pivotX,pivotY;List<Slot> slots=new ArrayList<>();List<RectF> expected=new ArrayList<>();}
  private static final class Tile {Bitmap bitmap;Rect source;}
  private static final class TilePlan {Slot slot;int sample;float density;boolean wholePage;List<Rect> regions=new ArrayList<>();List<String> keys=new ArrayList<>();long bytes;List<Bitmap> boundBitmaps;String boundEffectsKey="";}
  private final RectF tileDstRect=new RectF();
  private static final class TilePresentation {TilePlan current,previous;long started;}
  private static final class MotionEstimator {
    private static final int CAP=64;
    private final float[] xs=new float[CAP],ys=new float[CAP];
    private final long[] ts=new long[CAP];
    private int head,count;
    void clear(){head=0;count=0;}
    private int at(int i){return (head-count+i+CAP)%CAP;}
    void add(float x,float y,long time){
      if(count>0){
        int last=(head-1+CAP)%CAP;
        if(time<ts[last])return;
        if(time==ts[last]){xs[last]=x;ys[last]=y;return;}
      }
      xs[head]=x;ys[head]=y;ts[head]=time;
      head=(head+1)%CAP;
      if(count<CAP)count++;
    }
    void addEvent(MotionEvent e,int index){
      if(index<0||index>=e.getPointerCount())return;
      int history=e.getHistorySize();
      for(int h=0;h<history;h++)add(e.getHistoricalX(index,h),e.getHistoricalY(index,h),e.getHistoricalEventTime(h));
      add(e.getX(index),e.getY(index),e.getEventTime());
    }
    double velocity(boolean vertical,long releaseTime,float factor,double maxPxPerMs){
      if(count<2)return 0;
      int last=count-1;
      long endTime=ts[at(last)];
      long windowStart=endTime-80L;
      int first=0;
      for(int i=0;i<count;i++){if(ts[at(i)]>=windowStart){first=i;break;}}
      int trimmedEnd=last,dir=0;
      float runDist=0f,reversalThreshold=12f*Math.max(1f,factor);
      float[] axis=vertical?ys:xs;
      for(int i=last;i>first;i--){
        float delta=axis[at(i)]-axis[at(i-1)];
        if(Math.abs(delta)<0.5f)continue;
        int stepDir=delta>0?1:-1;
        if(dir!=0&&stepDir!=dir){
          if(runDist>=reversalThreshold){first=i;break;}
          trimmedEnd=i;runDist=0f;
        }
        dir=stepDir;
        runDist+=Math.abs(delta);
      }
      long regWindowStart=endTime-80L;
      int regFirst=first;
      while(regFirst>0&&ts[at(regFirst-1)]>=regWindowStart){
        float delta=axis[at(regFirst)]-axis[at(regFirst-1)];
        if(dir!=0&&Math.abs(delta)>=0.5f&&(delta>0?1:-1)!=dir)break;
        regFirst--;
      }
      int movingEnd=regFirst;
      for(int i=regFirst+1;i<=trimmedEnd;i++){
        if(Math.abs(axis[at(i)]-axis[at(i-1)])>=0.45f)movingEnd=i;
      }
      if(movingEnd<=regFirst){
        long fallbackStart=endTime-120L;
        while(regFirst>0&&ts[at(regFirst-1)]>=fallbackStart){
          float delta=axis[at(regFirst)]-axis[at(regFirst-1)];
          if(dir!=0&&Math.abs(delta)>=0.5f&&(delta>0?1:-1)!=dir)break;
          regFirst--;
        }
        movingEnd=regFirst;
        for(int i=regFirst+1;i<=trimmedEnd;i++){
          if(Math.abs(axis[at(i)]-axis[at(i-1)])>=0.45f)movingEnd=i;
        }
      }
      if(movingEnd<=regFirst)return 0;
      long t0=ts[at(regFirst)],movingEndTime=ts[at(movingEnd)];
      long pause=Math.max(0L,releaseTime-movingEndTime);
      if(pause>=120L)return 0;
      long effectivePause=Math.max(0L,pause-20L);
      double attenuation=Math.pow(1.0-effectivePause/100.0,2.0);
      double span=Math.max(1L,movingEndTime-t0);
      double weight=0,timeSum=0,posSum=0;
      for(int i=regFirst;i<=movingEnd;i++){
        double dt=ts[at(i)]-t0,u=dt/span,w=0.2+0.8*u*u;
        weight+=w;timeSum+=dt*w;posSum+=axis[at(i)]*w;
      }
      double meanTime=timeSum/weight,meanPos=posSum/weight;
      double variance=0,covariance=0;
      for(int i=regFirst;i<=movingEnd;i++){
        double dt=ts[at(i)]-t0,u=dt/span,w=0.2+0.8*u*u,d=dt-meanTime;
        variance+=w*d*d;covariance+=w*d*(axis[at(i)]-meanPos);
      }
      if(variance<0.01)return 0;
      double v=(covariance/variance)*attenuation;
      if(dir!=0&&v*dir<0)return 0;
      return Math.max(-maxPxPerMs,Math.min(maxPxPerMs,v));
    }
  }
  private static final class ZoomAnim {
    final long id,startNanos,durationNanos;
    final boolean restoring;
    final Frame to;
    final List<Slot> drawSlots=new ArrayList<>();
    final float[] fromRects,toRects,fromClips,toClips;
    float fromPivotX,fromPivotY,toPivotX,toPivotY;
    ZoomAnim(long id,long startNanos,long durationNanos,boolean restoring,Frame to,int n){
      this.id=id;this.startNanos=startNanos;this.durationNanos=durationNanos;
      this.restoring=restoring;this.to=to;
      fromRects=new float[n*4];toRects=new float[n*4];
      fromClips=new float[n*4];toClips=new float[n*4];
    }
  }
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
    previewWork.setMaximumPoolSize(2);previewWork.setCorePoolSize(2);
    prefetch.setThreadFactory(work->new Thread(()->{android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);work.run();},"Omi-reader-prefetch"));
    previewWork.setThreadFactory(work->new Thread(()->{android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);work.run();},"Omi-reader-preview"));
    adjustWork.allowCoreThreadTimeOut(true);
    rasterWrites.setRemoveOnCancelPolicy(true);
    previewOverlay=new View(context){@Override protected void onDraw(Canvas canvas){drawPreviews(canvas);}};
    previewOverlay.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
    library.setReaderPreviewSource(this::preview);
  }
  View previewOverlay(){return previewOverlay;}
  @Override public void invalidate(){super.invalidate();if(previewOverlay!=null&&!previews.isEmpty())previewOverlay.invalidate();}
  boolean isActive(){return active;}
  /** Navigation must reveal a submitted native frame, not just a ready WebView. */
  JSONArray entryPages(long expectedSession){
    Frame frame=current;
    if(!active||session!=expectedSession||frame==null||!frame.painted||frame.panorama||frame.restoring
        ||frame.scrubbing||frame.zoom!=1||frame.rotation!=0||pendingFrame!=null||queuedGeometry!=null
        ||swipeBase!=null||zoomPanBase!=null||zoomAnim!=null||panoramaBase!=null)return null;
    JSONArray pages=new JSONArray();
    try{
      for(Slot slot:frame.slots){
        if(slot.alpha!=1||slot.clip!=null||!slot.half.isEmpty()||!displayReady(slot.raster)
            ||!RectF.intersects(frame.clip,slot.rect))return null;
        pages.put(new JSONObject().put("url",slot.url).put("left",slot.rect.left).put("top",slot.rect.top)
          .put("width",slot.rect.width()).put("height",slot.rect.height()));
      }
    }catch(JSONException invalid){return null;}
    return pages;
  }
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
    if(next!=session||!args.optBoolean("active")){panoramaTransitionActive=false;resetSwipe();lastZoomAnimId=0;warmSwipeSides(null);frameLoads.clear();failedFrameLoads.clear();awaitingScrubCompletion=false;}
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
      drainAdjustWaiters();
    }
    if(args.has("memoryMb"))budget=Math.min(deviceBudget,Math.max(0,args.optLong("memoryMb",100))*1024*1024);
    if(args.has("concurrency"))concurrency=Math.max(1,Math.min(8,args.optInt("concurrency",2)));
    JSONObject value=args.optJSONObject("effects");String key=value==null?"":value.toString();
    if(!key.equals(effectsKey)){
      effectsKey=key;effects=value==null?new JSONObject():value;
      effectsChanged=NativeImageAdjustments.changed(effects);
      if(!effectsChanged){adjusted.clear();adjustedBytes=0;}
      drainAdjustWaiters();
    }
    long decodeWorkingSet=(NativeImageAdjustments.changed(effects)?64L:48L)*1024*1024;
    int decodeLimit=Math.max(2,Math.min(concurrency,Math.min(Runtime.getRuntime().availableProcessors(),(int)(Runtime.getRuntime().maxMemory()/decodeWorkingSet))));
    bodyDecodeLimit=decodeLimit;
    // Keep entry-time speculative CPU work at the previous two-lane budget.
    // Expand immediately after the first complete native frame is published.
    bodyDecodes.setConcurrency(current==null?2:bodyDecodeLimit);
    bodyDecodes.wake();
    int visibleWorkers=Math.min(4,decodeLimit);foreground.setCorePoolSize(Math.min(foreground.getCorePoolSize(),visibleWorkers));foreground.setMaximumPoolSize(visibleWorkers);foreground.setCorePoolSize(visibleWorkers);
    int workers=Math.min(concurrency,decodeLimit);
    prefetch.setCorePoolSize(Math.min(prefetch.getCorePoolSize(),workers));prefetch.setMaximumPoolSize(workers);prefetch.setCorePoolSize(workers);
    try{background=Color.parseColor(args.optString("background","#efefed"));}catch(Exception ignored){}
    boolean wasActive=active;active=args.optBoolean("active");
    syncFrameRateVote();
    boolean wasReading=readerOpen;readerOpen=args.optBoolean("reading",active);
    synchronized(cacheLock){if(readerOpen&&!wasReading)library.beginReaderSession();else if(!readerOpen&&wasReading)library.endReaderSession();}
    if(!active){frameVisibleKey="";current=null;pendingFrame=null;queuedGeometry=null;previews.clear();completeTilePlans.clear();restoreTilePlans.clear();plannedDetails.clear();tilePresentations.clear();lastQualityZoom=1;lastZoomTime=0;wasRestoring=false;restoreFadeStart=0;synchronized(cacheLock){if(wasActive){generation++;warmGeneration++;cache.clear();previewCache.clear();tiles.clear();bytes=0;previewBytes=0;tileBytes=0;adjusted.clear();adjusting.clear();adjustedBytes=0;}workingKeys.clear();pinned.clear();visibleTiles.clear();previewRestoring.clear();previewRestoreFailed.clear();}drainAdjustWaiters();}
    foreground.reprioritize();prefetch.reprioritize();synchronized(cacheLock){if(!active)visibleKeys.clear();trim();}invalidate();
  }
  void seek(JSONObject args){
    boolean wakeGate=false;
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
        refreshBodyPriorities();lastReheat="";lastNavigation=SystemClock.uptimeMillis();wakeGate=true;foreground.reprioritize();prefetch.reprioritize();post(()->{warmFocusedPages();reheatAdjacentPage();});
      }else{
        long next=Math.max(seekGeneration,args.optLong("seek",0));if(next==seekGeneration)return;
        seekGeneration=next;lastNavigation=SystemClock.uptimeMillis();workingKeys.clear();
        JSONArray keep=args.optJSONArray("keep");if(keep!=null)for(int i=0;i<keep.length()&&i<48;i++)workingKeys.put(keep.optString(i),i);
        focusedKeys.clear();JSONArray focus=args.optJSONArray("focus");if(focus!=null)for(int i=0;i<focus.length();i++)focusedKeys.add(focus.optString(i));else if(keep!=null&&keep.length()>0)focusedKeys.add(keep.optString(0));
        // Atomically transfer useful work to the new window. Frame sequence and
        // session checks still prevent an old request from displaying old pages.
        for(PendingRaster work:pending.values())if(work.generation==generation){
          if(workingKeys.containsKey(work.key)||pinned.contains(work.url)){work.seek=next;retainedLoads++;}
          else{work.cancelled=true;}
        }
        for(Raster raster:cache.values())if(raster.preview&&raster.request!=null&&raster.request.generation==generation&&(workingKeys.containsKey(raster.request.key)||pinned.contains(raster.url))){raster.request.seek=next;retainedLoads++;}
        previewRestoring.clear();previewRestoreFailed.clear();
        refreshBodyPriorities();
        wakeGate=true;
        foreground.reprioritize();prefetch.reprioritize();
        post(this::warmFocusedPages);
      }
    }
    if(wakeGate)bodyDecodes.wake();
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
    if(work.cancelled||(work.seek>=0&&work.seek!=seekGeneration&&!pinned.contains(url))){
      priority=android.os.Process.THREAD_PRIORITY_LOWEST;
    }else if(backgroundBody(url,work)){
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
      int nearLimit=panoramaBase!=null||current!=null&&current.panorama?Math.max(nearRankLimit(),24):nearRankLimit();
      boolean rankedNear=work.generation>=0&&workingKeys.getOrDefault(work.key,Integer.MAX_VALUE)<nearLimit;
      near=validGeneration(work.generation)&&(adjacentUrls.contains(raster.url)||work.generation<0||focusedKeys.contains(work.key)||visibleKeys.contains(work.key)||pinned.contains(raster.url)||rankedNear||work.foreground&&focusedKeys.isEmpty());
      if(near)raster.textureWarmRequested=true;
    }
    if(near)raster.bitmap.prepareToDraw();
  }
  private void prepareRasterTexture(Raster raster,String fitAxis){
    if(!isPanoramaFit(fitAxis)){prepareRasterTexture(raster);return;}
    prepareRasterTextureAsync(raster);
  }
  private void prepareRasterTextureAsync(Raster raster){
    try{textureWarm.execute(()->{
      synchronized(cacheLock){if(stopped||raster.bitmap.isRecycled()||raster.request==null||!validGeneration(raster.request.generation))return;}
      prepareRasterTexture(raster);
    });}catch(RejectedExecutionException ignored){}
  }
  private void warmFocusedPages(){
    List<Raster> ready=new ArrayList<>();
    synchronized(cacheLock){
      if(stopped||!active)return;
      int nearLimit=panoramaBase!=null||current!=null&&current.panorama?Math.max(nearRankLimit(),24):nearRankLimit();
      for(Raster raster:cache.values()){
        if(raster.request==null)continue;
        boolean rankedNear=raster.request.generation>=0&&workingKeys.getOrDefault(raster.request.key,Integer.MAX_VALUE)<nearLimit;
        boolean near=adjacentUrls.contains(raster.url)||focusedKeys.contains(raster.request.key)||visibleKeys.contains(raster.request.key)||rankedNear;
        if(near&&!raster.textureWarmRequested)ready.add(raster);
        else if(!near&&!pinned.contains(raster.url))raster.textureWarmRequested=false;
      }
    }
    if(ready.isEmpty())return;
    Runnable job=()->{
      for(Raster raster:ready){
        synchronized(cacheLock){if(stopped)return;if(raster.request!=null&&!validGeneration(raster.request.generation))continue;}
        prepareRasterTexture(raster);
      }
    };
    if(panoramaBase!=null||current!=null&&current.panorama){
      try{textureWarm.execute(job);}catch(RejectedExecutionException ignored){}
    }else{
      prefetch.execute(5,job);
    }
  }
  private long requestSeek(long expected,long seek,String key)throws IOException{
    synchronized(cacheLock){checkGeneration(expected);if(seek>=0&&workingKeys.containsKey(key))return seekGeneration;checkSeek(seek);return seek;}
  }
  private static final class AnimatedSource extends IOException {
    final String url;final int width,height,bytes;
    AnimatedSource(String url,int width,int height,int bytes){super("Animated source");this.url=url;this.width=width;this.height=height;this.bytes=bytes;}
    JSONObject result()throws Exception{return new JSONObject().put("url",url).put("width",width).put("height",height).put("encodedBytes",bytes).put("decodedBytes",(long)width*height*4).put("native",false).put("animated",true);}
  }
  private void prepared(Reply reply,Raster raster,long expected,long seek,String key,boolean speculative,int targetWidth,int targetHeight,String fitAxis){
    try{requestSeek(expected,seek,key);if(speculative)synchronized(cacheLock){clearPrefetches++;}
      synchronized(cacheLock){rasterSizes.put(raster.url,(long)raster.bitmap.getAllocationByteCount());while(rasterSizes.size()>512)rasterSizes.remove(rasterSizes.keySet().iterator().next());}
      if(!speculative&&!isPanoramaFit(fitAxis))bodyDecodes.setForegroundGraceMs(65L);
      long bodyBudget;
      synchronized(cacheLock){
        bodyBudget=Math.max(0,budget-(6L<<20)-displayBytes-adjustedBytes);
      }
      reply.complete(new JSONObject().put("url",raster.url).put("width",raster.width).put("height",raster.height).put("decodedBytes",raster.bitmap.getAllocationByteCount()).put("targetWidth",targetWidth).put("targetHeight",targetHeight).put("nativeCacheLimitBytes",bodyBudget).put("native",true),null);
    }catch(Exception error){reply.complete(null,error);}
  }
  // Geometry only. Embedded thumbnails belong to filmstrip cards.
  void panoramaPreview(JSONObject args,Reply reply){
    final long expected=generation;
    previewWork.execute(1,()->{
      try{
        checkGeneration(expected);
        if(args.optLong("session")!=session)throw new ReaderCancelledException();
        if(!library.awaitPreviewTurn(()->stopped||!validGeneration(expected)||args.optLong("session")!=session))
          throw new ReaderCancelledException();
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
        String fitAxis=args.optString("fitAxis");
        boolean panorama=isPanoramaFit(fitAxis);
        if(requestSession!=-1&&!speculative&&!raster.preview&&effectsChanged&&!(panorama&&panoramaBase!=null)){
          post(()->whenAdjustedReady(raster,expected,panorama,()->prepared(reply,raster,expected,expectedSeek,key,speculative,targetW,targetH,fitAxis)));
        }else{
          prepared(reply,raster,expected,expectedSeek,key,speculative,targetW,targetH,fitAxis);
        }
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
        if(!pdf.exactFit)pdf.bitmap.setHasMipMap(true);prepareRasterTexture(raster,fitAxis);
        publishRaster(url,raster,work,0,SystemClock.uptimeMillis()-start);return work.future;
      }
      ImageAnimation.Info info=library.readerAnimation(url,true);checkWork(work);
      if(info!=null){
        AnimatedSource animation=new AnimatedSource(url,info.width,info.height,(int)Math.max(0,info.bytes));
        synchronized(cacheLock){animatedSources.put(url,animation);while(animatedSources.size()>512)animatedSources.remove(animatedSources.keySet().iterator().next());}
        throw animation;
      }
      LocalLibrary.UltraLargeSource oversized=library.openOversizedReaderImage(url);
      if(oversized!=null)return decodeUltraLargeBody(url,oversized,targetW,targetH,contain,fitAxis,work,SystemClock.uptimeMillis()-start);
      byte[] data=library.readerImage(url);long readTime=SystemClock.uptimeMillis()-start;start=SystemClock.uptimeMillis();
      checkWork(work);
      BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(data,0,data.length,bounds);
      if(!ReaderBitmapDecoder.isUltraLargePixelBounds(bounds.outWidth,bounds.outHeight))throw new IOException("图片尺寸超出上限。");
      if(!ReaderBitmapDecoder.isNormalPixelBounds(bounds.outWidth,bounds.outHeight)){
        if(ImageAnimation.animated(data))throw new IOException("图片尺寸超出上限。");
        int ultraOri=1;try{ultraOri=new android.media.ExifInterface(new ByteArrayInputStream(data)).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION,1);}catch(IOException ignored){}
        if(ultraOri<1||ultraOri>8)ultraOri=1;
        LocalLibrary.UltraLargeSource inMemoryUltra=new LocalLibrary.UltraLargeSource(null,null,data,bounds.outWidth,bounds.outHeight,ultraOri,data.length,bounds.outMimeType);
        return decodeUltraLargeBody(url,inMemoryUltra,targetW,targetH,contain,fitAxis,work,readTime);
      }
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
      boolean exact=exactBody(displayWidth,displayHeight,sample,target,fitAxis);
      boolean isPng=data.length>8&&data[0]==(byte)137&&data[1]==80;
      byte[] filtered=!exact&&sample>1&&isPng&&library.hasReaderRasters()?library.readerRaster(url,sample):null;
      LocalLibrary.ReaderPreview thumbnail=!exact&&!clear&&filtered==null&&(long)bounds.outWidth*bounds.outHeight>16000000L?library.readerPreview(url):null;
      Bitmap bitmap=thumbnail==null?null:BitmapFactory.decodeByteArray(thumbnail.bytes,0,thumbnail.bytes.length);
      boolean preview=bitmap!=null,alreadyOriented=false;int fullSample=sample;
      if(preview)sample=Math.max(1,Math.round((float)(thumbnail.oriented?displayWidth:bounds.outWidth)/bitmap.getWidth()));
      else {
        final PendingRaster request=work;
        if(exact){
          bitmap=ReaderBitmapDecoder.decodeExact(data,target.x,target.y,()->checkWork(request));
          if(bitmap!=null){
            alreadyOriented=true;
            synchronized(cacheLock){nativeBitmapDecodes++;}
          }else{
            Bitmap raw=ReaderBitmapDecoder.decodeNative(data,sample,()->checkWork(request));
            bitmap=ReaderBitmapDecoder.fit(raw,orientation>=5?target.y:target.x,orientation>=5?target.x:target.y,()->checkWork(request));
            synchronized(cacheLock){nativeBitmapDecodes++;}
          }
        }else bitmap=decodeRaster(url,data,sample,filtered,()->checkWork(request),bounds.outWidth,bounds.outHeight,orientation);
      }
      if(!alreadyOriented&&(!preview||!thumbnail.oriented))bitmap=orient(bitmap,orientation);
      if(!preview&&exact)sample=(int)Math.ceil(Math.max(displayWidth/(double)bitmap.getWidth(),displayHeight/(double)bitmap.getHeight()));
      Raster raster=new Raster(url,bitmap,bounds.outWidth,bounds.outHeight,sample,orientation);bitmap.setHasMipMap(!skipPanoramaMipMap(bitmap,effectiveW,targetH,fitAxis));
      raster.preview=preview;raster.request=work;raster.fullSample=fullSample;
      raster.persistable=!exact&&fullSample>1&&isPng;
      if(filtered!=null&&!preview)raster.persistedEpoch=library.readerRasterEpoch();
      publishRaster(url,raster,work,readTime,SystemClock.uptimeMillis()-start);
      prepareRasterTextureAsync(raster);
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
  private static boolean isPanoramaFit(String fitAxis){
    return "width".equals(fitAxis)||"height".equals(fitAxis);
  }
  private static boolean skipPanoramaMipMap(Bitmap bitmap,int targetW,int targetH,String fitAxis){
    if("width".equals(fitAxis))return bitmap.getWidth()<=Math.max(1,targetW)*1.25;
    if("height".equals(fitAxis))return bitmap.getHeight()<=Math.max(1,targetH)*1.25;
    return false;
  }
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
    double scale=Math.min(1.0,fit*(isPanoramaFit(fitAxis)?1.0:BODY_SUPERSAMPLE));
    scale=Math.min(scale,Math.min(1.0,8192.0/Math.max(width,height)));
    scale=Math.min(scale,Math.sqrt(cap/(4.0*width*height)));
    int w=Math.max(1,(int)Math.round(width*scale)),h=Math.max(1,(int)Math.round(height*scale));
    if((long)w*h*4>bodyAllocation()){
      w=Math.max(1,(int)(width*scale));h=Math.max(1,(int)(height*scale));
    }
    return new Point(w,h);
  }
  // Never store viewport-specific pixels under a sample-only PNG disk key.
  private boolean exactBody(int w,int h,int sample,Point target,String fitAxis){
    int sw=(w+sample-1)/sample,sh=(h+sample-1)/sample;
    if(sw<target.x||sh<target.y)return false;
    long nativeBytes=(long)sw*sh*4;
    if(isPanoramaFit(fitAxis)&&nativeBytes>8L*1024*1024&&(long)sw*sh>1.65*(long)target.x*target.y)return true;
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
    double supersample=Math.min(1.0,fit*((byWidth||byHeight)?1.0:SAMPLE_SUPERSAMPLE));
    double neededW=byHeight?0:Math.ceil(width*supersample);
    double neededH=byWidth?0:Math.ceil(height*supersample);
    int sample=1;long allocation=bodyAllocation();
    while(width/(sample*2)>=neededW&&height/(sample*2)>=neededH)sample*=2;
    // Memory/hardware bounds remain authoritative for genuinely giant pages.
    while((long)((width+sample-1)/sample)*((height+sample-1)/sample)*4>allocation||(width+sample-1)/sample>8192||(height+sample-1)/sample>8192)sample*=2;
    return sample;
  }
  private void trimForUltraLarge(String keepUrl){
    synchronized(cacheLock){
      Iterator<Map.Entry<String,Tile>> ti=tiles.entrySet().iterator();
      while(ti.hasNext()){
        Map.Entry<String,Tile> tile=ti.next();
        if(visibleTiles.contains(tile.getKey()))continue;
        tileBytes-=tile.getValue().bitmap.getAllocationByteCount();ti.remove();
      }
      Iterator<Map.Entry<String,Raster>> ci=cache.entrySet().iterator();
      while(ci.hasNext()){
        Map.Entry<String,Raster> entry=ci.next();
        if(entry.getKey().equals(keepUrl)||pinned.contains(entry.getKey()))continue;
        if(entry.getValue().request!=null&&visibleKeys.contains(entry.getValue().request.key))continue;
        notifyEviction(entry.getKey());
        bytes-=entry.getValue().bitmap.getAllocationByteCount();ci.remove();
      }
      previewCache.clear();previewBytes=0;
    }
    post(()->{
      if(stopped||!active)return;
      Iterator<Map.Entry<String,AdjustedRaster>> ai=adjusted.entrySet().iterator();
      while(ai.hasNext()){
        Map.Entry<String,AdjustedRaster> entry=ai.next();
        if(pinned.contains(entry.getKey()))continue;
        adjustedBytes-=entry.getValue().bitmap.getAllocationByteCount();ai.remove();
      }
    });
  }
  private boolean lowMemoryForSpeculativeUltraLarge(){
    try{
      android.app.ActivityManager am=(android.app.ActivityManager)getContext().getSystemService(Context.ACTIVITY_SERVICE);
      if(am==null)return false;
      android.app.ActivityManager.MemoryInfo info=new android.app.ActivityManager.MemoryInfo();
      am.getMemoryInfo(info);
      return info.lowMemory||info.availMem<384L*1024*1024;
    }catch(RuntimeException ignored){return false;}
  }
  private Point ultraLargeBodyTarget(int width,int height,int targetW,int targetH,boolean contain,String fitAxis){
    double x=Math.max(1,targetW)/(double)width,y=Math.max(1,targetH)/(double)height;
    double fit="width".equals(fitAxis)?x:"height".equals(fitAxis)?y:contain?Math.min(x,y):Math.max(x,y);
    long cap=Math.min(bodyAllocation(),24L*1024*1024);
    double scale=Math.min(1.0,fit);
    scale=Math.min(scale,4096.0/Math.max(width,height));
    scale=Math.min(scale,Math.sqrt(cap/(4.0*width*height)));
    int w=Math.max(1,(int)Math.round(width*scale)),h=Math.max(1,(int)Math.round(height*scale));
    if((long)w*h*4>cap){w=Math.max(1,(int)(width*scale));h=Math.max(1,(int)(height*scale));}
    return new Point(w,h);
  }
  private CompletableFuture<Raster> decodeUltraLargeBody(String url,LocalLibrary.UltraLargeSource source,int targetW,int targetH,boolean contain,String fitAxis,PendingRaster work,long readTime)throws Exception{
    if(backgroundBody(url,work)&&lowMemoryForSpeculativeUltraLarge()){
      throw new IOException("当前设备内存紧张，已跳过后台预读。");
    }
    long decodeStart=SystemClock.uptimeMillis();
    final PendingRaster request=work;
    ReaderBitmapDecoder.lockUltraLarge(()->checkWork(request));
    try{
      checkWork(work);
      if(source.file!=null&&!source.file.isFile()){
        LocalLibrary.UltraLargeSource refreshed=library.openOversizedReaderImage(url);
        if(refreshed!=null)source=refreshed;
      }
      trimForUltraLarge(url);
      int displayWidth=source.orientation>=5?source.height:source.width;
      int displayHeight=source.orientation>=5?source.width:source.height;
      int effectiveW=effectiveTargetWidth(displayWidth,displayHeight,targetW,contain,fitAxis);
      Point target=ultraLargeBodyTarget(displayWidth,displayHeight,effectiveW,targetH,contain,fitAxis);
      long cap=Math.min(bodyAllocation(),24L*1024*1024);
      int sample=1;
      while(displayWidth/(sample*2)>=target.x&&displayHeight/(sample*2)>=target.y)sample*=2;
      while((long)((displayWidth+sample-1)/sample)*((displayHeight+sample-1)/sample)*4>cap
          ||(displayWidth+sample-1)/sample>4096||(displayHeight+sample-1)/sample>4096)sample*=2;
      ReaderBitmapDecoder.DecodedUltraLarge decoded=ReaderBitmapDecoder.decodeUltraLarge(
          source,library.contentResolver(),target.x,target.y,sample,()->checkWork(request),()->trimForUltraLarge(url));
      Bitmap bitmap=decoded.oriented?decoded.bitmap:orient(decoded.bitmap,source.orientation);
      if(bitmap!=decoded.bitmap)decoded.bitmap.recycle();
      int effectiveSample=Math.max(1,(int)Math.ceil(Math.max(displayWidth/(double)bitmap.getWidth(),displayHeight/(double)bitmap.getHeight())));
      synchronized(cacheLock){nativeBitmapDecodes++;}
      Raster raster=new Raster(url,bitmap,source.width,source.height,effectiveSample,source.orientation);
      bitmap.setHasMipMap(!skipPanoramaMipMap(bitmap,effectiveW,targetH,fitAxis));
      raster.request=work;raster.fullSample=effectiveSample;raster.persistable=false;raster.ultraLarge=true;
      publishRaster(url,raster,work,readTime,SystemClock.uptimeMillis()-decodeStart);
      prepareRasterTextureAsync(raster);
      return work.future;
    }finally{ReaderBitmapDecoder.ULTRA_LARGE_DECODE_LOCK.unlock();}
  }
  private Raster restoreRaster(String url,int targetW,int targetH,PendingRaster work,boolean contain,String fitAxis)throws IOException{
    if(!library.hasReaderRasters())return null;
    JSONObject info=library.readerRasterInfo(url);if(info==null)return null;
    int w=info.optInt("width"),h=info.optInt("height"),orientation=info.optInt("orientation",1);
    if(!ReaderBitmapDecoder.isUltraLargePixelBounds(w,h)||orientation<1||orientation>8)return null;
    int dw=orientation>=5?h:w,dh=orientation>=5?w:h;
    int effectiveW=effectiveTargetWidth(dw,dh,targetW,contain,fitAxis);
    int sample=sampleFor(dw,dh,effectiveW,targetH,contain,fitAxis);
    if(exactBody(dw,dh,sample,bodyTarget(dw,dh,effectiveW,targetH,contain,fitAxis),fitAxis))return null;
    byte[] saved=library.readerRaster(url,sample);if(saved==null)return null;
    Bitmap bitmap=BitmapFactory.decodeByteArray(saved,0,saved.length);if(bitmap==null)return null;
    checkWork(work);bitmap=orient(bitmap,orientation);bitmap.setHasMipMap(!skipPanoramaMipMap(bitmap,effectiveW,targetH,fitAxis));
    Raster raster=new Raster(url,bitmap,w,h,sample,orientation);raster.request=work;raster.fullSample=sample;
    prepareRasterTexture(raster,fitAxis);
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
      replaceLowerResolution(zoomPanBase,raster);
      // Publish the raster and its adjusted drawing bitmap together.
      if(panoramaBase!=null&&!panoramaBase.panoramaConfig.keyedBodies)replaceLowerResolution(panoramaBase.panoramaConfig.strip,raster);
      if(!raster.preview&&work.foreground&&NativeImageAdjustments.changed(effects)&&panoramaBase==null){
        adjust(rasterAdjustmentKey(raster),raster.bitmap);
      }
      refreshPixels(raster);
    });
    if(work.seek>=0&&!panoramaDragging&&!panoramaFlinging){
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
    long cacheLimit=Math.min(deviceBudget,budget);
    long countedTiles=Math.min(tileBytes,REGION_TILE_CAP);
    for(Raster raster:candidates){
      if(bytes+countedTiles+displayBytes+adjustedBytes+previewBytes<=cacheLimit
          &&bytes+tileBytes+displayBytes+adjustedBytes+previewBytes<=deviceBudget)break;
      if(pinned.contains(raster.url)||(raster.request!=null&&visibleKeys.contains(raster.request.key))||(cache.size()<=2&&now-raster.created<1500))continue;
      cache.remove(raster.url);notifyEviction(raster.url);bytes-=raster.bitmap.getAllocationByteCount();
    }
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
  private static final long MAX_SINGLE_TILE_BYTES=88L*1024*1024;
  private static final int MAX_SINGLE_TILE_DIM=8192;
  private static final long MAX_WHOLE_PAGE_BYTES=160L*1024*1024;
  private static final long REGION_TILE_CAP=48L*1024*1024;
  private static final float DEEP_ZOOM_THRESHOLD=2.05f;
  private volatile boolean wholePageActive;
  private boolean hasWholePageActive(){
    if(android.os.Looper.myLooper()==android.os.Looper.getMainLooper()){
      boolean activeWhole=(current!=null&&current.zoom>DEEP_ZOOM_THRESHOLD)
        ||(zoomPanBase!=null&&zoomPanBase.zoom>DEEP_ZOOM_THRESHOLD)
        ||(panoramaBase!=null&&panoramaBase.zoom>DEEP_ZOOM_THRESHOLD);
      if(!activeWhole)for(TilePresentation shown:tilePresentations.values())if(shown.current!=null&&shown.current.wholePage){activeWhole=true;break;}
      if(!activeWhole)for(TilePlan plan:plannedDetails.values())if(plan!=null&&plan.wholePage){activeWhole=true;break;}
      wholePageActive=activeWhole;
      return activeWhole;
    }
    return wholePageActive;
  }
  private long regionTileBudget(){
    synchronized(cacheLock){
      long visibleBodies=0;for(String url:pinned){Raster raster=cache.get(url);if(raster!=null)visibleBodies+=raster.bitmap.getAllocationByteCount();}
      // Reserve the actual visible bodies, then let detail use the remaining
      // shared cache. A fixed half-budget rejected a valid sharp region on
      // 64 MiB devices even when evicting one speculative body made it fit.
      return Math.min(REGION_TILE_CAP,Math.max(4L*1024*1024,budget-visibleBodies-displayBytes));
    }
  }
  private long wholePageBudget(){
    synchronized(cacheLock){
      long visibleBodies=0;for(String url:pinned){Raster raster=cache.get(url);if(raster!=null)visibleBodies+=raster.bitmap.getAllocationByteCount();}
      long headroom=Math.max(budget,Math.min(deviceBudget-16L*1024*1024,MAX_WHOLE_PAGE_BYTES));
      return Math.min(MAX_WHOLE_PAGE_BYTES,Math.max(4L*1024*1024,headroom-visibleBodies-displayBytes));
    }
  }
  // Two physical-screen regions must fit for a sharp replacement. Charge them
  // to the same reader budget; evict speculative bodies before reducing detail.
  private long tileBudget(){
    return hasWholePageActive()?wholePageBudget():regionTileBudget();
  }
  private static void readSlots(Frame frame,JSONArray slots,float factor)throws JSONException{
    readSlots(frame,slots,factor,48);
  }
  private static void readSlots(Frame frame,JSONArray slots,float factor,int limit)throws JSONException{
    for(int i=0;i<slots.length()&&i<limit;i++){
      JSONObject item=slots.getJSONObject(i);
      Slot slot=new Slot();
      slot.url=item.getString("url");
      if(frame.panorama)slot.workKey=item.optString("workKey","");
      boolean subpixel=frame.panorama&&item.optBoolean("subpixel");
      slot.rect=subpixel?rect(item.getJSONArray("rect"),factor):rasterRect(item.getJSONArray("rect"),factor);
      slot.clip=item.has("clip")?(subpixel?rect(item.getJSONArray("clip"),factor):rasterRect(item.getJSONArray("clip"),factor)):null;
      slot.half=item.optString("half","");
      slot.alpha=(float)item.optDouble("alpha",1);
      slot.target=item.optBoolean("target");
      if(!frame.panorama&&(item.has("anchor")||i>0&&item.optBoolean("joinPrevious"))){
        RectF previous=item.has("anchor")?rasterRect(item.getJSONArray("anchor"),factor):frame.slots.get(i-1).rect;
        String joinAxis=item.optString("joinAxis","x");
        if("y".equals(joinAxis))slot.rect.offsetTo(slot.rect.left,previous.bottom);
        else slot.rect.offsetTo(previous.right,slot.rect.top);
        if(i<frame.expected.size())frame.expected.get(i).set(slot.rect);
      }
      frame.slots.add(slot);
    }
  }

  private static int roundBoundMin(double raw){return raw<=0?(int)Math.ceil(raw):(int)Math.round(raw);}
  private static int roundBoundMax(double raw){return raw>=0?(int)Math.floor(raw):(int)Math.round(raw);}
  private static Slot closestSlot(List<Slot> slots,RectF clip,float offsetX,float offsetY){
    if(slots.isEmpty())return null;
    if(clip==null)return slots.get(0);
    float cx=clip.centerX(),cy=clip.centerY(),best=Float.MAX_VALUE;
    Slot chosen=slots.get(0);
    for(Slot s:slots){
      float d=(float)Math.hypot(s.rect.centerX()+offsetX-cx,s.rect.centerY()+offsetY-cy);
      if(d<best){best=d;chosen=s;}
    }
    return chosen;
  }
  private static void joinPanoramaSlots(Frame frame,boolean vertical){
    int count=frame.slots.size();
    if(count<=1)return;
    int anchor=0;
    if(frame.clip!=null){
      float cx=frame.clip.centerX(),cy=frame.clip.centerY(),best=Float.MAX_VALUE;
      for(int i=0;i<count;i++){
        Slot s=frame.slots.get(i);
        float d=vertical?Math.abs(s.rect.centerY()-cy):Math.abs(s.rect.centerX()-cx);
        if(d<best){best=d;anchor=i;}
      }
    }
    for(int i=anchor+1;i<count;i++){
      Slot prev=frame.slots.get(i-1),curr=frame.slots.get(i);
      if(prev.clip!=null||curr.clip!=null)continue;
      boolean updated=false;
      if(vertical){
        if(Math.abs(curr.rect.top-prev.rect.bottom)<=2.5f&&Math.abs(curr.rect.left-prev.rect.left)<=2.5f){
          curr.rect.offsetTo(curr.rect.left,prev.rect.bottom);
          updated=true;
        }
      }else{
        if(Math.abs(curr.rect.left-prev.rect.right)<=2.5f&&Math.abs(curr.rect.top-prev.rect.top)<=2.5f){
          curr.rect.offsetTo(prev.rect.right,curr.rect.top);
          updated=true;
        }else if(Math.abs(prev.rect.left-curr.rect.right)<=2.5f&&Math.abs(curr.rect.top-prev.rect.top)<=2.5f){
          curr.rect.offsetTo(prev.rect.left-curr.rect.width(),curr.rect.top);
          updated=true;
        }
      }
      if(updated&&i<frame.expected.size())frame.expected.get(i).set(curr.rect);
    }
    for(int i=anchor-1;i>=0;i--){
      Slot curr=frame.slots.get(i),next=frame.slots.get(i+1);
      if(curr.clip!=null||next.clip!=null)continue;
      boolean updated=false;
      if(vertical){
        if(Math.abs(curr.rect.bottom-next.rect.top)<=2.5f&&Math.abs(curr.rect.left-next.rect.left)<=2.5f){
          curr.rect.offsetTo(curr.rect.left,next.rect.top-curr.rect.height());
          updated=true;
        }
      }else{
        if(Math.abs(curr.rect.right-next.rect.left)<=2.5f&&Math.abs(curr.rect.top-next.rect.top)<=2.5f){
          curr.rect.offsetTo(next.rect.left-curr.rect.width(),curr.rect.top);
          updated=true;
        }else if(Math.abs(curr.rect.left-next.rect.right)<=2.5f&&Math.abs(curr.rect.top-next.rect.top)<=2.5f){
          curr.rect.offsetTo(next.rect.right,curr.rect.top);
          updated=true;
        }
      }
      if(updated&&i<frame.expected.size())frame.expected.get(i).set(curr.rect);
    }
  }

  private static final class PanoramaConfig {
    final String anchorKey;
    final boolean enabled,vertical,rtl,keyedBodies;
    final float factor;
    final int minDelta,maxDelta,minCross,maxCross;
    final RectF safeArea;
    boolean coldInBand;
    final boolean guardPose,allowColdScroll;
    float frontMin=Float.NEGATIVE_INFINITY,frontMax=Float.POSITIVE_INFINITY;
    final boolean preparedMotion;
    float preparedBoundMin=Float.NEGATIVE_INFINITY,preparedBoundMax=Float.POSITIVE_INFINITY;
    boolean preparedBoundsReady;
    final Frame strip=new Frame();
    boolean hasCrossPan(){return minCross<maxCross;}
    PanoramaConfig(JSONObject data,float factor,RectF clip)throws JSONException{
      this.factor=factor;
      anchorKey=data.getString("anchorKey");
      enabled=data.optBoolean("enabled");
      vertical=data.optBoolean("vertical");
      rtl=data.optBoolean("rtl");
      preparedMotion=data.optBoolean("preparedMotion");
      double rawMin=data.getDouble("minDelta")*factor,rawMax=data.getDouble("maxDelta")*factor;
      int lo=roundBoundMin(rawMin),hi=roundBoundMax(rawMax);
      if(lo>hi)lo=hi=Math.round((float)((rawMin+rawMax)*0.5));
      minDelta=lo;maxDelta=hi;
      double rawMinCross=data.optDouble("minCross",0)*factor,rawMaxCross=data.optDouble("maxCross",0)*factor;
      int loCross=roundBoundMin(rawMinCross),hiCross=roundBoundMax(rawMaxCross);
      if(loCross>hiCross)loCross=hiCross=Math.round((float)((rawMinCross+rawMaxCross)*0.5));
      minCross=loCross;maxCross=hiCross;
      safeArea=rect(data.getJSONArray("safeArea"),factor);
      strip.clip=clip;
      strip.panorama=true;
      keyedBodies=data.optBoolean("keyedBodies");
      readSlots(strip,data.getJSONArray("strip"),factor,97);
      joinPanoramaSlots(strip,vertical);
      guardPose=data.optBoolean("guardPose");
      allowColdScroll=data.optBoolean("allowColdScroll");
      if(guardPose){
        boolean reverse=!vertical&&rtl;
        float start=Float.POSITIVE_INFINITY,end=Float.NEGATIVE_INFINITY;
        for(Slot slot:strip.slots){
          RectF area=slot.clip==null?slot.rect:slot.clip;
          start=Math.min(start,vertical?area.top:area.left);
          end=Math.max(end,vertical?area.bottom:area.right);
        }
        if(data.optBoolean(reverse?"moreAfter":"moreBefore"))frontMax=Math.max(0,(vertical?clip.top:clip.left)-start);
        if(data.optBoolean(reverse?"moreBefore":"moreAfter"))frontMin=Math.min(0,(vertical?clip.bottom:clip.right)-end);
      }
      JSONArray missing=data.optJSONArray("missingPages");
      if(missing!=null)for(int i=0;i<missing.length()&&i<97;i++)strip.expected.add(rasterRect(missing.getJSONArray(i),factor));
    }
  }
  private static final class ZoomPanConfig {
    final String anchorKey;
    final boolean enabled;
    final float factor;
    final int minDx,maxDx,minDy,maxDy;
    SwipeConfig turn;
    final RectF safeArea;
    ZoomPanConfig(JSONObject data,float factor)throws JSONException{
      this.factor=factor;
      anchorKey=data.getString("anchorKey");
      enabled=data.optBoolean("enabled");
      double rawMinX=data.getDouble("minDx")*factor,rawMaxX=data.getDouble("maxDx")*factor;
      int loX=roundBoundMin(rawMinX),hiX=roundBoundMax(rawMaxX);
      if(loX>hiX)loX=hiX=Math.round((float)((rawMinX+rawMaxX)*0.5));
      minDx=loX;maxDx=hiX;
      double rawMinY=data.getDouble("minDy")*factor,rawMaxY=data.getDouble("maxDy")*factor;
      int loY=roundBoundMin(rawMinY),hiY=roundBoundMax(rawMaxY);
      if(loY>hiY)loY=hiY=Math.round((float)((rawMinY+rawMaxY)*0.5));
      minDy=loY;maxDy=hiY;
      safeArea=rect(data.getJSONArray("safeArea"),factor);
    }
  }

  private static final class Side {
    final Frame frame;
    final int direction,token;
    final String key;
    final boolean pending;
    double panX,panY,sourceY,minY,maxY;
    Side(JSONObject data,float factor,RectF clip)throws JSONException{
      direction=data.getInt("direction");
      token=data.optInt("token");
      key=data.optString("key");
      pending="pending".equals(data.optString("kind"));
      if(pending||"native".equals(data.optString("kind"))){
        frame=new Frame();
        frame.clip=clip;
        frame.zoom=(float)data.optDouble("zoom",1);
        panX=data.optDouble("panX",0);panY=data.optDouble("panY",0);
        minY=data.optDouble("minY",0);maxY=data.optDouble("maxY",0);sourceY=data.optDouble("sourceY",0);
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
  private final MotionEstimator motion=new MotionEstimator();
  private final PathInterpolator zoomEasing=new PathInterpolator(0f,0f,0.2f,1f);
  private ZoomAnim zoomAnim;
  private long lastZoomAnimId;
  private final RectF animDrawRect=new RectF(),animClipRect=new RectF();
  private final Runnable finishZoomAnimAfterDraw=this::finishZoomAnim;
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
  private volatile Frame panoramaBase;
  // UI thread only. Keep the last drawable pose independent of mutable strip
  // bindings. Reuse slot storage and share the bitmaps, never copy their pixels.
  private float panoramaShown;
  private int blockedDirection;
  private long lastIntentTime;
  private final Frame panoramaFallback=new Frame();
  private void rememberPanoramaSlot(int index,Slot source,Bitmap bitmap,float dx,float dy){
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
    saved.url=source.url;saved.half=source.half;saved.workKey=source.workKey;saved.raster=source.raster;
  }
  private boolean panoramaCandidate,panoramaDragging,panoramaFlinging,panoramaTickPosted,panoramaFramePosted;
  private int panoramaOffsetPx,panoramaTotal,panoramaSent,panoramaBoundary,panoramaDragDir,panoramaLastBindOffset=Integer.MIN_VALUE;
  private float panoramaReverseAccum;
  private double panoramaPosition,panoramaSpeed,panoramaTau,panoramaCaughtSpeed,panoramaColdHoldMs;
  private long panoramaCaughtTime;
  private boolean panoramaFastGlide,panoramaGlided;
  private final Paint placeholderPaint=new Paint();
  private static double panoramaFlingTau(double speedCss){
    double base=360+260*Math.min(1.0,speedCss/4.0);
    double boost=speedCss<=4.0?0.0:720.0*Math.min(1.0,(speedCss-4.0)/8.0);
    return base+boost;
  }
  private int panoramaCrossOffsetPx,panoramaCrossTotal,panoramaCrossSent;
  private double panoramaCrossPos,panoramaCrossSpeed;
  private float boundMin,boundMax;
  private int panoramaBinds,panoramaSyncs,panoramaResyncRetries;
  private boolean needsPanoramaBind(){
    return panoramaLastBindOffset==Integer.MIN_VALUE||panoramaOffsetPx<=boundMin||panoramaOffsetPx>=boundMax;
  }
  private void postPanoramaTick(){
    if(!panoramaTickPosted){panoramaTickPosted=true;post(panoramaTick);}
  }
  private float panoramaLastPos,panoramaLastDelta,panoramaLastCrossPos,panoramaLastCrossDelta;
  private int flingFrames,flingMisses;
  private double longestFrameMs;
  private long panoramaVsyncNanos,panoramaPrevVsyncNanos,lastSyncTime,syncSeq,lastRebasedAck,panoramaLastMove,panoramaLastEventTime,panoramaLastTileCheck;
  private final NavigableMap<Long,int[]> panoramaAcks=new TreeMap<>();
  private final List<Slot> panoramaActiveSlots=new ArrayList<>();
  private final Set<String> panoramaWantedUrls=new HashSet<>();
  private final Slot motionTileScratch=new Slot();
  private final Choreographer.FrameCallback panoramaFrameCallback=frameTimeNanos->{
    panoramaFramePosted=false;
    if(!panoramaFlinging)return;
    panoramaVsyncNanos=frameTimeNanos;
    invalidate();
  };
  private void schedulePanoramaFrame(){
    if(isAttachedToWindow()&&!panoramaFramePosted){
      panoramaFramePosted=true;
      Choreographer.getInstance().postFrameCallback(panoramaFrameCallback);
    }
  }
  private void cancelPanoramaFrame(){
    if(panoramaFramePosted){
      Choreographer.getInstance().removeFrameCallback(panoramaFrameCallback);
      panoramaFramePosted=false;
    }
    panoramaVsyncNanos=0;
    panoramaPrevVsyncNanos=0;
  }
  private void promotePanoramaFallback(){
    if(panoramaBase==null)return;
    if(panoramaFallback.slots.isEmpty()&&current!=null){
      if(current.panorama)current.panoramaConfig=panoramaBase.panoramaConfig;
      return;
    }
    Frame held=new Frame();
    held.clip=panoramaBase.clip;
    held.panorama=true;
    held.panoramaConfig=panoramaBase.panoramaConfig;
    held.zoom=panoramaBase.zoom;
    held.landed=true;
    for(Slot s:panoramaFallback.slots){
      Slot copy=new Slot();
      copy.url=s.url;copy.half=s.half;copy.alpha=s.alpha;
      copy.raster=s.raster;copy.drawBitmap=s.drawBitmap;
      copy.rect=s.rect==null?null:new RectF(s.rect);
      copy.clip=s.clip==null?null:new RectF(s.clip);
      held.slots.add(copy);
    }
    current=held;
  }
  private final Runnable panoramaSettleTimeout=new Runnable(){
    @Override public void run(){
      if(panoramaBase!=null&&!panoramaDragging&&!panoramaFlinging){
        if(panoramaBase.panoramaConfig.guardPose){
          // Request a fresh geometry acknowledgement, never replay a delta.
          panoramaAcks.clear();
          syncPanorama(true,true);
          if(++panoramaResyncRetries<6)postDelayed(this,500);
          else{promotePanoramaFallback();resetPanorama();}
        }else{promotePanoramaFallback();resetPanorama();}
        invalidate();
      }
    }
  };
  private final Runnable finishPanoramaAfterDraw=()->{
    if(panoramaFlinging)settlePanorama();
  };
  private final Runnable panoramaTick=()->{
    panoramaTickPosted=false;
    if(!panoramaFlinging&&!panoramaDragging)return;
    if(needsPanoramaBind()){bindPanoramaPixels();if(panoramaDragging)invalidate();}
    if(panoramaBase!=null&&panoramaBase.zoom>1.001f){
      PanoramaConfig config=panoramaBase.panoramaConfig;
      float mdx=config.vertical?0f:(float)Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition));
      float mdy=config.vertical?(float)Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition)):0f;
      float cdx=config.vertical?(float)Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos)):0f;
      float cdy=config.vertical?0f:(float)Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos));
      refreshMotionTiles(panoramaBase,config.strip.slots,mdx+cdx,mdy+cdy,panoramaDragging,Math.hypot(panoramaSpeed,panoramaCrossSpeed),config.factor);
    }
    syncPanorama(false);
  };
  private Frame zoomPanBase;
  private boolean zoomPanCandidate,zoomPanDragging,zoomPanFlinging,zoomPanTickPosted,zoomPanFramePosted;
  private int zoomPanOffsetX,zoomPanOffsetY,zoomPanTotalX,zoomPanTotalY,zoomPanSentX,zoomPanSentY;
  private double zoomPanPosX,zoomPanPosY,zoomPanVx,zoomPanVy,zoomPanTau;
  private float zoomPanLastX,zoomPanLastY,zoomPanLastDx,zoomPanLastDy;
  private long zoomPanVsyncNanos,zoomPanPrevVsyncNanos,zoomPanLastSync,zoomPanSyncSeq,lastRebasedZoomPanAck,zoomPanLastMove,zoomPanLastTileCheck;
  private final NavigableMap<Long,int[]> zoomPanAcks=new TreeMap<>();
  private final Choreographer.FrameCallback zoomPanFrameCallback=frameTimeNanos->{
    zoomPanFramePosted=false;
    if(!zoomPanFlinging)return;
    zoomPanVsyncNanos=frameTimeNanos;
    invalidate();
  };
  private void scheduleZoomPanFrame(){
    if(isAttachedToWindow()&&!zoomPanFramePosted){
      zoomPanFramePosted=true;
      Choreographer.getInstance().postFrameCallback(zoomPanFrameCallback);
    }
  }
  private void cancelZoomPanFrame(){
    if(zoomPanFramePosted){
      Choreographer.getInstance().removeFrameCallback(zoomPanFrameCallback);
      zoomPanFramePosted=false;
    }
    zoomPanVsyncNanos=0;
    zoomPanPrevVsyncNanos=0;
  }
  private final Runnable zoomPanSettleTimeout=()->{
    if(zoomPanBase!=null&&!zoomPanDragging&&!zoomPanFlinging){
      resetZoomPan();
      invalidate();
    }
  };
  private final Runnable finishZoomPanAfterDraw=()->{
    if(zoomPanFlinging)settleZoomPan();
  };
  private final Runnable zoomPanTick=()->{
    zoomPanTickPosted=false;
    if(!zoomPanFlinging&&!zoomPanDragging)return;
    if(zoomPanBase!=null){
      refreshMotionTiles(zoomPanBase,zoomPanBase.slots,(float)zoomPanPosX,(float)zoomPanPosY,zoomPanDragging,Math.hypot(zoomPanVx,zoomPanVy),zoomPanBase.zoomPanConfig.factor);
    }
  };

  private boolean panoramaEnabled(Frame frame){
    return frame!=null&&frame.panorama&&frame.panoramaConfig!=null&&frame.panoramaConfig.enabled
      &&!frame.restoring&&!frame.scrubbing;
  }
  boolean draggingPanorama(){return panoramaDragging;}
  private boolean highFrameRateRequested;
  private boolean panoramaTransitionActive;
  private void syncFrameRateVote(){
    if(android.os.Build.VERSION.SDK_INT<35)return;
    boolean high=active&&(panoramaCandidate||panoramaDragging||panoramaFlinging||panoramaTransitionActive||swipeDragging||swipeBase!=null||zoomPanCandidate||zoomPanDragging||zoomPanFlinging||zoomAnim!=null);
    if(high==highFrameRateRequested)return;
    highFrameRateRequested=high;
    setRequestedFrameRate(high?View.REQUESTED_FRAME_RATE_CATEGORY_HIGH:View.REQUESTED_FRAME_RATE_CATEGORY_DEFAULT);
  }
  private void resetPanorama(){
    cancelPanoramaFrame();
    removeCallbacks(panoramaSettleTimeout);
    if(panoramaCandidate||panoramaDragging)motion.clear();
    removeCallbacks(finishPanoramaAfterDraw);
    removeCallbacks(panoramaTick);
    panoramaCandidate=panoramaDragging=panoramaFlinging=panoramaTickPosted=false;
    syncFrameRateVote();
    panoramaLastBindOffset=Integer.MIN_VALUE;
    panoramaBase=null;
    panoramaFallback.slots.clear();
    panoramaShown=0;
    blockedDirection=0;
    lastIntentTime=0;
    panoramaResyncRetries=0;
    panoramaActiveSlots.clear();
    panoramaWantedUrls.clear();
    panoramaAcks.clear();
    panoramaPosition=panoramaSpeed=panoramaCrossPos=panoramaCrossSpeed=0;
    panoramaCaughtSpeed=0;panoramaCaughtTime=0;panoramaColdHoldMs=0;
    panoramaFastGlide=false;panoramaGlided=false;
    panoramaOffsetPx=panoramaTotal=panoramaSent=panoramaBoundary=panoramaCrossOffsetPx=panoramaCrossTotal=panoramaCrossSent=0;
    panoramaLastCrossPos=panoramaLastCrossDelta=0;
    panoramaDragDir=0;
    panoramaReverseAccum=0f;
    lastRebasedAck=0;
  }
  private boolean beginPanorama(MotionEvent event,Frame frame){
    PanoramaConfig config=frame.panoramaConfig;
    if(!config.safeArea.contains(event.getX(),event.getY()))return false;
    removeCallbacks(panoramaSettleTimeout);
    boolean caught=panoramaFlinging;
    panoramaBinds=panoramaSyncs=0;
    if(caught){
      cancelPanoramaFrame();
      removeCallbacks(finishPanoramaAfterDraw);
      panoramaFlinging=false;
      panoramaCaughtSpeed=panoramaSpeed;
      panoramaCaughtTime=event.getEventTime();
      panoramaPosition=Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition));
      panoramaCrossPos=config.hasCrossPan()?Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos)):0;
    }else{
      panoramaCaughtSpeed=0;
      panoramaCaughtTime=0;
    }
    panoramaColdHoldMs=0;
    panoramaFastGlide=false;
    motion.clear();
    motion.addEvent(event,0);
    trackPointer(event,0,0);
    panoramaLastPos=config.vertical?downY:downX;
    panoramaLastCrossPos=config.vertical?downX:downY;
    panoramaLastDelta=0;
    panoramaLastCrossDelta=0;
    panoramaLastMove=event.getEventTime();
    panoramaLastEventTime=event.getEventTime();
    panoramaBoundary=0;
    panoramaSpeed=0;
    panoramaCrossSpeed=0;
    panoramaDragDir=0;
    panoramaReverseAccum=0f;
    panoramaCandidate=!caught;
    panoramaDragging=caught;
    syncFrameRateVote();
    lastSyncTime=SystemClock.uptimeMillis();
    return caught;
  }
  private boolean cancelPanoramaCandidate(){
    panoramaCandidate=false;
    motion.clear();
    syncFrameRateVote();
    // A tap or cross-axis gesture may have interrupted the final ACK wait.
    if(panoramaBase!=null)postDelayed(panoramaSettleTimeout,500);
    return false;
  }
  private boolean interceptPanorama(MotionEvent event){
    Frame base=panoramaBase!=null?panoramaBase:current;
    if(event.getActionMasked()!=MotionEvent.ACTION_MOVE||event.getPointerCount()!=1||!panoramaEnabled(base)){
      return cancelPanoramaCandidate();
    }
    motion.addEvent(event,0);
    PanoramaConfig config=base.panoramaConfig;
    boolean vertical=config.vertical;
    float x=Math.abs(event.getX()-downX),y=Math.abs(event.getY()-downY);
    if(config.hasCrossPan()){
      if(Math.hypot(x,y)<slopPx)return false;
    }else{
      float axis=vertical?y:x,cross=vertical?x:y;
      if(cross>=Math.max(24f*density,slopPx*2.5f)&&cross>axis*1.8f)return cancelPanoramaCandidate();
      if(axis<slopPx||axis<cross*0.6f)return false;
    }
    if(panoramaBase==null){
      for(Slot slot:base.slots)if(slot.raster!=null&&slot.alpha>0&&RectF.intersects(slot.rect,base.clip))
        rememberPanoramaSlot(panoramaFallback.slots.size(),slot,slot.raster.bitmap,0,0);
      if(config.preparedMotion&&config.preparedBoundsReady&&!config.coldInBand){
        boundMin=config.preparedBoundMin;
        boundMax=config.preparedBoundMax;
        panoramaLastBindOffset=0;
        panoramaActiveSlots.clear();
        panoramaWantedUrls.clear();
        float pad=(config.vertical?base.clip.height():base.clip.width())*1.5f;
        float start=(config.vertical?base.clip.top:base.clip.left)-pad;
        float end=(config.vertical?base.clip.bottom:base.clip.right)+pad;
        for(Slot slot:config.strip.slots){
          float lo=config.vertical?slot.rect.top:slot.rect.left;
          float hi=config.vertical?slot.rect.bottom:slot.rect.right;
          if(hi<=start||lo>=end)continue;
          panoramaActiveSlots.add(slot);
          if(!slot.url.isEmpty())panoramaWantedUrls.add(slot.url);
        }
      }
    }
    panoramaBase=base;
    pendingFrame=null;
    panoramaCandidate=false;
    panoramaDragging=true;
    syncFrameRateVote();
    movePanorama(vertical?event.getY():event.getX(),vertical?event.getX():event.getY(),event.getEventTime());
    return true;
  }
  private void movePanorama(float mainPos,float crossPos,long time){
    PanoramaConfig config=panoramaBase.panoramaConfig;
    float delta=mainPos-panoramaLastPos;
    float crossDelta=config.hasCrossPan()?(crossPos-panoramaLastCrossPos):0f;
    if(delta==0f&&crossDelta==0f)return;
    panoramaLastPos=mainPos;
    if(config.hasCrossPan())panoramaLastCrossPos=crossPos;
    double clamped=Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition));
    double overflow=panoramaPosition-clamped;
    if(overflow!=0&&delta*overflow<0){
      panoramaReverseAccum=0f;
      panoramaDragDir=delta>0f?1:-1;
    }else if(delta!=0f){
      float revThreshold=Math.max(2f,config.factor*1.25f);
      if(panoramaDragDir!=0&&delta*panoramaDragDir<0f){
        panoramaReverseAccum+=delta;
        if(Math.abs(panoramaReverseAccum)>=revThreshold){
          delta=panoramaReverseAccum;
          panoramaReverseAccum=0f;
          panoramaDragDir=delta>0f?1:-1;
        }else{
          delta=0f;
        }
      }else{
        if(panoramaReverseAccum!=0f){
          float combined=panoramaReverseAccum+delta;
          if(combined*panoramaDragDir>0f){
            delta=combined;
            panoramaReverseAccum=0f;
          }else{
            panoramaReverseAccum=combined;
            delta=0f;
          }
        }
        if(Math.abs(delta)>=0.45f)panoramaDragDir=delta>0f?1:-1;
      }
    }
    if(delta==0f&&crossDelta==0f)return;
    panoramaFastGlide=false;
    if(panoramaCaughtSpeed!=0&&((delta!=0f&&delta*panoramaCaughtSpeed<0f)||time-panoramaCaughtTime>450L))panoramaCaughtSpeed=0;
    panoramaLastEventTime=time;
    if(Math.abs(delta)>=0.45f){
      panoramaLastDelta=delta;
      panoramaLastMove=time;
    }
    if(Math.abs(crossDelta)>=0.45f){
      panoramaLastCrossDelta=crossDelta;
      panoramaLastMove=time;
    }
    if(overflow!=0&&delta*overflow<0)panoramaPosition=clamped+delta;
    else panoramaPosition+=delta;
    panoramaOffsetPx=Math.max(config.minDelta,Math.min(config.maxDelta,(int)Math.round(panoramaPosition)));
    double pull=panoramaPosition-panoramaOffsetPx;
    int sign=!config.vertical&&config.rtl?-1:1;
    panoramaBoundary=Math.abs(pull)>=40*config.factor?(pull<0?sign:-sign):0;
    if(config.hasCrossPan()){
      panoramaCrossPos=Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos+crossDelta));
      panoramaCrossOffsetPx=Math.max(config.minCross,Math.min(config.maxCross,(int)Math.round(panoramaCrossPos)));
    }
    // Prepared strips already own their first drawable snapshot. Defer
    // cache bookkeeping and missing work until the normal motion tick.
    invalidate();
    if(panoramaLastBindOffset==Integer.MIN_VALUE&&!config.preparedMotion){
      bindPanoramaPixels();
    }else if(needsPanoramaBind())postPanoramaTick();
    if(config.guardPose)limitPanoramaTravel(config);
    if(panoramaBase.zoom>1.001f){
      long now=SystemClock.uptimeMillis();
      if(now-panoramaLastTileCheck>=40&&Math.hypot(delta,crossDelta)<48*config.factor){
        panoramaLastTileCheck=now;
        postPanoramaTick();
      }
    }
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
    float crossPos=config.vertical?event.getX(index):event.getY(index);
    if(action==MotionEvent.ACTION_MOVE){
      motion.addEvent(event,index);
      movePanorama(pos,crossPos,event.getEventTime());
    }else if(action==MotionEvent.ACTION_UP){
      float tailMain=pos-panoramaLastPos,tailCross=config.hasCrossPan()?(crossPos-panoramaLastCrossPos):0f;
      if(tailMain*panoramaLastDelta+tailCross*panoramaLastCrossDelta>0)movePanorama(pos,crossPos,event.getEventTime());
      double maxSpeed=(maxFlingVelocity/1000d)*1.5;
      panoramaSpeed=motion.velocity(config.vertical,event.getEventTime(),config.factor,maxSpeed);
      panoramaCrossSpeed=config.hasCrossPan()?motion.velocity(!config.vertical,event.getEventTime(),config.factor,maxSpeed):0;
      if(event.getEventTime()-panoramaLastMove>=120){panoramaSpeed=0;panoramaCrossSpeed=0;}
      if(panoramaCaughtSpeed!=0&&panoramaSpeed*panoramaCaughtSpeed>0
          &&Math.abs(panoramaSpeed/config.factor)>=0.75
          &&event.getEventTime()-panoramaCaughtTime<=420L){
        double stackCap=(maxFlingVelocity/1000d)*2.5;
        panoramaSpeed=Math.max(-stackCap,Math.min(stackCap,panoramaSpeed+panoramaCaughtSpeed*0.75));
      }
      panoramaCaughtSpeed=0;
      panoramaCaughtTime=0;
      panoramaColdHoldMs=0;
      if((panoramaSpeed<0&&panoramaOffsetPx<=config.minDelta)||(panoramaSpeed>0&&panoramaOffsetPx>=config.maxDelta))panoramaSpeed=0;
      if(!config.hasCrossPan()||(panoramaCrossSpeed<0&&panoramaCrossOffsetPx<=config.minCross)||(panoramaCrossSpeed>0&&panoramaCrossOffsetPx>=config.maxCross))panoramaCrossSpeed=0;
      if(Math.abs(panoramaSpeed/config.factor)<0.08)panoramaSpeed=0;
      if(Math.abs(panoramaCrossSpeed/config.factor)<0.08)panoramaCrossSpeed=0;
      double speed=Math.hypot(panoramaSpeed,panoramaCrossSpeed)/config.factor;
      if(speed<=0){
        settlePanorama();
      }else{
        motion.clear();
        panoramaDragging=false;
        panoramaFlinging=true;
        syncFrameRateVote();
        panoramaPosition=Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition));
        panoramaCrossPos=config.hasCrossPan()?Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos)):0;
        panoramaTau=panoramaFlingTau(speed);
        panoramaFastGlide=speed>=4.5&&!config.hasCrossPan();
        flingFrames=flingMisses=0;
        longestFrameMs=0;
        panoramaVsyncNanos=0;
        panoramaPrevVsyncNanos=isAttachedToWindow()?System.nanoTime():SystemClock.elapsedRealtimeNanos();
        if(swipeListener!=null){
          double projected=panoramaSpeed*panoramaTau;
          float viewport=config.vertical?getHeight():getWidth();
          if(!panoramaHasRunway(config)||Math.abs(projected)>viewport*1.25f){
            lastIntentTime=SystemClock.uptimeMillis();
            try{
              swipeListener.send("native-panorama-sync",new JSONObject().put("session",session)
                .put("anchorKey",config.anchorKey).put("syncSeq",++syncSeq).put("deltaCssPx",0)
                .put("velocityCss",panoramaSpeed/config.factor)
                .put("motionOnly",true).put("intentCssPx",projected/config.factor));
            }catch(JSONException invalid){android.util.Log.w("OmiComic","Panorama launch intent",invalid);}
          }
        }
        schedulePanoramaFrame();
      }
    }
    return true;
  }
  private void settlePanorama(){
    if(panoramaFlinging&&android.util.Log.isLoggable("OmiMotion",android.util.Log.DEBUG))
      android.util.Log.d("OmiMotion","frames="+flingFrames+" maxIntervalMs="+longestFrameMs+" emptyDraws="+flingMisses+" binds="+panoramaBinds+" syncs="+panoramaSyncs);
    cancelPanoramaFrame();
    motion.clear();
    panoramaCandidate=panoramaDragging=panoramaFlinging=false;
    syncFrameRateVote();
    panoramaLastBindOffset=Integer.MIN_VALUE;
    panoramaPosition=panoramaOffsetPx;
    panoramaCrossPos=panoramaCrossOffsetPx;
    panoramaSpeed=0;
    panoramaCrossSpeed=0;
    panoramaFastGlide=false;
    panoramaColdHoldMs=0;
    panoramaResyncRetries=0;
    // A layout change can drop the final ACK. Bound the held pose.
    postDelayed(panoramaSettleTimeout,500);
    syncPanorama(true);
    invalidate();
  }
  // A fully decoded native strip needs no new DOM geometry until the
  // approaching edge runs low. Never count an undecoded slot across a gap.
  private boolean panoramaHasRunway(PanoramaConfig config){
    RectF clip=panoramaBase.clip;
    float start=(config.vertical?clip.top:clip.left)-panoramaOffsetPx;
    float end=(config.vertical?clip.bottom:clip.right)-panoramaOffsetPx;
    float viewport=end-start;
    double dir=panoramaSpeed!=0?panoramaSpeed:panoramaLastDelta;
    float lead=panoramaFlinging
      ?Math.max(viewport*2.5f,(float)Math.abs(panoramaSpeed)*900f)
      :Math.max(viewport,(float)Math.abs(panoramaSpeed)*340f);
    if(panoramaFlinging)lead=Math.min(lead,(float)(Math.abs(panoramaSpeed)*panoramaTau));
    if(config.guardPose){
      float margin=panoramaFlinging?viewport*1.25f:viewport*0.5f;
      if(dir<0&&panoramaOffsetPx-lead<=config.frontMin+margin&&config.frontMin>config.minDelta)return false;
      if(dir>0&&panoramaOffsetPx+lead>=config.frontMax-margin&&config.frontMax<config.maxDelta)return false;
    }
    if(dir<0)end+=lead;else start-=lead;
    List<Slot> slots=config.strip.slots;
    if(slots.isEmpty())return false;
    RectF first=slots.get(0).rect,last=slots.get(slots.size()-1).rect;
    boolean reverse=config.vertical?first.top>last.top:first.left>last.left;
    for(int n=0;n<slots.size();n++){
      Slot slot=slots.get(reverse?slots.size()-1-n:n);
      if(slot.drawBitmap==null||slot.alpha<=0)continue;
      RectF r=slot.clip!=null?slot.clip:slot.rect;
      float low=config.vertical?Math.max(r.top,slot.rect.top):Math.max(r.left,slot.rect.left);
      float high=config.vertical?Math.min(r.bottom,slot.rect.bottom):Math.min(r.right,slot.rect.right);
      if(low>start+1)return false;
      start=Math.max(start,high);
      if(start>=end)return true;
    }
    return false;
  }
  private void syncPanorama(boolean settling){syncPanorama(settling,false);}
  private void syncPanorama(boolean settling,boolean resync){
    if(swipeListener==null||panoramaBase==null)return;
    PanoramaConfig config=panoramaBase.panoramaConfig;
    long now=SystemClock.uptimeMillis();
    int total=panoramaTotal+panoramaOffsetPx,delta=total-panoramaSent;
    int crossTotal=panoramaCrossTotal+panoramaCrossOffsetPx,crossDelta=crossTotal-panoramaCrossSent;
    float viewport=config.vertical?getHeight():getWidth();
    if(panoramaDragging)panoramaSpeed=motion.velocity(config.vertical,panoramaLastEventTime,config.factor,maxFlingVelocity/1000d);
    boolean hasRunway=panoramaHasRunway(config);
    boolean needsUrgentSync=!hasRunway||config.coldInBand;
    long minInterval=needsUrgentSync?32:(panoramaFlinging?120:140);
    float minDeltaPx=needsUrgentSync?viewport*0.25f:(panoramaFlinging?viewport*1.25f:viewport/3f);
    if(!settling&&((delta==0&&(!config.guardPose||crossDelta==0))
        ||now-lastSyncTime<minInterval&&Math.max(Math.abs(delta),config.guardPose?Math.abs(crossDelta):0)<minDeltaPx))return;
    // Keep the JS motion watchdog alive and always deliver the final delta.
    if(!settling&&(!config.guardPose||crossDelta==0)&&hasRunway){
      if(now-lastSyncTime>=450){
        // A watchdog pulse must not move DOM nodes or acknowledge any travel.
        lastSyncTime=now;
        try{
          swipeListener.send("native-panorama-sync",new JSONObject().put("session",session)
            .put("anchorKey",config.anchorKey).put("syncSeq",++syncSeq).put("deltaCssPx",0).put("crossDeltaCssPx",0).put("motionOnly",true));
        }catch(JSONException invalid){android.util.Log.w("OmiComic","Panorama pulse",invalid);}
      }
      return;
    }
    panoramaSyncs++;
    try{
      long seq=++syncSeq;
      panoramaAcks.put(seq,new int[]{total,crossTotal});
      panoramaSent=total;
      panoramaCrossSent=crossTotal;
      lastSyncTime=now;
      swipeListener.send("native-panorama-sync",new JSONObject().put("session",session).put("anchorKey",config.anchorKey)
        .put("syncSeq",seq).put("deltaCssPx",delta/(double)config.factor)
        .put("crossDeltaCssPx",crossDelta/(double)config.factor)
        .put("velocityCss",panoramaSpeed/config.factor)
        .put("resync",resync?Boolean.TRUE:null)
        .put("settling",settling).put("boundaryDirection",settling?panoramaBoundary:0));
    }catch(JSONException invalid){android.util.Log.w("OmiComic","Panorama sync",invalid);}
  }
  private static boolean samePanoramaStrip(PanoramaConfig next,PanoramaConfig old){
    if(next==null||old==null||next.minDelta!=old.minDelta||next.maxDelta!=old.maxDelta
        ||next.minCross!=old.minCross||next.maxCross!=old.maxCross
        ||!next.strip.expected.equals(old.strip.expected)||next.strip.slots.size()!=old.strip.slots.size()||!sameRects(next.safeArea,old.safeArea))return false;
    for(int i=0;i<next.strip.slots.size();i++){
      Slot ns=next.strip.slots.get(i),os=old.strip.slots.get(i);
      if(!ns.workKey.equals(os.workKey)||!viewKey(ns).equals(viewKey(os))||ns.alpha!=os.alpha
          ||Math.abs(ns.rect.left-os.rect.left)>0.5f||Math.abs(ns.rect.top-os.rect.top)>0.5f
          ||Math.abs(ns.rect.width()-os.rect.width())>0.5f||Math.abs(ns.rect.height()-os.rect.height())>0.5f)return false;
    }
    return true;
  }
  private boolean tryFastRebasePanorama(Frame next){
    PanoramaConfig config=next.panoramaConfig;
    if(config==null||next.clip==null||panoramaWantedUrls.isEmpty())return false;
    RectF clip=next.clip;
    float pad=config.vertical?clip.height()*1.5f:clip.width()*1.5f;
    float start=(config.vertical?clip.top-pad:clip.left-pad)-panoramaOffsetPx;
    float end=(config.vertical?clip.bottom+pad:clip.right+pad)-panoramaOffsetPx;
    float nextBoundMin=Float.NEGATIVE_INFINITY,nextBoundMax=Float.POSITIVE_INFINITY;
    for(int i=0;i<config.strip.slots.size();i++){
      Slot slot=config.strip.slots.get(i);
      float lo=config.vertical?slot.rect.top:slot.rect.left;
      float hi=config.vertical?slot.rect.bottom:slot.rect.right;
      float enter=start+panoramaOffsetPx-hi,leave=end+panoramaOffsetPx-lo;
      if(hi<=start||lo>=end){
        if(hi<=start)nextBoundMax=Math.min(nextBoundMax,enter);
        else nextBoundMin=Math.max(nextBoundMin,leave);
        slot.raster=null;slot.drawBitmap=null;
        continue;
      }
      if(slot.raster==null||slot.drawBitmap==null||!panoramaWantedUrls.contains(slot.url))return false;
      nextBoundMin=Math.max(nextBoundMin,enter);
      nextBoundMax=Math.min(nextBoundMax,leave);
    }
    config.coldInBand=false;
    if(config.preparedMotion){
      panoramaActiveSlots.clear();
      for(Slot slot:config.strip.slots)if(slot.drawBitmap!=null)panoramaActiveSlots.add(slot);
    }
    panoramaBase=next;
    boundMin=nextBoundMin;
    boundMax=nextBoundMax;
    panoramaLastBindOffset=panoramaOffsetPx;
    return true;
  }
  private static String panoramaSlotKey(Slot slot){
    if(slot.workKey!=null&&!slot.workKey.isEmpty())return slot.half.isEmpty()?"k:"+slot.workKey:"k:"+slot.workKey+"\n"+slot.half;
    return slot.url.isEmpty()?null:viewKey(slot);
  }
  private boolean rebasePanorama(Frame next,long ack){
    PanoramaConfig config=next.panoramaConfig,old=panoramaBase.panoramaConfig;
    if(!panoramaEnabled(next)||!old.anchorKey.equals(config.anchorKey)||old.vertical!=config.vertical||old.rtl!=config.rtl){
      resetPanorama();
      return false;
    }
    if(ack<lastRebasedAck||ack>syncSeq)return true;
    if(old.guardPose&&ack!=lastRebasedAck&&!panoramaAcks.containsKey(ack))return true;
    boolean finalGuard=old.guardPose&&!panoramaDragging&&!panoramaFlinging;
    if(finalGuard&&(panoramaAcks.isEmpty()||ack!=panoramaAcks.lastKey()))return true;
    if((panoramaDragging||panoramaFlinging)&&ack==lastRebasedAck&&old.frontMin==config.frontMin&&old.frontMax==config.frontMax&&Math.abs(next.zoom-panoramaBase.zoom)<=0.001f&&sameRects(next.clip,panoramaBase.clip)&&samePanoramaStrip(config,old))return true;
    float actualShift=Float.NaN,actualCrossShift=Float.NaN;
    Map<String,Slot> oldByKey=new HashMap<>();
    if(old!=null){
      for(Slot s:old.strip.slots){String k=panoramaSlotKey(s);if(k!=null)oldByKey.put(k,s);}
      if(config!=null){
        Map<String,Slot> nextByKey=new HashMap<>();
        for(Slot s:config.strip.slots){String k=panoramaSlotKey(s);if(k!=null)nextByKey.put(k,s);}
        float clipCx=panoramaBase.clip!=null?panoramaBase.clip.centerX():getWidth()/2f;
        float clipCy=panoramaBase.clip!=null?panoramaBase.clip.centerY():getHeight()/2f;
        float bestVisibleDist=Float.MAX_VALUE,bestDist=Float.MAX_VALUE;
        float visibleShift=Float.NaN,fallbackShift=Float.NaN;
        float visibleCrossShift=Float.NaN,fallbackCrossShift=Float.NaN;
        int dx=old.vertical?panoramaCrossOffsetPx:panoramaOffsetPx,dy=old.vertical?panoramaOffsetPx:panoramaCrossOffsetPx;
        for(Slot s:old.strip.slots){
          String k=panoramaSlotKey(s);
          Slot ns=k==null?null:nextByKey.get(k);
          if(ns==null)continue;
          // Match the web geometry correction: keep the same point within
          // the page under the viewport centre when a late header resizes it.
          RectF before=s.clip!=null?s.clip:s.rect,after=ns.clip!=null?ns.clip:ns.rect;
          float point=old.vertical?clipCy-dy:clipCx-dx;
          float start=old.vertical?before.top:before.left;
          float length=old.vertical?before.height():before.width();
          float fraction=Math.max(0,Math.min(1,(point-start)/Math.max(1,length)));
          float dist=Math.abs(point-(start+length*fraction));
          float shift=(old.vertical?after.top:after.left)-start
            +fraction*((old.vertical?after.height():after.width())-length);
          float crossShift=old.vertical?(after.centerX()-before.centerX()):(after.centerY()-before.centerY());
          swipeDrawRect.set(s.rect);
          swipeDrawRect.offset(dx,dy);
          if(s.drawBitmap!=null&&(panoramaBase.clip==null||RectF.intersects(swipeDrawRect,panoramaBase.clip))){
            if(dist<bestVisibleDist){bestVisibleDist=dist;visibleShift=shift;visibleCrossShift=crossShift;}
          }
          if(dist<bestDist){bestDist=dist;fallbackShift=shift;fallbackCrossShift=crossShift;}
        }
        actualShift=!Float.isNaN(visibleShift)?visibleShift:fallbackShift;
        actualCrossShift=!Float.isNaN(visibleCrossShift)?visibleCrossShift:fallbackCrossShift;
      }
    }
    if(finalGuard&&!config.allowColdScroll){
      float posTol=Math.max(3f,config.factor*1.5f);
      // A shared off-screen page alone cannot validate the landing.
      if(Math.abs(panoramaShown-panoramaOffsetPx)<=0.55f)for(Slot shown:panoramaFallback.slots){
        if(!RectF.intersects(shown.clip==null?shown.rect:shown.clip,next.clip))continue;
        boolean matched=false;
        for(Slot candidate:config.strip.slots){
          String shownKey=panoramaSlotKey(shown),candidateKey=panoramaSlotKey(candidate);
          boolean sameKey=shownKey!=null&&candidateKey!=null?shownKey.equals(candidateKey):viewKey(shown).equals(viewKey(candidate));
          if(sameKey&&nearRects(shown.rect,candidate.rect,posTol)
              &&(shown.clip==null?candidate.clip==null:candidate.clip!=null&&nearRects(shown.clip,candidate.clip,posTol))){
            matched=true;break;
          }
        }
        if(!matched)return true;
      }
      if(Float.isNaN(actualShift)||Math.abs(actualShift-panoramaOffsetPx)>posTol
          ||Math.abs(actualCrossShift-panoramaCrossOffsetPx)>posTol)return true;
      List<Slot> visibleGuardSlots=new ArrayList<>();
      List<Raster> visibleGuardBodies=new ArrayList<>();
      synchronized(cacheLock){
        for(Slot slot:config.strip.slots)if(RectF.intersects(slot.clip==null?slot.rect:slot.clip,next.clip)){
          Raster body=null;
          if(config.keyedBodies&&slot.url.isEmpty()&&!slot.workKey.isEmpty()){
            for(Map.Entry<String,String> entry:pageKeys.entrySet()){
              if(!slot.workKey.equals(entry.getValue()))continue;
              Raster candidate=cachedBody(entry.getKey());
              if(displayReady(candidate)&&(candidate.request==null
                  ||(candidate.request.generation==generation&&!candidate.request.cancelled&&slot.workKey.equals(candidate.request.key)))){
                body=candidate;
                break;
              }
            }
          }else{
            body=cachedBody(slot.url);
          }
          if(!displayReady(body))return true;
          visibleGuardSlots.add(slot);
          visibleGuardBodies.add(body);
        }
      }
      boolean adjustEnabled=NativeImageAdjustments.changed(effects);
      for(int i=0;i<visibleGuardSlots.size();i++){
        Slot slot=visibleGuardSlots.get(i);
        Raster body=visibleGuardBodies.get(i);
        Bitmap pixels=adjustEnabled?adjust(rasterAdjustmentKey(body),body.bitmap):body.bitmap;
        if(pixels==null)return true;
        slot.raster=body;
        slot.drawBitmap=pixels;
      }
      if(safePanoramaShift(config,next.clip,0,0)!=0||!coversExpected(config.strip,next.expected))return true;
    }
    int[] total=panoramaAcks.get(ack);
    if(!Float.isNaN(actualShift)||total!=null){
      int applied=!Float.isNaN(actualShift)?Math.round(actualShift):(total[0]-panoramaTotal);
      double appliedD=!Float.isNaN(actualShift)?actualShift:applied;
      int expectedApplied=total!=null?(total[0]-panoramaTotal):0;
      int discrepancy=applied-expectedApplied;
      panoramaTotal+=applied;
      if(discrepancy!=0){
        panoramaSent+=discrepancy;
        Map<Long,int[]> pendingMap=total!=null?panoramaAcks.tailMap(ack,false):panoramaAcks;
        for(Map.Entry<Long,int[]> entry:pendingMap.entrySet())entry.getValue()[0]+=discrepancy;
      }
      panoramaPosition=Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition-appliedD));
      panoramaOffsetPx=Math.max(config.minDelta,Math.min(config.maxDelta,(int)Math.round(panoramaPosition)));
      panoramaShown-=appliedD;
    }
    if(!Float.isNaN(actualCrossShift)||total!=null){
      int crossApplied=!Float.isNaN(actualCrossShift)?Math.round(actualCrossShift):(total[1]-panoramaCrossTotal);
      double crossAppliedD=!Float.isNaN(actualCrossShift)?actualCrossShift:crossApplied;
      int crossExpected=total!=null?(total[1]-panoramaCrossTotal):0;
      int crossDiscrepancy=crossApplied-crossExpected;
      panoramaCrossTotal+=crossApplied;
      if(crossDiscrepancy!=0){
        panoramaCrossSent+=crossDiscrepancy;
        Map<Long,int[]> pendingMap=total!=null?panoramaAcks.tailMap(ack,false):panoramaAcks;
        for(Map.Entry<Long,int[]> entry:pendingMap.entrySet())entry.getValue()[1]+=crossDiscrepancy;
      }
      if(config.hasCrossPan()){
        panoramaCrossPos=Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos-crossAppliedD));
        panoramaCrossOffsetPx=Math.max(config.minCross,Math.min(config.maxCross,(int)Math.round(panoramaCrossPos)));
      }else{
        panoramaCrossOffsetPx=0;
        panoramaCrossPos=0;
      }
    }
    if(total!=null){
      panoramaAcks.headMap(ack,true).clear();
      lastRebasedAck=ack;
    }
    if(!panoramaDragging&&!panoramaFlinging&&panoramaAcks.isEmpty()){
      // Preserve the last complete pose across the final ACK while bodies load.
      Frame held=new Frame();
      held.clip=next.clip;held.panorama=true;held.panoramaConfig=config;held.zoom=next.zoom;held.landed=true;
      for(Slot slot:config.strip.slots)if(RectF.intersects(slot.rect,next.clip)){
        synchronized(cacheLock){slot.raster=cachedBody(slot.url);}
        String k=panoramaSlotKey(slot);
        Slot os=k==null?null:oldByKey.get(k);
        if(slot.raster==null&&os!=null)slot.raster=os.raster;
        if(slot.raster!=null&&displayReady(slot.raster)){
          slot.drawBitmap=NativeImageAdjustments.changed(effects)?adjust(rasterAdjustmentKey(slot.raster),slot.raster.bitmap):slot.raster.bitmap;
          held.slots.add(slot);
        }else if(os!=null&&os.drawBitmap!=null){
          slot.drawBitmap=os.drawBitmap;
          held.slots.add(slot);
        }
      }
      if(!panoramaFallback.slots.isEmpty()&&(!coversExpected(held,next.expected)
          ||safePanoramaShift(config,next.clip,0,0)!=0)){
        held.slots.clear();
        held.slots.addAll(panoramaFallback.slots);
      }else bindPanoramaUnderlay(held);
      if(config.allowColdScroll||!held.slots.isEmpty()||held.panoramaUnderlay!=null)current=held;
      boolean observing=panoramaCandidate;
      panoramaCandidate=false;
      resetPanorama();
      panoramaCandidate=observing;
      syncFrameRateVote();
      return false;
    }
    for(Slot ns:config.strip.slots){
      if(ns.raster==null){
        String k=panoramaSlotKey(ns);
        Slot os=k==null?null:oldByKey.get(k);
        if(os!=null&&os.raster!=null){ns.raster=os.raster;ns.drawBitmap=os.drawBitmap;}
      }
    }
    if((panoramaDragging||panoramaFlinging)&&tryFastRebasePanorama(next)){
      if(panoramaFlinging)schedulePanoramaFrame();
      else invalidate();
      return true;
    }
    panoramaBase=next;
    panoramaLastBindOffset=Integer.MIN_VALUE;
    bindPanoramaPixels();
    if(panoramaFlinging)schedulePanoramaFrame();
    else invalidate();
    return true;
  }
  private boolean zoomPanEnabled(Frame frame){
    return frame!=null&&!frame.panorama&&frame.zoom>1.001f&&!frame.restoring&&!frame.scrubbing
      &&frame.zoomPanConfig!=null&&frame.zoomPanConfig.enabled&&!frame.slots.isEmpty();
  }
  boolean draggingZoomPan(){return zoomPanDragging;}
  private void resetZoomPan(){
    cancelZoomPanFrame();
    removeCallbacks(zoomPanSettleTimeout);
    if(zoomPanCandidate||zoomPanDragging)motion.clear();
    removeCallbacks(finishZoomPanAfterDraw);
    removeCallbacks(zoomPanTick);
    zoomPanCandidate=zoomPanDragging=zoomPanFlinging=zoomPanTickPosted=false;
    syncFrameRateVote();
    zoomPanBase=null;
    zoomPanAcks.clear();
    zoomPanPosX=zoomPanPosY=zoomPanVx=zoomPanVy=0;
    zoomPanOffsetX=zoomPanOffsetY=zoomPanTotalX=zoomPanTotalY=zoomPanSentX=zoomPanSentY=0;
    zoomPanLastDx=zoomPanLastDy=0;
    lastRebasedZoomPanAck=0;
  }
  private boolean beginZoomPan(MotionEvent event,Frame frame){
    ZoomPanConfig config=frame.zoomPanConfig;
    if(!config.safeArea.contains(event.getX(),event.getY()))return false;
    removeCallbacks(zoomPanSettleTimeout);
    boolean caught=zoomPanFlinging;
    if(caught){
      cancelZoomPanFrame();
      removeCallbacks(finishZoomPanAfterDraw);
      zoomPanFlinging=false;
      zoomPanPosX=zoomPanOffsetX;
      zoomPanPosY=zoomPanOffsetY;
    }
    motion.clear();
    motion.addEvent(event,0);
    trackPointer(event,0,0);
    zoomPanLastX=downX;zoomPanLastY=downY;
    zoomPanLastDx=zoomPanLastDy=0;
    zoomPanLastMove=event.getEventTime();
    zoomPanVx=zoomPanVy=0;
    // WebView needs DOWN to own a subsequent outward swipe. Decide on MOVE.
    zoomPanCandidate=true;
    zoomPanDragging=false;
    if(caught)syncZoomPan(true);
    zoomPanLastSync=SystemClock.uptimeMillis();
    return false;
  }
  private boolean cancelZoomPanCandidate(){
    zoomPanCandidate=false;
    motion.clear();
    syncFrameRateVote();
    if(zoomPanBase!=null)postDelayed(zoomPanSettleTimeout,500);
    return false;
  }
  private void bindZoomPanPixels(Frame frame){
    if(frame==null)return;
    boolean missing=false;
    for(Slot slot:frame.slots)if(slot.raster==null){missing=true;break;}
    if(missing){
      synchronized(cacheLock){
        for(Slot slot:frame.slots)if(slot.raster==null)slot.raster=cachedBody(slot.url);
      }
    }
    for(Slot slot:frame.slots){
      if(slot.raster==null)continue;
      if(slot.drawBitmap==null)slot.drawBitmap=NativeImageAdjustments.changed(effects)?adjust(rasterAdjustmentKey(slot.raster),slot.raster.bitmap):slot.raster.bitmap;
      if(!NativeImageAdjustments.changed(effects)||slot.drawBitmap!=null){
        TilePresentation shown=tilePresentations.get(viewKey(slot));
        if(shown!=null&&shown.current!=null&&shown.current.boundBitmaps==null)tilesReady(shown.current,false);
      }
    }
  }
  private void refreshMotionTiles(Frame base,List<Slot> slots,float dx,float dy,boolean dragging,double speed,float factor){
    if(base==null||base.zoom<=1.001f||base.restoring||base.clip==null)return;
    boolean allowPlan=dragging||speed/Math.max(0.5f,factor)<1.8;
    if(!allowPlan)return;
    List<Slot> visibleMoved=new ArrayList<>();
    List<TilePresentation> visibleShown=new ArrayList<>();
    for(int i=0;i<slots.size();i++){
      Slot src=slots.get(i);
      if(src.raster==null||src.raster.sample<=1)continue;
      Slot moved=new Slot();
      moved.url=src.url;moved.half=src.half;moved.alpha=src.alpha;moved.raster=src.raster;
      moved.rect=new RectF(src.rect);moved.rect.offset(dx,dy);
      if(src.clip!=null){moved.clip=new RectF(src.clip);moved.clip.offset(dx,dy);}
      if(!RectF.intersects(moved.rect,base.clip)||(moved.clip!=null&&!RectF.intersects(moved.clip,base.clip)))continue;
      if(fitsBody(moved,src.raster))continue;
      String vk=viewKey(src);
      TilePresentation shown=tilePresentations.get(vk);
      if(shown==null){shown=new TilePresentation();tilePresentations.put(vk,shown);}
      visibleMoved.add(moved);
      visibleShown.add(shown);
    }
    if(visibleMoved.isEmpty())return;
    RectF detailClip=frameDetailClip(base);
    boolean deep=base.zoom>DEEP_ZOOM_THRESHOLD;
    long alloc=(deep?wholePageBudget():regionTileBudget())/Math.max(1,visibleMoved.size());
    List<TilePlan> plans=new ArrayList<>(visibleMoved.size());
    List<TilePlan> aheads=new ArrayList<>(visibleMoved.size());
    Set<String> wanted=new HashSet<>();
    for(int i=0;i<visibleMoved.size();i++){
      Slot moved=visibleMoved.get(i);
      TilePresentation shown=visibleShown.get(i);
      TilePlan plan=tilePlan(moved,detailClip,alloc,true,deep);
      TilePlan ahead=plan!=null?plannedDetails.get(viewKey(moved)):null;
      plans.add(plan);
      aheads.add(ahead);
      if(plan!=null)wanted.addAll(plan.keys);
      if(shown.current!=null)wanted.addAll(shown.current.keys);
      if(ahead!=null)wanted.addAll(ahead.keys);
    }
    synchronized(cacheLock){
      wanted.addAll(pendingDetailKeys);
      if(!visibleTiles.equals(wanted)){visibleTiles.clear();visibleTiles.addAll(wanted);trim();}
    }
    boolean dirty=false;
    for(int i=0;i<visibleMoved.size();i++){
      Slot moved=visibleMoved.get(i);
      TilePresentation shown=visibleShown.get(i);
      TilePlan plan=plans.get(i);
      TilePlan ahead=aheads.get(i);
      if(plan!=null&&ahead!=null&&!sameTiles(ahead,plan))tilesReady(atSlot(ahead,moved),true);
      if(!sameTiles(shown.current,plan)&&tilesReady(plan,true)&&(plan==null||coversDetail(plan,moved,detailClip))){
        shown.previous=null;shown.current=plan;shown.started=0;dirty=true;
      }else if(shown.current!=null&&shown.current.boundBitmaps==null&&tilesReady(shown.current,false)){
        dirty=true;
      }
    }
    if(dirty)invalidate();
  }
  private void refreshMotionTilesNow(){
    if(zoomPanBase!=null){
      refreshMotionTiles(zoomPanBase,zoomPanBase.slots,(float)zoomPanPosX,(float)zoomPanPosY,zoomPanDragging||!zoomPanFlinging,Math.hypot(zoomPanVx,zoomPanVy),zoomPanBase.zoomPanConfig.factor);
    }else if(panoramaBase!=null&&panoramaBase.zoom>1.001f){
      PanoramaConfig config=panoramaBase.panoramaConfig;
      float mdx=config.vertical?0f:(float)Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition));
      float mdy=config.vertical?(float)Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition)):0f;
      float cdx=config.vertical?(float)Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos)):0f;
      float cdy=config.vertical?0f:(float)Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos));
      refreshMotionTiles(panoramaBase,config.strip.slots,mdx+cdx,mdy+cdy,panoramaDragging||!panoramaFlinging,Math.hypot(panoramaSpeed,panoramaCrossSpeed),config.factor);
    }
  }
  private boolean interceptZoomPan(MotionEvent event){
    Frame base=zoomPanBase!=null?zoomPanBase:current;
    if(event.getActionMasked()!=MotionEvent.ACTION_MOVE||event.getPointerCount()!=1||!zoomPanEnabled(base)){
      return cancelZoomPanCandidate();
    }
    motion.addEvent(event,0);
    float dx=event.getX()-downX,dy=event.getY()-downY;
    if(Math.hypot(dx,dy)<slopPx)return false;
    ZoomPanConfig config=base.zoomPanConfig;
    // Only a fresh outward gesture at the physical edge can change pages.
    int remainMin=config.minDx-zoomPanOffsetX,remainMax=config.maxDx-zoomPanOffsetX;
    if(Math.abs(dx)>Math.abs(dy)*1.5f&&((dx<0&&remainMin>=-1)||(dx>0&&remainMax<=1))){
      Side side=config.turn==null?null:config.turn.side(dx);
      if(side==null||side.frame==null||side.pending)return cancelZoomPanCandidate();
      if(Math.abs(dx)<18*config.factor)return false;
      if(!bindSwipePixels(side.frame))return cancelZoomPanCandidate();
      // Freeze the caught pose once. Subsequent WebView ACKs must never
      // translate either half of a page turn in progress.
      double y=Math.max(side.minY,Math.min(side.maxY,side.sourceY+zoomPanOffsetY/(double)config.factor));
      translateSlots(side.frame,0,(float)((y-side.panY)*config.factor));
      side.panY=y;
      translateSlots(base,zoomPanOffsetX,zoomPanOffsetY);
      resetZoomPan();
      swipeBase=current=base;
      pendingFrame=null;
      base.swipe=config.turn;
      bindSwipePixels(base);
      velocity=VelocityTracker.obtain();
      velocity.addMovement(event);
      swipeDragging=true;
      syncFrameRateVote();
      slopOffset=Math.signum(dx)*18*config.factor;
      moveTo(event.getX());
      return true;
    }
    zoomPanBase=base;
    pendingFrame=null;
    zoomPanCandidate=false;
    zoomPanDragging=true;
    syncFrameRateVote();
    bindZoomPanPixels(zoomPanBase);
    moveZoomPan(event.getX(),event.getY(),event.getEventTime());
    return true;
  }
  private static void translateSlots(Frame frame,float x,float y){
    if(x==0&&y==0)return;
    for(Slot slot:frame.slots){
      slot.rect.offset(x,y);
      if(slot.clip!=null)slot.clip.offset(x,y);
    }
  }
  private void moveZoomPan(float x,float y,long time){
    ZoomPanConfig config=zoomPanBase.zoomPanConfig;
    float dx=x-zoomPanLastX,dy=y-zoomPanLastY;
    if(dx==0f&&dy==0f)return;
    zoomPanLastX=x;zoomPanLastY=y;
    if(Math.hypot(dx,dy)>=0.45f){
      zoomPanLastDx=dx;zoomPanLastDy=dy;
      zoomPanLastMove=time;
    }
    zoomPanPosX=Math.max(config.minDx,Math.min(config.maxDx,zoomPanPosX+dx));
    zoomPanPosY=Math.max(config.minDy,Math.min(config.maxDy,zoomPanPosY+dy));
    zoomPanOffsetX=Math.max(config.minDx,Math.min(config.maxDx,(int)Math.round(zoomPanPosX)));
    zoomPanOffsetY=Math.max(config.minDy,Math.min(config.maxDy,(int)Math.round(zoomPanPosY)));
    invalidate();
    long now=SystemClock.uptimeMillis();
    if(now-zoomPanLastTileCheck>=40){
      zoomPanLastTileCheck=now;
      if(!zoomPanTickPosted&&Math.hypot(dx,dy)<48*config.factor){zoomPanTickPosted=true;post(zoomPanTick);}
    }
  }
  private boolean touchZoomPan(MotionEvent event){
    int action=event.getActionMasked(),index=event.findPointerIndex(activePointerId);
    if(action==MotionEvent.ACTION_POINTER_DOWN||action==MotionEvent.ACTION_CANCEL||index<0){
      settleZoomPan();
      return action!=MotionEvent.ACTION_POINTER_DOWN;
    }
    if(action==MotionEvent.ACTION_MOVE){
      motion.addEvent(event,index);
      moveZoomPan(event.getX(index),event.getY(index),event.getEventTime());
    }else if(action==MotionEvent.ACTION_UP){
      float upDx=event.getX(index)-zoomPanLastX,upDy=event.getY(index)-zoomPanLastY;
      if(upDx*zoomPanLastDx+upDy*zoomPanLastDy>0)moveZoomPan(event.getX(index),event.getY(index),event.getEventTime());
      ZoomPanConfig config=zoomPanBase.zoomPanConfig;
      double maxSpeed=maxFlingVelocity/1000d;
      zoomPanVx=motion.velocity(false,event.getEventTime(),config.factor,maxSpeed);
      zoomPanVy=motion.velocity(true,event.getEventTime(),config.factor,maxSpeed);
      if(event.getEventTime()-zoomPanLastMove>=120){zoomPanVx=0;zoomPanVy=0;}
      boolean canX=(zoomPanVx<0&&zoomPanOffsetX>config.minDx)||(zoomPanVx>0&&zoomPanOffsetX<config.maxDx);
      boolean canY=(zoomPanVy<0&&zoomPanOffsetY>config.minDy)||(zoomPanVy>0&&zoomPanOffsetY<config.maxDy);
      if(!canX||Math.abs(zoomPanVx/config.factor)<0.08)zoomPanVx=0;
      if(!canY||Math.abs(zoomPanVy/config.factor)<0.08)zoomPanVy=0;
      double speed=Math.hypot(zoomPanVx,zoomPanVy)/config.factor;
      if(speed<=0){
        settleZoomPan();
      }else{
        motion.clear();
        zoomPanDragging=false;
        zoomPanFlinging=true;
        syncFrameRateVote();
        zoomPanPosX=zoomPanOffsetX;
        zoomPanPosY=zoomPanOffsetY;
        zoomPanTau=240+160*Math.min(1,speed/4);
        zoomPanVsyncNanos=0;
        zoomPanPrevVsyncNanos=isAttachedToWindow()?System.nanoTime():SystemClock.elapsedRealtimeNanos();
        scheduleZoomPanFrame();
      }
    }
    return true;
  }
  private void settleZoomPan(){
    cancelZoomPanFrame();
    motion.clear();
    zoomPanCandidate=zoomPanDragging=zoomPanFlinging=false;
    syncFrameRateVote();
    zoomPanPosX=zoomPanOffsetX;zoomPanPosY=zoomPanOffsetY;
    zoomPanVx=zoomPanVy=0;
    postDelayed(zoomPanSettleTimeout,500);
    syncZoomPan(true);
    invalidate();
  }
  private void syncZoomPan(boolean settling){
    if(!settling||swipeListener==null||zoomPanBase==null)return;
    ZoomPanConfig config=zoomPanBase.zoomPanConfig;
    long now=SystemClock.uptimeMillis();
    int totalX=zoomPanTotalX+zoomPanOffsetX,totalY=zoomPanTotalY+zoomPanOffsetY;
    int dx=totalX-zoomPanSentX,dy=totalY-zoomPanSentY;
    try{
      long seq=++zoomPanSyncSeq;
      zoomPanAcks.put(seq,new int[]{totalX,totalY});
      zoomPanSentX=totalX;zoomPanSentY=totalY;
      zoomPanLastSync=now;
      swipeListener.send("native-zoom-pan-sync",new JSONObject().put("session",session).put("anchorKey",config.anchorKey)
        .put("syncSeq",seq).put("dxCssPx",dx/(double)config.factor).put("dyCssPx",dy/(double)config.factor).put("settling",true));
    }catch(JSONException invalid){android.util.Log.w("OmiComic","Zoom pan sync",invalid);}
  }
  private boolean rebaseZoomPan(Frame next,long ack){
    ZoomPanConfig config=next.zoomPanConfig,old=zoomPanBase.zoomPanConfig;
    if(!zoomPanEnabled(next)||old==null||!old.anchorKey.equals(config.anchorKey)){
      resetZoomPan();
      return false;
    }
    if(ack<lastRebasedZoomPanAck||ack>zoomPanSyncSeq)return true;
    float shiftX=0,shiftY=0;
    boolean matched=false;
    Map<String,Slot> oldByKey=new HashMap<>();
    for(Slot s:zoomPanBase.slots)oldByKey.put(viewKey(s),s);
    for(Slot ns:next.slots){
      Slot os=oldByKey.get(viewKey(ns));
      if(os!=null){shiftX=ns.rect.left-os.rect.left;shiftY=ns.rect.top-os.rect.top;matched=true;break;}
    }
    int[] ackTotal=zoomPanAcks.get(ack);
    int appliedX=matched?Math.round(shiftX):(ackTotal!=null?ackTotal[0]-zoomPanTotalX:0);
    int appliedY=matched?Math.round(shiftY):(ackTotal!=null?ackTotal[1]-zoomPanTotalY:0);
    if(matched||ackTotal!=null){
      int expectedX=ackTotal!=null?(ackTotal[0]-zoomPanTotalX):0;
      int expectedY=ackTotal!=null?(ackTotal[1]-zoomPanTotalY):0;
      int discrepancyX=appliedX-expectedX,discrepancyY=appliedY-expectedY;
      zoomPanTotalX+=appliedX;zoomPanTotalY+=appliedY;
      if(discrepancyX!=0||discrepancyY!=0){
        zoomPanSentX+=discrepancyX;zoomPanSentY+=discrepancyY;
        Map<Long,int[]> pendingMap=ackTotal!=null?zoomPanAcks.tailMap(ack,false):zoomPanAcks;
        for(int[] entry:pendingMap.values()){entry[0]+=discrepancyX;entry[1]+=discrepancyY;}
      }
      zoomPanOffsetX=Math.max(config.minDx,Math.min(config.maxDx,zoomPanOffsetX-appliedX));
      zoomPanOffsetY=Math.max(config.minDy,Math.min(config.maxDy,zoomPanOffsetY-appliedY));
      zoomPanPosX=Math.max(config.minDx,Math.min(config.maxDx,zoomPanPosX-(matched?shiftX:appliedX)));
      zoomPanPosY=Math.max(config.minDy,Math.min(config.maxDy,zoomPanPosY-(matched?shiftY:appliedY)));
    }
    if(ackTotal!=null){
      zoomPanAcks.headMap(ack,true).clear();
      lastRebasedZoomPanAck=ack;
    }
    synchronized(cacheLock){
      pinned.clear();
      if(current!=null)for(Slot slot:current.slots)pinned.add(slot.url);
      for(Slot ns:next.slots){
        Slot os=oldByKey.get(viewKey(ns));
        ns.raster=cachedBody(ns.url);
        pinned.add(ns.url);
        if(ns.raster==null&&os!=null)ns.raster=os.raster;
        if(ns.raster!=null)ns.drawBitmap=os!=null&&os.raster==ns.raster?os.drawBitmap:null;
      }
    }
    bindZoomPanPixels(next);
    if(!zoomPanCandidate&&!zoomPanDragging&&!zoomPanFlinging&&zoomPanAcks.isEmpty()){
      Frame settled=next;
      resetZoomPan();
      pendingFrame=settled;
      commitFrame();
      return true;
    }
    zoomPanBase=next;
    invalidate();
    return true;
  }
  // Bind near pixels on the UI thread outside draw. Do not keep evicted
  // bitmaps alive for the entire mounted strip.
  private void bindPanoramaPixels(){
    PanoramaConfig config=panoramaBase.panoramaConfig;
    RectF clip=panoramaBase.clip;
    float step=config.vertical?clip.height():clip.width();
    float pad=step*1.5f;
    double dir=panoramaSpeed!=0?panoramaSpeed:panoramaLastDelta;
    float warmBefore=dir>0?step*2.5f:step,warmAfter=dir<0?step*2.5f:step;
    float start=(config.vertical?clip.top-pad:clip.left-pad)-panoramaOffsetPx;
    float end=(config.vertical?clip.bottom+pad:clip.right+pad)-panoramaOffsetPx;
    float warmStart=start-warmBefore,warmEnd=end+warmAfter;
    panoramaBinds++;
    panoramaLastBindOffset=panoramaOffsetPx;
    // Compute the exact interval in which the same slots intersect the
    // prefetch band. No per-frame allocations or lock until an edge crosses.
    boundMin=Float.NEGATIVE_INFINITY;
    boundMax=Float.POSITIVE_INFINITY;
    panoramaActiveSlots.clear();
    List<Slot> unbound=null,warmExtra=null;
    for(Slot slot:config.strip.slots){
      float lo=config.vertical?slot.rect.top:slot.rect.left;
      float hi=config.vertical?slot.rect.bottom:slot.rect.right;
      float enter=start+panoramaOffsetPx-hi,leave=end+panoramaOffsetPx-lo;
      if(hi<=start||lo>=end){
        if(hi<=start)boundMax=Math.min(boundMax,enter);
        else boundMin=Math.max(boundMin,leave);
        slot.raster=null;slot.drawBitmap=null;
        if(hi>warmStart&&lo<warmEnd){if(warmExtra==null)warmExtra=new ArrayList<>();warmExtra.add(slot);}
        continue;
      }
      boundMin=Math.max(boundMin,enter);
      boundMax=Math.min(boundMax,leave);
      panoramaActiveSlots.add(slot);
      if(slot.raster==null){if(unbound==null)unbound=new ArrayList<>();unbound.add(slot);}
    }
    // Advance the decode window from native coordinates, even while the
    // WebView has not yet returned the next strip.
    panoramaWantedUrls.clear();
    if(config.keyedBodies&&unbound!=null)synchronized(cacheLock){
      for(Slot slot:unbound)if(slot.url.isEmpty()&&!slot.workKey.isEmpty()){
        for(Map.Entry<String,String> entry:pageKeys.entrySet()){
          if(!slot.workKey.equals(entry.getValue()))continue;
          Raster body=cachedBody(entry.getKey());
          if(displayReady(body)&&(body.request==null
              ||(body.request.generation==generation&&!body.request.cancelled&&slot.workKey.equals(body.request.key)))){
            slot.url=entry.getKey();
            break;
          }
        }
      }
    }
    for(Slot slot:panoramaActiveSlots)if(!slot.url.isEmpty())panoramaWantedUrls.add(slot.url);
    List<Slot> reload=null;
    List<Raster> warm=null;
    Set<String> onScreenKeys=new HashSet<>(),aheadKeys=new HashSet<>();
    if(config.keyedBodies&&!config.strip.slots.isEmpty()){
      float visibleStart=(config.vertical?clip.top:clip.left)-panoramaOffsetPx;
      float visibleEnd=(config.vertical?clip.bottom:clip.right)-panoramaOffsetPx;
      float crossStart=(config.vertical?clip.left:clip.top)-panoramaCrossOffsetPx;
      float crossEnd=(config.vertical?clip.right:clip.bottom)-panoramaCrossOffsetPx;
      List<Slot> slots=config.strip.slots;
      RectF first=slots.get(0).rect,last=slots.get(slots.size()-1).rect;
      boolean reverse=config.vertical?first.top>last.top:first.left>last.left;
      if(dir>0)reverse=!reverse;
      for(int n=0;n<slots.size();n++){
        Slot slot=slots.get(reverse?slots.size()-1-n:n);
        RectF area=slot.clip==null?slot.rect:slot.clip;
        float lo=config.vertical?Math.max(area.top,slot.rect.top):Math.max(area.left,slot.rect.left);
        float hi=config.vertical?Math.min(area.bottom,slot.rect.bottom):Math.min(area.right,slot.rect.right);
        float enter=visibleStart+panoramaOffsetPx-hi,leave=visibleEnd+panoramaOffsetPx-lo;
        if(hi<=visibleStart)boundMax=Math.min(boundMax,enter);
        else if(lo>=visibleEnd)boundMin=Math.max(boundMin,leave);
        else{boundMin=Math.max(boundMin,enter);boundMax=Math.min(boundMax,leave);}
        if(slot.workKey.isEmpty())continue;
        float crossLo=config.vertical?Math.max(area.left,slot.rect.left):Math.max(area.top,slot.rect.top);
        float crossHi=config.vertical?Math.min(area.right,slot.rect.right):Math.min(area.bottom,slot.rect.bottom);
        if(crossHi<=crossStart||crossLo>=crossEnd)continue;
        if(hi>visibleStart&&lo<visibleEnd)onScreenKeys.add(slot.workKey);
        else if(aheadKeys.size()<3&&(dir<0?lo>=visibleEnd:dir>0&&hi<=visibleStart))aheadKeys.add(slot.workKey);
      }
      aheadKeys.addAll(onScreenKeys);
    }
    boolean prioritiesChanged=false;
    synchronized(cacheLock){
      if(config.keyedBodies&&(!onScreenKeys.isEmpty()||!aheadKeys.isEmpty())
          &&(!visibleKeys.equals(onScreenKeys)||!focusedKeys.equals(aheadKeys))){
        visibleKeys.clear();visibleKeys.addAll(onScreenKeys);
        focusedKeys.clear();focusedKeys.addAll(aheadKeys);
        refreshBodyPriorities();
        prioritiesChanged=true;
      }
      if(!pinned.equals(panoramaWantedUrls)){
        pinned.clear();
        pinned.addAll(panoramaWantedUrls);
        if(!pending.isEmpty())refreshBodyPriorities();
      }
      if(unbound!=null)for(Slot slot:unbound){
        if(slot.url.isEmpty())continue;
        slot.raster=cachedBody(slot.url);
        if(slot.raster==null){if(reload==null)reload=new ArrayList<>();reload.add(slot);}
      }
      if(warmExtra!=null)for(Slot slot:warmExtra){
        Raster r=slot.url.isEmpty()?null:cachedBody(slot.url);
        if(r==null&&config.keyedBodies&&!slot.workKey.isEmpty()){
          for(Map.Entry<String,String> entry:pageKeys.entrySet()){
            if(!slot.workKey.equals(entry.getValue()))continue;
            Raster candidate=cachedBody(entry.getKey());
            if(displayReady(candidate)&&(candidate.request==null
                ||(candidate.request.generation==generation&&!candidate.request.cancelled&&slot.workKey.equals(candidate.request.key)))){
              r=candidate;
              break;
            }
          }
        }
        if(r!=null&&!r.textureWarmRequested){r.textureWarmRequested=true;if(warm==null)warm=new ArrayList<>();warm.add(r);}
      }
    }
    if(prioritiesChanged){foreground.reprioritize();prefetch.reprioritize();}
    if(reload!=null)for(Slot slot:reload)reloadBody(slot,panoramaBase);
    config.coldInBand=false;
    for(int i=0;i<panoramaActiveSlots.size();i++){
      Slot slot=panoramaActiveSlots.get(i);
      if(slot.raster==null){config.coldInBand=true;slot.drawBitmap=null;continue;}
      if(!slot.raster.textureWarmRequested){
        slot.raster.textureWarmRequested=true;
        if(warm==null)warm=new ArrayList<>();
        warm.add(slot.raster);
      }
      slot.drawBitmap=NativeImageAdjustments.changed(effects)?adjust(rasterAdjustmentKey(slot.raster),slot.raster.bitmap):slot.raster.bitmap;
      if(slot.drawBitmap==null)config.coldInBand=true;
      if(panoramaBase.zoom>1.001f){
        TilePresentation shown=tilePresentations.get(viewKey(slot));
        if(shown!=null&&shown.current!=null&&shown.current.boundBitmaps==null)tilesReady(shown.current,false);
      }
    }
    if(warm!=null){
      final List<Raster> pendingWarm=warm;
      try{
        textureWarm.execute(()->{
          for(Raster r:pendingWarm){
            boolean ok;
            synchronized(cacheLock){ok=!stopped&&!r.bitmap.isRecycled()&&(r.request==null||validGeneration(r.request.generation));}
            if(!ok)return;
            r.bitmap.prepareToDraw();
          }
        });
      }catch(RejectedExecutionException ignored){}
    }
  }
  // Only constrain presentation. Input, decode priorities and ACKs keep their
  // logical coordinates. A missing body forbids the interval of translations
  // where it would enter the clip. Real gutters and absent tiles impose no limit.
  private float safePanoramaShift(PanoramaConfig config,RectF clip,float requested,float cross){
    boolean vertical=config.vertical,blocked=false;
    float low=Float.NEGATIVE_INFINITY,high=Float.POSITIVE_INFINITY;
    int count=config.strip.slots.size();
    for(int i=0;i<count+config.strip.expected.size();i++){
      RectF area;
      if(i<count){
        Slot slot=config.strip.slots.get(i);
        if(slot.drawBitmap!=null||slot.alpha<=0)continue;
        area=slot.rect;
        if(slot.clip!=null){
          swipeClipRect.set(area);
          if(!swipeClipRect.intersect(slot.clip))continue;
          area=swipeClipRect;
        }
      }else area=config.strip.expected.get(i-count);
      if(vertical?(area.right+cross<=clip.left||area.left+cross>=clip.right)
                 :(area.bottom+cross<=clip.top||area.top+cross>=clip.bottom))continue;
      float before=vertical?clip.top-area.bottom:clip.left-area.right;
      float after=vertical?clip.bottom-area.top:clip.right-area.left;
      if(requested>before&&requested<after)blocked=true;
      if(panoramaShown<=before+0.5f)high=Math.min(high,before);
      else if(panoramaShown>=after-0.5f)low=Math.max(low,after);
      else if(requested>before&&requested<after)return Float.NaN;
    }
    if(config.guardPose){
      low=Math.max(low,config.frontMin);
      high=Math.min(high,config.frontMax);
    }else if(!blocked)return requested;
    return low<=high?Math.max(low,Math.min(high,requested)):Float.NaN;
  }
  // Consume only drawable travel. Never accumulate hidden distance while
  // waiting for a body, or a reverse MOVE would first repay that distance.
  private boolean limitPanoramaTravel(PanoramaConfig config){
    float requested=(float)Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition));
    float safe=(config.allowColdScroll||panoramaFastGlide||panoramaGlided)
      ?Math.max(config.frontMin,Math.min(config.frontMax,requested))
      :(config.coldInBand||!config.strip.expected.isEmpty()||needsPanoramaBind()
        ?safePanoramaShift(config,panoramaBase.clip,requested,panoramaCrossOffsetPx)
        :Math.max(config.frontMin,Math.min(config.frontMax,requested)));
    if(Float.isNaN(safe))safe=panoramaShown;
    if(safe!=requested){
      int direction=requested>safe?1:-1;
      float blockedDist=requested-safe;
      float intentPx=panoramaFlinging
        ?direction*Math.max(Math.abs(blockedDist),(float)Math.abs(panoramaSpeed*panoramaTau))
        :blockedDist;
      long now=SystemClock.uptimeMillis();
      if(swipeListener!=null&&(direction!=blockedDirection||now-lastIntentTime>=64)){
        lastIntentTime=now;
        blockedDirection=direction;
        try{
          swipeListener.send("native-panorama-sync",new JSONObject().put("session",session)
            .put("anchorKey",config.anchorKey).put("syncSeq",++syncSeq).put("deltaCssPx",0)
            .put("motionOnly",true).put("intentCssPx",intentPx/config.factor));
        }catch(JSONException invalid){android.util.Log.w("OmiComic","Panorama intent",invalid);}
      }
      panoramaPosition=safe;
      panoramaOffsetPx=Math.round(safe);
      panoramaBoundary=0;
      return true;
    }else blockedDirection=0;
    return false;
  }
  private void drawPanorama(Canvas canvas){
    PanoramaConfig config=panoramaBase.panoramaConfig;
    // A decode or ACK may invalidate between pulses. Never integrate that
    // interval twice. Detached canvases have no Choreographer traversal.
    long pulse=isAttachedToWindow()?panoramaVsyncNanos:SystemClock.elapsedRealtimeNanos();
    boolean blocked=false;
    if(panoramaFlinging&&pulse<=panoramaPrevVsyncNanos)schedulePanoramaFrame();
    if(panoramaFlinging&&pulse>panoramaPrevVsyncNanos){
      panoramaVsyncNanos=0;
      double interval=(pulse-panoramaPrevVsyncNanos)/1_000_000.0;
      panoramaPrevVsyncNanos=pulse;
      longestFrameMs=Math.max(longestFrameMs,interval);
      flingFrames++;
      double dtMs=Math.min(120.0,interval);
      double prevSpeed=panoramaSpeed;
      if(dtMs>0){
        double currentSpeedCss=Math.hypot(panoramaSpeed,panoramaCrossSpeed)/config.factor;
        double effectiveTau=panoramaTau;
        if(currentSpeedCss<0.45){
          double u=Math.max(0.0,currentSpeedCss/0.45);
          double blend=2.0*u-u*u;
          effectiveTau=Math.min(panoramaTau,220.0+(panoramaTau-220.0)*blend);
        }
        double decay=Math.exp(-dtMs/effectiveTau);
        panoramaPosition=Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition+panoramaSpeed*effectiveTau*(1-decay)));
        panoramaSpeed*=decay;
        if(config.hasCrossPan()){
          panoramaCrossPos=Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos+panoramaCrossSpeed*effectiveTau*(1-decay)));
          panoramaCrossSpeed*=decay;
          if(panoramaCrossPos<=config.minCross||panoramaCrossPos>=config.maxCross)panoramaCrossSpeed=0;
        }
      }
      panoramaOffsetPx=Math.max(config.minDelta,Math.min(config.maxDelta,(int)Math.round(panoramaPosition)));
      panoramaCrossOffsetPx=config.hasCrossPan()?Math.max(config.minCross,Math.min(config.maxCross,(int)Math.round(panoramaCrossPos))):0;
      blocked=config.guardPose&&limitPanoramaTravel(config);
      if(blocked&&panoramaColdHoldMs<1200.0){
        panoramaColdHoldMs+=dtMs;
        panoramaSpeed=prevSpeed*Math.exp(-dtMs/2500.0);
      }else if(!blocked){
        panoramaColdHoldMs=0;
      }
      if(panoramaFastGlide&&Math.abs(panoramaSpeed)/config.factor<1.5)panoramaFastGlide=false;
      boolean mainPinned=(panoramaPosition<=config.minDelta&&panoramaSpeed<=0)||(panoramaPosition>=config.maxDelta&&panoramaSpeed>=0);
      boolean crossPinned=!config.hasCrossPan()||(panoramaCrossPos<=config.minCross&&panoramaCrossSpeed<=0)||(panoramaCrossPos>=config.maxCross&&panoramaCrossSpeed>=0);
      double activeSpeed=Math.hypot(mainPinned?0:panoramaSpeed,crossPinned?0:panoramaCrossSpeed)/config.factor;
      if(activeSpeed<0.02||(mainPinned&&crossPinned)){
        post(finishPanoramaAfterDraw);
      }else{
        postPanoramaTick();
        schedulePanoramaFrame();
      }
    }
    boolean smoothMotion=(panoramaDragging||panoramaFlinging)&&!blocked;
    float mainShift=smoothMotion?(float)Math.max(config.minDelta,Math.min(config.maxDelta,panoramaPosition)):panoramaOffsetPx;
    float crossShift=config.hasCrossPan()?(smoothMotion?(float)Math.max(config.minCross,Math.min(config.maxCross,panoramaCrossPos)):panoramaCrossOffsetPx):0f;
    boolean allowPlaceholder=config.allowColdScroll||panoramaFastGlide||panoramaGlided;
    // A hot bound band needs no second slot traversal.
    if(allowPlaceholder){
      if(config.guardPose)mainShift=Math.max(config.frontMin,Math.min(config.frontMax,mainShift));
    }else if(config.coldInBand||!config.strip.expected.isEmpty()||needsPanoramaBind()){
      mainShift=safePanoramaShift(config,panoramaBase.clip,mainShift,crossShift);
    }
    float fdx=config.vertical?crossShift:mainShift;
    float fdy=config.vertical?mainShift:crossShift;
    boolean zoomed=panoramaBase.zoom>1.001f;
    canvas.save();
    canvas.clipRect(panoramaBase.clip);
    canvas.save();
    canvas.translate(fdx,fdy);
    int drawn=0,drawnBitmaps=0;
    boolean sawPlaceholder=false;
    int slotCount=Float.isNaN(mainShift)?0:config.strip.slots.size();
    for(int i=0;i<slotCount;i++){
      Slot slot=config.strip.slots.get(i);
      swipeDrawRect.set(slot.rect);
      swipeDrawRect.offset(fdx,fdy);
      if(slot.alpha<=0||!RectF.intersects(swipeDrawRect,panoramaBase.clip))continue;
      if(slot.clip!=null){
        swipeClipRect.set(slot.clip);
        swipeClipRect.offset(fdx,fdy);
        if(!RectF.intersects(swipeClipRect,panoramaBase.clip)||!RectF.intersects(swipeClipRect,swipeDrawRect))continue;
        canvas.save();
        canvas.clipRect(slot.clip);
      }
      if(slot.drawBitmap==null){
        if(allowPlaceholder){
          int r=Color.red(background),g=Color.green(background),b=Color.blue(background);
          int lum=(r*299+g*587+b*114)/1000;
          placeholderPaint.setColor(lum>128?0x10000000:0x12FFFFFF);
          float inset=Math.max(1f,config.factor*2f);
          if(slot.rect.width()>inset*2&&slot.rect.height()>inset*2){
            canvas.drawRect(slot.rect.left+inset,slot.rect.top+inset,slot.rect.right-inset,slot.rect.bottom-inset,placeholderPaint);
          }else{
            canvas.drawRect(slot.rect,placeholderPaint);
          }
          sawPlaceholder=true;
          panoramaGlided=true;
          drawn++;
        }
        if(slot.clip!=null)canvas.restore();
        continue;
      }
      if(slot.raster!=null&&slot.drawBitmap==slot.raster.bitmap)slot.raster.textureWarmRequested=true;
      pagePaint.setAlpha(Math.round(slot.alpha*255));
      canvas.drawBitmap(slot.drawBitmap,null,slot.rect,pagePaint);
      if(zoomed&&slot.raster!=null){
        TilePresentation shown=tilePresentations.get(viewKey(slot));
        if(shown!=null&&shown.current!=null){
          float detailAlpha=detailBlendAlpha(slot.rect,slot.raster);
          if(detailAlpha>0.004f){
            pagePaint.setAlpha(Math.round(slot.alpha*detailAlpha*255));
            drawBoundTiles(canvas,shown.current,slot,slot.rect);
          }
        }
      }
      if(slot.clip!=null)canvas.restore();
      rememberPanoramaSlot(drawnBitmaps++,slot,slot.drawBitmap,fdx,fdy);
      drawn++;
    }
    canvas.restore();
    if(drawn==0){if(panoramaFlinging)flingMisses++;drawSwipeGroup(canvas,panoramaFallback,0);}
    else{
      panoramaShown=mainShift;
      if(drawnBitmaps>0){
        while(panoramaFallback.slots.size()>drawnBitmaps)panoramaFallback.slots.remove(panoramaFallback.slots.size()-1);
        if(!sawPlaceholder&&!panoramaFastGlide)panoramaGlided=false;
      }
    }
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
    if(zoomPanDragging||zoomPanFlinging){settleZoomPan();return;}
    if(swipeBase!=null||velocity!=null||panoramaCandidate||zoomPanCandidate||zoomAnim!=null)resetSwipe();
  }
  private void resetSwipe(){
    cancelZoomAnim();
    resetPanorama();
    resetZoomPan();
    releaseTracker();
    stopSettle();
    clearCommit();
    deferredGeometry=null;
    if(swipeBase!=null)restoreRestingFrame(swipeBase);
  }
  @Override protected void onSizeChanged(int w,int h,int oldW,int oldH){
    super.onSizeChanged(w,h,oldW,oldH);
    resetSwipe();
    if(current!=null){current.swipe=null;current.panoramaConfig=null;current.zoomPanConfig=null;}
    if(pendingFrame!=null){pendingFrame.swipe=null;pendingFrame.panoramaConfig=null;pendingFrame.zoomPanConfig=null;}
    queuedGeometry=null;
  }
  private void trackPointer(MotionEvent e,int index,float origin){
    activePointerId=e.getPointerId(index);
    lastMoveX=downX=e.getX(index);
    lastMoveDx=0;
    downY=e.getY(index);
    dragOriginPx=travel=origin;
    slopOffset=0;
    if(velocity!=null){velocity.clear();velocity.addMovement(e);}
  }
  // A same-page ACK can still be waiting for one evicted bitmap. Its
  // incoming geometry must not take the chained controls away from the user.
  private boolean pendingNavigation(){
    return pendingFrame!=null&&(current==null||current.swipe==null||!current.swipe.chained
      ||pendingFrame.swipe==null||!current.swipe.pageKey.equals(pendingFrame.swipe.pageKey));
  }
  boolean trackingSwipe(){return velocity!=null||panoramaCandidate||panoramaDragging||zoomPanCandidate||zoomPanDragging;}
  boolean onInterceptSwipeTouch(MotionEvent e){
    int action=e.getActionMasked();
    if(action==MotionEvent.ACTION_DOWN){
      if(zoomAnim!=null)finishZoomAnim();
      boolean settling=swipeBase!=null&&!swipeDragging;
      releaseTracker();
      panoramaCandidate=false;zoomPanCandidate=false;
      syncFrameRateVote();
      Frame panorama=panoramaBase!=null?panoramaBase:current;
      if(active&&panoramaEnabled(panorama))return beginPanorama(e,panorama);
      Frame zp=zoomPanBase!=null?zoomPanBase:current;
      if(active&&swipeBase==null&&zoomPanEnabled(zp))return beginZoomPan(e,zp);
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
        syncFrameRateVote();
      }
      trackPointer(e,0,origin);
      return swipeDragging;
    }
    if(panoramaCandidate)return interceptPanorama(e);
    if(panoramaDragging)return true;
    if(zoomPanCandidate)return interceptZoomPan(e);
    if(zoomPanDragging)return true;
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
    syncFrameRateVote();
    bindSwipePixels(swipeBase);
    swipeDragging=true;
    slopOffset=Math.signum(dx)*slopPx;
    // ViewGroup sends this first winning MOVE only to the cancelled child.
    moveTo(e.getX());
    return true;
  }
  boolean onSwipeTouchEvent(MotionEvent e){
    if(panoramaDragging)return touchPanorama(e);
    if(zoomPanDragging)return touchZoomPan(e);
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
    if(swipeBase.zoom>1.001f&&slopOffset!=0&&travel*slopOffset<0)travel=0;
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
  private void refreshPixels(){refreshPixels(null);}
  private void refreshPixels(Raster published){
    if(panoramaBase!=null){
      PanoramaConfig config=panoramaBase.panoramaConfig;
      if(published!=null&&(config.keyedBodies||panoramaDragging||panoramaFlinging)){
        RectF clip=panoramaBase.clip;
        float pad=config.vertical?clip.height()*1.5f:clip.width()*1.5f;
        float start=(config.vertical?clip.top-pad:clip.left-pad)-panoramaOffsetPx;
        float end=(config.vertical?clip.bottom+pad:clip.right+pad)-panoramaOffsetPx;
        boolean warmNeeded=false,needsDraw=false;
        String publishedKey=null;
        if(config.keyedBodies){
          if(published.preview||published.bitmap.isRecycled()
              ||published.request!=null&&published.request.generation!=generation)return;
          synchronized(cacheLock){
            if(cache.get(published.url)!=published)return;
            String registeredKey=pageKeys.get(published.url);
            publishedKey=published.request!=null?published.request.key:registeredKey;
            if(registeredKey!=null&&!registeredKey.equals(publishedKey))return;
          }
          if(published.request!=null&&published.request.cancelled)return;
        }
        List<String> newlyPinned=null;
        for(Slot slot:config.strip.slots){
          float lo=config.vertical?slot.rect.top:slot.rect.left;
          float hi=config.vertical?slot.rect.bottom:slot.rect.right;
          if(hi<=start||lo>=end)continue;
          if(config.keyedBodies&&!slot.workKey.isEmpty()){
            if(!slot.workKey.equals(publishedKey))continue;
            if(!slot.url.equals(published.url)){
              slot.url=published.url;
              if(panoramaWantedUrls.add(slot.url)){
                if(newlyPinned==null)newlyPinned=new ArrayList<>();
                newlyPinned.add(slot.url);
              }
            }
          }
          if(slot.url.equals(published.url)&&(slot.raster==null||slot.drawBitmap==null||slot.raster.bitmap.getWidth()<=published.bitmap.getWidth())){
            Bitmap pixels=NativeImageAdjustments.changed(effects)?adjust(rasterAdjustmentKey(published),published.bitmap):published.bitmap;
            if(config.keyedBodies&&pixels==null)continue;
            slot.raster=published;
            slot.drawBitmap=pixels;
            if(!published.textureWarmRequested){published.textureWarmRequested=true;warmNeeded=true;}
            needsDraw=true;
          }
        }
        if(newlyPinned!=null)synchronized(cacheLock){pinned.addAll(newlyPinned);}
        if(warmNeeded){
          try{
            textureWarm.execute(()->{
              boolean ok;
              synchronized(cacheLock){ok=!stopped&&!published.bitmap.isRecycled()&&(published.request==null||validGeneration(published.request.generation));}
              if(ok)published.bitmap.prepareToDraw();
            });
          }catch(RejectedExecutionException ignored){}
        }
        boolean stillCold=false;
        for(Slot slot:config.strip.slots){
          float lo=config.vertical?slot.rect.top:slot.rect.left;
          float hi=config.vertical?slot.rect.bottom:slot.rect.right;
          if(hi<=start||lo>=end)continue;
          if(slot.drawBitmap==null&&slot.alpha>0){stillCold=true;break;}
        }
        if(!stillCold)config.coldInBand=false;
        if(needsDraw){
          if(panoramaFlinging)schedulePanoramaFrame();else invalidate();
        }
        return;
      }
      panoramaLastBindOffset=Integer.MIN_VALUE;
      bindPanoramaPixels();
      if(panoramaFlinging)schedulePanoramaFrame();else invalidate();
      return;
    }
    if(zoomPanBase!=null){
      bindZoomPanPixels(zoomPanBase);
      if(zoomPanFlinging)scheduleZoomPanFrame();
      else invalidate();
      return;
    }
    if(zoomAnim!=null){
      synchronized(cacheLock){
        for(Slot slot:zoomAnim.to.slots)if(slot.raster==null)slot.raster=cachedBody(slot.url);
      }
      invalidate();return;
    }
    if(swipeBase!=null){
      bindSwipePixels(swipeBase);
      if(swipeNeighbour!=null)bindSwipePixels(swipeNeighbour);
      if(pendingFrame!=null)commitFrame();
      invalidate();
      return;
    }
    if(published!=null){
      boolean inPending=referencesUrl(pendingFrame,published.url);
      boolean inCurrent=referencesUrl(current,published.url);
      if(inCurrent&&current.swipe!=null){
        for(Slot slot:current.slots)if(slot.raster==null){bindSwipePixels(current);break;}
      }
      if(inPending)commitFrame();
      if(inCurrent){invalidate();return;}
      for(Slot p:previews)if(published.url.equals(p.url)){previewOverlay.invalidate();return;}
      return;
    }
    if(current!=null&&current.swipe!=null){
      for(Slot slot:current.slots)if(slot.raster==null){bindSwipePixels(current);break;}
    }
    if(pendingFrame!=null)commitFrame();
    invalidate();
  }
  private void startSettle(){
    int delta=destination-swipeOffsetPx;
    if(delta==0){finishSwipe();return;}
    int width=Math.max(1,getWidth());
    float fraction=Math.min(1f,Math.abs(delta)/(float)width);
    float halfWidth=width*0.5f;
    float distance=halfWidth+halfWidth*(float)Math.sin((fraction-0.5f)*0.47123894f);
    float base=Math.min(600f,380f+220f*fraction);
    float vDuration=delta*releaseVelocity>0&&Math.abs(releaseVelocity)>300f*density
      ?4000f*Math.abs(distance/releaseVelocity):base;
    int duration=Math.round(Math.max(240f,Math.min(base,vDuration)));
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
    syncFrameRateVote();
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
      target.frame.swipe=swipeBase.zoom>1.001f?null:new SwipeConfig(swipeBase.swipe,target,swipeBase);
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
      if(turned&&target.frame.zoom>1.001f)data.put("panX",target.panX).put("panY",target.panY);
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
  // UI thread only. Resolve the bounded band before publishing this frame.
  // Never queue a decode or prepare a texture from the input callback.
  private void preparePanoramaMotion(PanoramaConfig config,RectF clip){
    float pad=(config.vertical?clip.height():clip.width())*1.5f;
    float start=(config.vertical?clip.top:clip.left)-pad;
    float end=(config.vertical?clip.bottom:clip.right)+pad;
    float nextBoundMin=Float.NEGATIVE_INFINITY,nextBoundMax=Float.POSITIVE_INFINITY;
    List<Slot> readySlots=null;
    List<Raster> readyBodies=null;
    synchronized(cacheLock){
      for(Slot slot:config.strip.slots){
        float lo=config.vertical?slot.rect.top:slot.rect.left;
        float hi=config.vertical?slot.rect.bottom:slot.rect.right;
        float enter=start-hi,leave=end-lo;
        if(hi<=start||lo>=end){
          if(hi<=start)nextBoundMax=Math.min(nextBoundMax,enter);
          else nextBoundMin=Math.max(nextBoundMin,leave);
          continue;
        }
        nextBoundMin=Math.max(nextBoundMin,enter);
        nextBoundMax=Math.min(nextBoundMax,leave);
        if(config.keyedBodies&&slot.url.isEmpty()&&!slot.workKey.isEmpty()){
          for(Map.Entry<String,String> entry:pageKeys.entrySet()){
            if(!slot.workKey.equals(entry.getValue()))continue;
            Raster candidate=cachedBody(entry.getKey());
            if(displayReady(candidate)&&(candidate.request==null
                ||(candidate.request.generation==generation&&!candidate.request.cancelled&&slot.workKey.equals(candidate.request.key)))){
              slot.url=entry.getKey();
              break;
            }
          }
        }
        Raster body=slot.url.isEmpty()?null:cachedBody(slot.url);
        if(!displayReady(body)){config.coldInBand=true;continue;}
        if(readySlots==null){readySlots=new ArrayList<>();readyBodies=new ArrayList<>();}
        readySlots.add(slot);
        readyBodies.add(body);
      }
    }
    config.preparedBoundMin=nextBoundMin;
    config.preparedBoundMax=nextBoundMax;
    config.preparedBoundsReady=true;
    if(readySlots==null)return;
    boolean adjustEnabled=NativeImageAdjustments.changed(effects);
    for(int i=0;i<readySlots.size();i++){
      Slot slot=readySlots.get(i);
      Raster body=readyBodies.get(i);
      Bitmap pixels=adjustEnabled?adjust(rasterAdjustmentKey(body),body.bitmap):body.bitmap;
      if(pixels==null){config.coldInBand=true;continue;}
      slot.raster=body;
      slot.drawBitmap=pixels;
    }
  }
  private void applyFrame(JSONObject args){
    try{
      String pageKey=args.optString("pageKey");
      if(awaitingCommitSeq>0){
        boolean zoomLanding=current!=null&&current.landed&&current.zoom>1.001f;
        if((zoomLanding||args.optLong("commitAck",0)<awaitingCommitSeq)&&!pageKey.equals(awaitingCommitKey)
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
        if(swipeBase.zoom>1.001f&&old!=null&&old.pageKey.equals(pageKey)&&args.optDouble("zoom",1)>1.001
            &&args.optJSONObject("nativeZoomPan")!=null&&args.optJSONObject("nativeZoomPan").optBoolean("enabled")){
          deferredGeometry=args;
          return;
        }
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
      boolean nextTransition=next.panorama&&args.optBoolean("panoramaTransition");
      if(nextTransition!=panoramaTransitionActive){panoramaTransitionActive=nextTransition;syncFrameRateVote();}
      if(!next.panorama)readRotation(next,args,factor);
      JSONArray slots=args.getJSONArray("slots");
      JSONObject animObj=args.optJSONObject("zoomAnim");
      long animId=animObj!=null?animObj.optLong("id",0):0;
      boolean wantsZoomAnim=animId>lastZoomAnimId&&animObj.optInt("duration",0)>0&&slots.length()>0;
      Frame animFrom=null;
      if(wantsZoomAnim){
        lastZoomAnimId=animId;
        animFrom=capturePoseForZoomAnim();
      }
      JSONObject panorama=args.optJSONObject("nativePanorama");
      if(next.panorama&&panorama!=null&&panorama.optBoolean("enabled"))next.panoramaConfig=new PanoramaConfig(panorama,factor,next.clip);
      if(panoramaBase==null&&next.panoramaConfig!=null&&next.panoramaConfig.preparedMotion)
        preparePanoramaMotion(next.panoramaConfig,next.clip);
      if(panoramaCandidate&&!panoramaEnabled(next)){panoramaCandidate=false;motion.clear();syncFrameRateVote();}
      if(panorama==null||!panorama.optBoolean("keyedBodies")){
        if(panoramaBase!=null&&(panoramaDragging||panoramaFlinging)&&rebasePanorama(next,args.optLong("panoramaSyncAck",panorama==null?0:panorama.optLong("syncAck"))))return;
      }
      JSONArray visible=args.optJSONArray("visible");
      if(visible!=null&&!visible.toString().equals(frameVisibleKey)){
        frameVisibleKey=visible.toString();Set<String> wanted=new HashSet<>();
        for(int i=0;i<visible.length()&&i<48;i++)wanted.add(visible.optString(i));
        boolean changed;
        synchronized(cacheLock){changed=!wanted.equals(visibleKeys);if(changed){visibleKeys.clear();visibleKeys.addAll(wanted);refreshBodyPriorities();}}
        if(changed){foreground.reprioritize();prefetch.reprioritize();warmFocusedPages();}
      }
      if(panorama!=null&&panorama.optBoolean("keyedBodies")){
        if(panoramaBase!=null&&(panoramaDragging||panoramaFlinging)&&rebasePanorama(next,args.optLong("panoramaSyncAck",panorama==null?0:panorama.optLong("syncAck"))))return;
      }
      JSONArray expected=args.optJSONArray("expected");if(expected!=null)for(int i=0;i<expected.length()&&i<48;i++)next.expected.add(rasterRect(expected.getJSONArray(i),factor));
      List<Slot> nextPreviews=new ArrayList<>();JSONArray previewRects=args.optJSONArray("previews");
      if(previewRects!=null)for(int i=0;i<previewRects.length()&&i<12;i++){JSONObject item=previewRects.getJSONObject(i);Slot p=new Slot();p.url=item.getString("url");p.rect=rect(item.getJSONArray("rect"),factor);p.clip=rect(item.getJSONArray("clip"),factor);nextPreviews.add(p);}
      if(!previews.isEmpty()||!nextPreviews.isEmpty()){previews=nextPreviews;previewOverlay.invalidate();}
      if(panoramaBase!=null&&rebasePanorama(next,args.optLong("panoramaSyncAck",panorama==null?0:panorama.optLong("syncAck"))))return;
      readSlots(next,slots,factor);
      JSONObject zp=args.optJSONObject("nativeZoomPan");
      if(!next.panorama&&zp!=null&&zp.optBoolean("enabled")&&!next.slots.isEmpty())next.zoomPanConfig=new ZoomPanConfig(zp,factor);
      if(next.zoomPanConfig!=null&&zp.optJSONObject("turn")!=null)
        next.zoomPanConfig.turn=new SwipeConfig(pageKey,zp.getJSONObject("turn"),factor,next.clip);
      if(zoomPanCandidate&&!zoomPanEnabled(next)){zoomPanCandidate=false;motion.clear();syncFrameRateVote();}
      if(zoomPanBase!=null&&rebaseZoomPan(next,args.optLong("zoomPanSyncAck",zp==null?0:zp.optLong("syncAck"))))return;
      if(current!=null&&!panoramaEnabled(next))current.panoramaConfig=null;
      if(current!=null)current.zoomPanConfig=zoomPanEnabled(next)?next.zoomPanConfig:null;
      if(!next.panorama&&!next.restoring&&next.zoom<=1.001&&slots.length()>0&&!args.optBoolean("loading")){
        JSONObject config=args.optJSONObject("nativeSwipe");
        if(config!=null&&config.optBoolean("enabled"))next.swipe=new SwipeConfig(args.optString("pageKey"),config,factor,next.clip);
      }
      if(next.swipe==null&&current!=null)current.swipe=null;
      if(next.swipe!=null||!adjacentUrls.isEmpty())warmSwipeSides(next.swipe);
      if(next.scrubbing)awaitingScrubCompletion=true;
      // An empty DOM strip describes a pending destination, never a frame
      // that can replace the last visible panorama or disable the next drag.
      if(current!=null&&current.panorama&&panoramaEnabled(next)&&slots.length()>0&&samePanoramaStrip(next.panoramaConfig,current.panoramaConfig))
        current.panoramaConfig=next.panoramaConfig;
      if(slots.length()==0&&(panoramaEnabled(next)||args.optBoolean("nativeExpected")||args.optBoolean("loading"))){
        if(panoramaEnabled(next)){
          if(current==null)current=next;
          else if(current.panorama)current.panoramaConfig=next.panoramaConfig;
        }
        pendingFrame=null;return;
      }
      synchronized(cacheLock){
        pinned.clear();if(current!=null)for(Slot slot:current.slots)pinned.add(slot.url);
        if(next.panorama&&!nextTransition)joinPanoramaSlots(next,next.panoramaConfig!=null?next.panoramaConfig.vertical:args.optBoolean("panoramaVertical"));
        for(Slot slot:next.slots){slot.raster=cachedBody(slot.url);pinned.add(slot.url);}
        Set<String> views=new HashSet<>();if(current!=null)for(Slot slot:current.slots)views.add(viewKey(slot));for(Slot slot:next.slots)views.add(viewKey(slot));plannedDetails.keySet().retainAll(views);
      }
      failedFrameLoads.removeIf(url->!needsBody(next,url));
      if(wantsZoomAnim){
        if(startZoomAnim(animId,animObj.optInt("duration"),animObj.optBoolean("restoring"),animFrom,next))return;
      }else if(zoomAnim!=null){
        if(sameZoomAnimDestination(zoomAnim.to,next)){
          zoomAnim.to.swipe=next.swipe;
          zoomAnim.to.zoomPanConfig=next.zoomPanConfig;
          zoomAnim.to.panoramaConfig=next.panoramaConfig;
          zoomAnim.to.expected=next.expected;
          zoomAnim.to.clip=next.clip;
          for(int i=0;i<zoomAnim.to.slots.size();i++){
            Slot targetSlot=zoomAnim.to.slots.get(i),freshSlot=next.slots.get(i);
            if(targetSlot.raster==null&&freshSlot.raster!=null){targetSlot.raster=freshSlot.raster;targetSlot.drawBitmap=freshSlot.drawBitmap;}
          }
          return;
        }
        cancelZoomAnim();
      }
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
    float bestDist=Float.MAX_VALUE;
    float clipCx=current.clip!=null?current.clip.centerX():getWidth()/2f;
    float clipCy=current.clip!=null?current.clip.centerY():getHeight()/2f;
    boolean vertical=pendingFrame.panoramaConfig!=null?pendingFrame.panoramaConfig.vertical:current.panoramaConfig!=null&&current.panoramaConfig.vertical;
    for(Slot slot:current.slots){
      Slot next=latest.get(viewKey(slot));
      if(next==null||slot.raster==null)continue;
      float dist=vertical?Math.abs(slot.rect.centerY()-clipCy):Math.abs(slot.rect.centerX()-clipCx);
      if(dist<bestDist){bestDist=dist;before=slot;after=next;}
    }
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
    joinPanoramaSlots(following,pendingFrame.panoramaConfig!=null?pendingFrame.panoramaConfig.vertical:current.panoramaConfig!=null&&current.panoramaConfig.vertical);
    if(panoramaEnabled(pendingFrame)&&!coversExpected(following,pendingFrame.expected))return;
    bindPanoramaUnderlay(following);
    if(!following.slots.isEmpty()||following.panoramaUnderlay!=null){current=following;movingRetainedFrames++;}
  }
  // Called under cacheLock. The separate filmstrip overlay can still use previews.
  private Raster cachedBody(String url){
    Raster raster=cache.get(url);
    return raster!=null&&!raster.preview?raster:null;
  }
  private static boolean referencesUrl(Frame frame,String url){
    if(frame!=null)for(Slot slot:frame.slots)if(slot.url.equals(url))return true;
    return false;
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
      synchronized(cacheLock){wanted=expected==generation&&(pinned.contains(url)||adjacentUrls.contains(url));}
      if(!wanted){
        post(()->{frameLoads.remove(loadKey);if(expected==generation)refreshPixels();});
        return;
      }
      String key;boolean peek;
      synchronized(cacheLock){key=pageKeys.getOrDefault(url,"");peek=peekUrls.contains(url);}
      loadAsync(url,width,height,expected,seek,key,true,peek,fitWindow,fitAxis,(raster,error)->post(()->{
        frameLoads.remove(loadKey);
        if(!active||expected!=generation||!(needsBody(pendingFrame,url)||needsBody(current,url)||needsBody(swipeNeighbour,url)||needsBody(zoomPanBase,url)||zoomAnim!=null&&needsBody(zoomAnim.to,url)||panoramaBase!=null&&needsBody(panoramaBase.panoramaConfig.strip,url)))return;
        if(error!=null&&seek==seekGeneration&&!ReaderCancelledException.causedBy(error)){
          // Do not retry a corrupt page on every draw. Leaving and revisiting it allows a retry.
          if(failedFrameLoads.add(url)){
            android.util.Log.w("OmiComic","Clear page reload failed",error);
            android.widget.Toast.makeText(getContext(),"此页清晰图加载失败，请翻页后重试。",android.widget.Toast.LENGTH_LONG).show();
          }
        }
        refreshPixels(raster);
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
      boolean firstFrame=current==null;
      current=pendingFrame;
      awaitingScrubCompletion=current.scrubbing;
      pendingFrame=null;
      bodyDecodes.setConcurrency(bodyDecodeLimit);
      if(firstFrame)bodyDecodes.clearForegroundGrace();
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
    boolean deep=frame.zoom>DEEP_ZOOM_THRESHOLD;
    long alloc=(deep?wholePageBudget():regionTileBudget())/Math.max(1,frame.slots.size());
    for(Slot slot:frame.slots){TilePlan plan=tilePlan(slot,detailClip,alloc,true,deep);if(plan!=null){plans.add(plan);wanted.addAll(plan.keys);TilePlan ahead=plannedDetails.get(viewKey(slot));if(ahead!=null)wanted.addAll(ahead.keys);}}
    synchronized(cacheLock){pendingDetailKeys.clear();pendingDetailKeys.addAll(wanted);visibleTiles.addAll(wanted);}
    for(TilePlan plan:plans)tilesReady(plan,true);
  }
  private void drawSwipeGroup(Canvas canvas,Frame group,int dx){
    boolean cropped=group.zoom>1.001f&&group.clip!=null;
    if(cropped){
      canvas.save();
      canvas.clipRect(group.clip.left+dx,group.clip.top,group.clip.right+dx,group.clip.bottom);
    }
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
    if(cropped)canvas.restore();
  }
  private void finishZoomAnim(){
    if(zoomAnim==null)return;
    removeCallbacks(finishZoomAnimAfterDraw);
    Frame target=zoomAnim.to;
    zoomAnim=null;
    syncFrameRateVote();
    pendingFrame=target;
    commitFrame();
    if(current!=target){
      Frame landed=new Frame();
      landed.clip=target.clip;landed.panorama=target.panorama;landed.panoramaConfig=target.panoramaConfig;
      landed.zoom=target.zoom;landed.rotation=target.rotation;landed.pivotX=target.pivotX;landed.pivotY=target.pivotY;
      landed.swipe=target.swipe;landed.zoomPanConfig=target.zoomPanConfig;
      for(Slot slot:target.slots)if(displayReady(slot.raster))landed.slots.add(slot);
      bindPanoramaUnderlay(landed);
      if(!landed.slots.isEmpty()||landed.panoramaUnderlay!=null){
        current=landed;
        invalidate();
      }
    }
  }
  private void cancelZoomAnim(){
    removeCallbacks(finishZoomAnimAfterDraw);
    zoomAnim=null;
    syncFrameRateVote();
  }
  private static boolean sameRects(RectF a,RectF b){
    return nearRects(a,b,2f);
  }
  private static boolean nearRects(RectF a,RectF b,float tolerance){
    if(a==null||b==null)return a==b;
    return Math.abs(a.left-b.left)<=tolerance&&Math.abs(a.top-b.top)<=tolerance
      &&Math.abs(a.right-b.right)<=tolerance&&Math.abs(a.bottom-b.bottom)<=tolerance;
  }
  private static boolean sameZoomAnimDestination(Frame a,Frame b){
    if(a==null||b==null||a.panorama!=b.panorama||Math.abs(a.zoom-b.zoom)>0.001f
        ||Math.abs(a.rotation-b.rotation)>0.001f||a.slots.size()!=b.slots.size())return false;
    for(int i=0;i<a.slots.size();i++){
      Slot sa=a.slots.get(i),sb=b.slots.get(i);
      if(!viewKey(sa).equals(viewKey(sb))||!sameRects(sa.rect,sb.rect)||!sameRects(sa.clip,sb.clip))return false;
    }
    return true;
  }
  private Frame capturePoseForZoomAnim(){
    if(zoomAnim!=null){
      long elapsed=Math.max(0L,SystemClock.elapsedRealtimeNanos()-zoomAnim.startNanos);
      float raw=zoomAnim.durationNanos<=0?1f:Math.min(1f,elapsed/(float)zoomAnim.durationNanos);
      float u=zoomEasing.getInterpolation(raw);
      Frame f=new Frame();
      f.clip=zoomAnim.to.clip;f.panorama=zoomAnim.to.panorama;f.zoom=zoomAnim.to.zoom;
      f.rotation=zoomAnim.to.rotation;
      f.pivotX=zoomAnim.fromPivotX+(zoomAnim.toPivotX-zoomAnim.fromPivotX)*u;
      f.pivotY=zoomAnim.fromPivotY+(zoomAnim.toPivotY-zoomAnim.fromPivotY)*u;
      for(int i=0;i<zoomAnim.drawSlots.size();i++){
        Slot src=zoomAnim.drawSlots.get(i),copy=new Slot();
        copy.url=src.url;copy.half=src.half;copy.alpha=src.alpha;copy.target=src.target;
        copy.raster=src.raster;copy.drawBitmap=src.drawBitmap;
        int b=i*4;
        copy.rect=new RectF(
          zoomAnim.fromRects[b]+(zoomAnim.toRects[b]-zoomAnim.fromRects[b])*u,
          zoomAnim.fromRects[b+1]+(zoomAnim.toRects[b+1]-zoomAnim.fromRects[b+1])*u,
          zoomAnim.fromRects[b+2]+(zoomAnim.toRects[b+2]-zoomAnim.fromRects[b+2])*u,
          zoomAnim.fromRects[b+3]+(zoomAnim.toRects[b+3]-zoomAnim.fromRects[b+3])*u);
        if(!Float.isNaN(zoomAnim.fromClips[b])&&!Float.isNaN(zoomAnim.toClips[b])){
          copy.clip=new RectF(
            zoomAnim.fromClips[b]+(zoomAnim.toClips[b]-zoomAnim.fromClips[b])*u,
            zoomAnim.fromClips[b+1]+(zoomAnim.toClips[b+1]-zoomAnim.fromClips[b+1])*u,
            zoomAnim.fromClips[b+2]+(zoomAnim.toClips[b+2]-zoomAnim.fromClips[b+2])*u,
            zoomAnim.fromClips[b+3]+(zoomAnim.toClips[b+3]-zoomAnim.fromClips[b+3])*u);
        }
        f.slots.add(copy);
      }
      cancelZoomAnim();
      return f;
    }
    if(zoomPanBase!=null){
      Frame f=new Frame();
      f.clip=zoomPanBase.clip;f.panorama=zoomPanBase.panorama;f.zoom=zoomPanBase.zoom;
      f.rotation=zoomPanBase.rotation;f.pivotX=zoomPanBase.pivotX+zoomPanOffsetX;f.pivotY=zoomPanBase.pivotY+zoomPanOffsetY;
      for(Slot s:zoomPanBase.slots){
        Slot copy=new Slot();
        copy.url=s.url;copy.half=s.half;copy.alpha=s.alpha;copy.target=s.target;
        copy.raster=s.raster;copy.drawBitmap=s.drawBitmap;
        copy.rect=new RectF(s.rect);copy.rect.offset(zoomPanOffsetX,zoomPanOffsetY);
        if(s.clip!=null){copy.clip=new RectF(s.clip);copy.clip.offset(zoomPanOffsetX,zoomPanOffsetY);}
        f.slots.add(copy);
      }
      resetZoomPan();
      return f;
    }
    if(panoramaBase!=null){
      PanoramaConfig config=panoramaBase.panoramaConfig;
      int dx=config.vertical?panoramaCrossOffsetPx:panoramaOffsetPx;
      int dy=config.vertical?panoramaOffsetPx:panoramaCrossOffsetPx;
      Frame f=new Frame();
      f.clip=panoramaBase.clip;f.panorama=true;f.zoom=panoramaBase.zoom;
      for(Slot s:config.strip.slots){
        swipeDrawRect.set(s.rect);swipeDrawRect.offset(dx,dy);
        if(s.alpha<=0||!RectF.intersects(swipeDrawRect,panoramaBase.clip))continue;
        Slot copy=new Slot();
        copy.url=s.url;copy.half=s.half;copy.alpha=s.alpha;copy.target=s.target;
        synchronized(cacheLock){copy.raster=s.raster!=null?s.raster:cachedBody(s.url);}
        copy.drawBitmap=s.drawBitmap;
        copy.rect=new RectF(s.rect);copy.rect.offset(dx,dy);
        if(s.clip!=null){copy.clip=new RectF(s.clip);copy.clip.offset(dx,dy);}
        f.slots.add(copy);
      }
      resetPanorama();
      return f;
    }
    return current;
  }
  private boolean startZoomAnim(long id,int durationMs,boolean restoring,Frame from,Frame to){
    if(from==null||from.slots.isEmpty()||to==null||to.slots.isEmpty()||durationMs<=0)return false;
    if(Math.abs(from.rotation-to.rotation)>0.001f)return false;
    Map<String,Slot> fromByKey=new HashMap<>();
    for(Slot s:from.slots)fromByKey.put(viewKey(s),s);
    Slot anchorFrom=null,anchorTo=null;
    float bestDist=Float.MAX_VALUE;
    float clipCx=to.clip!=null?to.clip.centerX():getWidth()/2f;
    float clipCy=to.clip!=null?to.clip.centerY():getHeight()/2f;
    for(Slot ts:to.slots){
      Slot fs=fromByKey.get(viewKey(ts));
      if(fs==null||(fs.clip!=null)!=(ts.clip!=null))continue;
      float d=(float)Math.hypot(ts.rect.centerX()-clipCx,ts.rect.centerY()-clipCy);
      if(d<bestDist){bestDist=d;anchorFrom=fs;anchorTo=ts;}
    }
    if(anchorFrom==null||anchorTo==null||anchorTo.rect.width()<1f||anchorTo.rect.height()<1f
        ||anchorFrom.rect.width()<1f||anchorFrom.rect.height()<1f)return false;
    float sx=anchorFrom.rect.width()/anchorTo.rect.width();
    float sy=anchorFrom.rect.height()/anchorTo.rect.height();
    if(!Float.isFinite(sx)||!Float.isFinite(sy)||sx<=0f||sy<=0f)return false;
    synchronized(cacheLock){
      for(Slot ts:to.slots){
        if(ts.raster==null)ts.raster=cachedBody(ts.url);
        if(ts.raster==null){Slot fs=fromByKey.get(viewKey(ts));if(fs!=null)ts.raster=fs.raster;}
      }
    }
    if(anchorTo.raster==null&&anchorTo.drawBitmap==null)return false;
    Set<String> seen=new HashSet<>();
    for(Slot ts:to.slots)seen.add(viewKey(ts));
    List<Slot> outgoing=new ArrayList<>();
    if(!restoring){
      for(Slot fs:from.slots){
        if(!seen.contains(viewKey(fs))&&(fs.raster!=null||fs.drawBitmap!=null)&&fs.clip==null)outgoing.add(fs);
      }
    }
    int n=to.slots.size()+outgoing.size();
    ZoomAnim anim=new ZoomAnim(id,SystemClock.elapsedRealtimeNanos(),Math.max(80L,Math.min(450L,durationMs))*1_000_000L,restoring,to,n);
    anim.fromPivotX=from.pivotX;anim.fromPivotY=from.pivotY;
    anim.toPivotX=to.pivotX;anim.toPivotY=to.pivotY;
    float maxDelta=0f;
    for(int i=0;i<to.slots.size();i++){
      Slot ts=to.slots.get(i),fs=fromByKey.get(viewKey(ts));
      anim.drawSlots.add(ts);
      int b=i*4;
      anim.toRects[b]=ts.rect.left;anim.toRects[b+1]=ts.rect.top;anim.toRects[b+2]=ts.rect.right;anim.toRects[b+3]=ts.rect.bottom;
      if(fs!=null){
        anim.fromRects[b]=fs.rect.left;anim.fromRects[b+1]=fs.rect.top;anim.fromRects[b+2]=fs.rect.right;anim.fromRects[b+3]=fs.rect.bottom;
      }else{
        anim.fromRects[b]=anchorFrom.rect.left+(ts.rect.left-anchorTo.rect.left)*sx;
        anim.fromRects[b+1]=anchorFrom.rect.top+(ts.rect.top-anchorTo.rect.top)*sy;
        anim.fromRects[b+2]=anchorFrom.rect.left+(ts.rect.right-anchorTo.rect.left)*sx;
        anim.fromRects[b+3]=anchorFrom.rect.top+(ts.rect.bottom-anchorTo.rect.top)*sy;
      }
      if(ts.clip!=null){
        anim.toClips[b]=ts.clip.left;anim.toClips[b+1]=ts.clip.top;anim.toClips[b+2]=ts.clip.right;anim.toClips[b+3]=ts.clip.bottom;
        if(fs!=null&&fs.clip!=null){
          anim.fromClips[b]=fs.clip.left;anim.fromClips[b+1]=fs.clip.top;anim.fromClips[b+2]=fs.clip.right;anim.fromClips[b+3]=fs.clip.bottom;
        }else{
          anim.fromClips[b]=anchorFrom.rect.left+(ts.clip.left-anchorTo.rect.left)*sx;
          anim.fromClips[b+1]=anchorFrom.rect.top+(ts.clip.top-anchorTo.rect.top)*sy;
          anim.fromClips[b+2]=anchorFrom.rect.left+(ts.clip.right-anchorTo.rect.left)*sx;
          anim.fromClips[b+3]=anchorFrom.rect.top+(ts.clip.bottom-anchorTo.rect.top)*sy;
        }
      }else{
        anim.fromClips[b]=anim.toClips[b]=Float.NaN;
      }
      for(int c=0;c<4;c++)maxDelta=Math.max(maxDelta,Math.abs(anim.toRects[b+c]-anim.fromRects[b+c]));
    }
    for(int j=0;j<outgoing.size();j++){
      Slot fs=outgoing.get(j);
      anim.drawSlots.add(fs);
      int b=(to.slots.size()+j)*4;
      anim.fromRects[b]=fs.rect.left;anim.fromRects[b+1]=fs.rect.top;anim.fromRects[b+2]=fs.rect.right;anim.fromRects[b+3]=fs.rect.bottom;
      anim.toRects[b]=anchorTo.rect.left+(fs.rect.left-anchorFrom.rect.left)/sx;
      anim.toRects[b+1]=anchorTo.rect.top+(fs.rect.top-anchorFrom.rect.top)/sy;
      anim.toRects[b+2]=anchorTo.rect.left+(fs.rect.right-anchorFrom.rect.left)/sx;
      anim.toRects[b+3]=anchorTo.rect.top+(fs.rect.bottom-anchorFrom.rect.top)/sy;
      anim.fromClips[b]=anim.toClips[b]=Float.NaN;
    }
    if(maxDelta<0.5f)return false;
    cancelZoomAnim();
    zoomAnim=anim;
    syncFrameRateVote();
    pendingFrame=null;
    for(Slot ts:to.slots)if(ts.raster==null)reloadBody(ts,to);
    postInvalidateOnAnimation();
    return true;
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
    if(zoomAnim!=null){
      long elapsed=Math.max(0L,SystemClock.elapsedRealtimeNanos()-zoomAnim.startNanos);
      float raw=zoomAnim.durationNanos<=0?1f:Math.min(1f,elapsed/(float)zoomAnim.durationNanos);
      float u=zoomEasing.getInterpolation(raw);
      Frame to=zoomAnim.to;
      canvas.save();
      if(to.clip!=null)canvas.clipRect(to.clip);
      if(Math.abs(to.rotation)>0.001f){
        float px=zoomAnim.fromPivotX+(zoomAnim.toPivotX-zoomAnim.fromPivotX)*u;
        float py=zoomAnim.fromPivotY+(zoomAnim.toPivotY-zoomAnim.fromPivotY)*u;
        canvas.rotate(to.rotation,px,py);
      }
      for(int i=0;i<zoomAnim.drawSlots.size();i++){
        Slot slot=zoomAnim.drawSlots.get(i);
        Raster raster=slot.raster;
        Bitmap base=raster!=null?adjust(rasterAdjustmentKey(raster),raster.bitmap):slot.drawBitmap;
        if(base==null)continue;
        if(raster!=null&&base==raster.bitmap)raster.textureWarmRequested=true;
        int b=i*4;
        animDrawRect.set(
          zoomAnim.fromRects[b]+(zoomAnim.toRects[b]-zoomAnim.fromRects[b])*u,
          zoomAnim.fromRects[b+1]+(zoomAnim.toRects[b+1]-zoomAnim.fromRects[b+1])*u,
          zoomAnim.fromRects[b+2]+(zoomAnim.toRects[b+2]-zoomAnim.fromRects[b+2])*u,
          zoomAnim.fromRects[b+3]+(zoomAnim.toRects[b+3]-zoomAnim.fromRects[b+3])*u);
        boolean hasClip=!Float.isNaN(zoomAnim.fromClips[b])&&!Float.isNaN(zoomAnim.toClips[b]);
        if(hasClip){
          animClipRect.set(
            zoomAnim.fromClips[b]+(zoomAnim.toClips[b]-zoomAnim.fromClips[b])*u,
            zoomAnim.fromClips[b+1]+(zoomAnim.toClips[b+1]-zoomAnim.fromClips[b+1])*u,
            zoomAnim.fromClips[b+2]+(zoomAnim.toClips[b+2]-zoomAnim.fromClips[b+2])*u,
            zoomAnim.fromClips[b+3]+(zoomAnim.toClips[b+3]-zoomAnim.fromClips[b+3])*u);
          canvas.save();
          canvas.clipRect(animClipRect);
        }
        pagePaint.setAlpha(Math.round(slot.alpha*255));
        canvas.drawBitmap(base,null,animDrawRect,pagePaint);
        if(zoomAnim.restoring&&i<to.slots.size()&&raster!=null){
          TilePresentation shown=tilePresentations.get(viewKey(slot));
          if(shown!=null&&shown.current!=null){
            float detailAlpha=detailBlendAlpha(animDrawRect,raster);
            if(detailAlpha>0.004f){
              Slot temp=new Slot();
              temp.url=slot.url;temp.half=slot.half;temp.alpha=slot.alpha;temp.raster=raster;
              temp.rect=animDrawRect;temp.clip=hasClip?animClipRect:null;
              pagePaint.setAlpha(Math.round(slot.alpha*detailAlpha*255));
              drawTiles(canvas,atSlot(shown.current,temp),false);
            }
          }
        }
        if(hasClip)canvas.restore();
      }
      canvas.restore();
      drawnFrames++;
      if(raw>=1f)post(finishZoomAnimAfterDraw);
      else postInvalidateOnAnimation();
      return;
    }
    Frame frame;
    if(zoomPanBase!=null){
      ZoomPanConfig config=zoomPanBase.zoomPanConfig;
      long pulse=isAttachedToWindow()?zoomPanVsyncNanos:SystemClock.elapsedRealtimeNanos();
      if(zoomPanFlinging&&pulse<=zoomPanPrevVsyncNanos)scheduleZoomPanFrame();
      if(zoomPanFlinging&&pulse>zoomPanPrevVsyncNanos){
        zoomPanVsyncNanos=0;
        double interval=(pulse-zoomPanPrevVsyncNanos)/1_000_000.0;
        zoomPanPrevVsyncNanos=pulse;
        double dtMs=Math.min(120.0,interval);
        if(dtMs>0){
          double decay=Math.exp(-dtMs/zoomPanTau);
          zoomPanPosX=Math.max(config.minDx,Math.min(config.maxDx,zoomPanPosX+zoomPanVx*zoomPanTau*(1-decay)));
          zoomPanPosY=Math.max(config.minDy,Math.min(config.maxDy,zoomPanPosY+zoomPanVy*zoomPanTau*(1-decay)));
          zoomPanVx*=decay;zoomPanVy*=decay;
        }
        zoomPanOffsetX=Math.max(config.minDx,Math.min(config.maxDx,(int)Math.round(zoomPanPosX)));
        zoomPanOffsetY=Math.max(config.minDy,Math.min(config.maxDy,(int)Math.round(zoomPanPosY)));
        if(zoomPanPosX<=config.minDx||zoomPanPosX>=config.maxDx)zoomPanVx=0;
        if(zoomPanPosY<=config.minDy||zoomPanPosY>=config.maxDy)zoomPanVy=0;
        if(Math.hypot(zoomPanVx,zoomPanVy)/config.factor<0.015){
          post(finishZoomPanAfterDraw);
        }else{
          if(!zoomPanTickPosted&&Math.hypot(zoomPanVx,zoomPanVy)/config.factor<1.8){zoomPanTickPosted=true;post(zoomPanTick);}
          scheduleZoomPanFrame();
        }
      }
      if(zoomPanDragging||zoomPanFlinging){
        drawZoomPanFast(canvas,config);
        return;
      }
      frame=new Frame();
      frame.clip=zoomPanBase.clip;frame.zoom=zoomPanBase.zoom;
      frame.rotation=zoomPanBase.rotation;
      frame.pivotX=zoomPanBase.pivotX+zoomPanOffsetX;frame.pivotY=zoomPanBase.pivotY+zoomPanOffsetY;
      for(Slot s:zoomPanBase.slots){
        Slot copy=new Slot();
        copy.url=s.url;copy.half=s.half;copy.alpha=s.alpha;copy.target=s.target;
        copy.raster=s.raster;copy.drawBitmap=s.drawBitmap;
        copy.rect=new RectF(s.rect);copy.rect.offset(zoomPanOffsetX,zoomPanOffsetY);
        if(s.clip!=null){copy.clip=new RectF(s.clip);copy.clip.offset(zoomPanOffsetX,zoomPanOffsetY);}
        frame.slots.add(copy);
      }
    }else{
      frame=current;
    }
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
    boolean deep=frame.zoom>DEEP_ZOOM_THRESHOLD;
    long alloc=(deep?wholePageBudget():regionTileBudget())/Math.max(1,frame.slots.size());
    for(Slot slot:frame.slots){
      pageUrls.add(viewKey(slot));
      TilePresentation shown=tilePresentations.get(viewKey(slot));
      if(shown==null){shown=new TilePresentation();tilePresentations.put(viewKey(slot),shown);}
      TilePlan plan=holdQuality?atSlotOrNull(shown.current,slot):tilePlan(slot,detailClip,alloc,false,deep);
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
        if(target==null)plannedDetails.remove(viewKey(slot));
      }
      if(shown.current!=null){
        float detailAlpha=detailBlendAlpha(slot.rect,raster);
        if(detailAlpha>0.004f){
          pagePaint.setAlpha(Math.round(slot.alpha*detailAlpha*255));
          TilePlan drawnPlan=atSlot(shown.current,slot);
          drawTiles(canvas,drawnPlan,false);
          if(drawnPlan.boundBitmaps!=null){shown.current.boundBitmaps=drawnPlan.boundBitmaps;shown.current.boundEffectsKey=drawnPlan.boundEffectsKey;}
        }
        completeTilePlans.put(viewKey(slot),shown.current);
      }else completeTilePlans.remove(viewKey(slot));
      if(!holdQuality&&raster.sample>1&&!fitsBody(slot,raster)){
        TilePlan detail=shown.current;RectF visible=new RectF(slot.rect);visible.intersect(detailClip);if(slot.clip!=null)visible.intersect(slot.clip);
        if(detail==null)lastDrawSharp=false;
        else if(detail.wholePage){float scale=Math.max(slot.rect.width()/raster.width,slot.rect.height()/raster.height);if(detail.density+.0001f<Math.min(1,scale)||!tilesReady(detail,false))lastDrawSharp=false;}
        else{Rect area=detail.regions.get(0);RectF coverage=new RectF(slot.rect.left+area.left*slot.rect.width()/raster.width,slot.rect.top+area.top*slot.rect.height()/raster.height,slot.rect.left+area.right*slot.rect.width()/raster.width,slot.rect.top+area.bottom*slot.rect.height()/raster.height);coverage.inset(-1,-1);float scale=Math.max(slot.rect.width()/raster.width,slot.rect.height()/raster.height);if(!coverage.contains(visible)||detail.density+.0001f<Math.min(1,scale)||!tilesReady(detail,false))lastDrawSharp=false;}
      }
      if(slot.clip!=null)canvas.restore();
    }
    canvas.restore();
    frame.painted=true;
    bodyDecodes.clearForegroundGrace();
    if(!holdQuality)restoreTilePlans.clear();
    reheatAdjacentPage();
  }
  private void drawZoomPanFast(Canvas canvas,ZoomPanConfig config){
    float fdx=(float)Math.max(config.minDx,Math.min(config.maxDx,zoomPanPosX));
    float fdy=(float)Math.max(config.minDy,Math.min(config.maxDy,zoomPanPosY));
    canvas.save();
    if(zoomPanBase.clip!=null)canvas.clipRect(zoomPanBase.clip);
    boolean rotated=Math.abs(zoomPanBase.rotation)>0.001f;
    if(rotated)canvas.rotate(zoomPanBase.rotation,zoomPanBase.pivotX+fdx,zoomPanBase.pivotY+fdy);
    for(int i=0;i<zoomPanBase.slots.size();i++){
      Slot slot=zoomPanBase.slots.get(i);
      Bitmap base=slot.drawBitmap;
      if(base==null&&slot.raster!=null)base=adjustReadOnly(slot.raster);
      if(base==null)continue;
      if(slot.raster!=null&&base==slot.raster.bitmap)slot.raster.textureWarmRequested=true;
      swipeDrawRect.set(slot.rect);
      swipeDrawRect.offset(fdx,fdy);
      boolean hasClip=slot.clip!=null;
      if(hasClip){
        swipeClipRect.set(slot.clip);
        swipeClipRect.offset(fdx,fdy);
        if(zoomPanBase.clip!=null&&!rotated&&(!RectF.intersects(swipeClipRect,zoomPanBase.clip)||!RectF.intersects(swipeClipRect,swipeDrawRect)))continue;
        canvas.save();
        canvas.clipRect(swipeClipRect);
      }else if(zoomPanBase.clip!=null&&!rotated&&!RectF.intersects(swipeDrawRect,zoomPanBase.clip)){
        continue;
      }
      pagePaint.setAlpha(Math.round(slot.alpha*255));
      canvas.drawBitmap(base,null,swipeDrawRect,pagePaint);
      TilePresentation shown=tilePresentations.get(viewKey(slot));
      if(shown!=null&&shown.current!=null){
        float detailAlpha=detailBlendAlpha(swipeDrawRect,slot.raster);
        if(detailAlpha>0.004f){
          pagePaint.setAlpha(Math.round(slot.alpha*detailAlpha*255));
          drawBoundTiles(canvas,shown.current,slot,swipeDrawRect);
        }
      }
      if(hasClip)canvas.restore();
    }
    canvas.restore();
    drawnFrames++;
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
    TilePlan plan=new TilePlan();plan.slot=slot;plan.sample=old.sample;plan.density=old.density;plan.wholePage=old.wholePage;plan.regions=old.regions;plan.keys=old.keys;plan.bytes=old.bytes;plan.boundBitmaps=old.boundBitmaps;plan.boundEffectsKey=old.boundEffectsKey;return plan;
  }
  private TilePlan atSlotOrNull(TilePlan old,Slot slot){return old==null?null:atSlot(old,slot);}
  private boolean coversDetail(TilePlan plan,Slot slot,RectF clip){
    if(plan==null||plan.regions.isEmpty())return false;
    if(plan.wholePage)return true;
    if(plan.regions.size()!=1)return false;
    RectF visible=new RectF(slot.rect);if(!visible.intersect(clip)||slot.clip!=null&&!visible.intersect(slot.clip))return true;
    Rect area=plan.regions.get(0);Raster raster=slot.raster;
    RectF covered=new RectF(slot.rect.left+(float)area.left/raster.width*slot.rect.width(),slot.rect.top+(float)area.top/raster.height*slot.rect.height(),slot.rect.left+(float)area.right/raster.width*slot.rect.width(),slot.rect.top+(float)area.bottom/raster.height*slot.rect.height());
    covered.inset(-.25f,-.25f);return covered.contains(visible);
  }
  private boolean tilesReady(TilePlan plan,boolean requestMissing){return plan==null||drawTiles(null,plan,requestMissing);}
  private TilePlan coveringPlan(TilePlan old,Slot slot,Rect required,int sample,long allocation){
    if(old==null||old.sample>sample||old.density+.00001f<detailDensity(slot,sample))return null;
    if(old.wholePage){detailPlanReuses++;return atSlot(old,slot);}
    if(old.bytes>Math.min(allocation,REGION_TILE_CAP)/2||old.regions.size()!=1||!old.regions.get(0).contains(required))return null;
    detailPlanReuses++;return atSlot(old,slot);
  }
  private TilePlan wholePagePlan(Slot slot,long fullAlloc){
    Raster raster=slot.raster;
    if(raster==null||raster.ultraLarge||raster.sample<=1||library.isDocumentPage(raster.url))return null;
    if(raster.width<=0||raster.height<=0||raster.width>MAX_SINGLE_TILE_DIM||raster.height>MAX_SINGLE_TILE_DIM*2)return null;
    long fullBytes=(long)raster.width*raster.height*4L;
    if(fullBytes>fullAlloc||fullBytes>MAX_WHOLE_PAGE_BYTES)return null;
    if(NativeImageAdjustments.changed(effects)&&fullBytes>32L*1024*1024)return null;
    TilePlan plan=new TilePlan();
    plan.slot=slot;plan.sample=1;plan.density=1f;plan.wholePage=true;plan.bytes=fullBytes;
    if(fullBytes<=MAX_SINGLE_TILE_BYTES&&raster.height<=MAX_SINGLE_TILE_DIM){
      plan.regions.add(new Rect(0,0,raster.width,raster.height));
      plan.keys.add(raster.url+":whole:1:0:0:"+raster.width+":"+raster.height);
    }else{
      int maxRowsByBytes=Math.max(1,(int)(64L*1024*1024/Math.max(1L,(long)raster.width*4L)));
      int maxRows=Math.min(MAX_SINGLE_TILE_DIM,maxRowsByBytes);
      int stripes=Math.max(2,(raster.height+maxRows-1)/maxRows);
      int step=(raster.height+stripes-1)/stripes;
      for(int y=0;y<raster.height;y+=step){
        int end=Math.min(raster.height,y+step);
        plan.regions.add(new Rect(0,y,raster.width,end));
        plan.keys.add(raster.url+":whole:1:0:"+y+":"+raster.width+":"+end);
      }
    }
    return plan;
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
  private static float detailBlendAlpha(RectF rect,Raster raster){
    if(rect==null||raster==null||raster.bitmap==null)return 1f;
    float bw=raster.bitmap.getWidth(),bh=raster.bitmap.getHeight();
    if(bw<=0f||bh<=0f)return 1f;
    float fitW=bw*1.005f+2f,fitH=bh*1.005f+2f;
    if(rect.width()<=fitW&&rect.height()<=fitH)return 0f;
    float ratio=Math.max(rect.width()/fitW,rect.height()/fitH);
    final float span=0.35f;
    if(ratio>=1f+span)return 1f;
    float t=(ratio-1f)/span;
    return t*t*(3f-2f*t);
  }
  private TilePlan tilePlan(Slot slot,RectF clip,long allocation){
    return tilePlan(slot,clip,allocation,false,false);
  }
  private TilePlan tilePlan(Slot slot,RectF clip,long allocation,boolean prepareAhead){
    return tilePlan(slot,clip,allocation,prepareAhead,false);
  }
  private TilePlan tilePlan(Slot slot,RectF clip,long allocation,boolean prepareAhead,boolean deepZoom){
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
    long regionAlloc=Math.min(allocation,REGION_TILE_CAP);
    TilePresentation shown=tilePresentations.get(viewKey(slot));
    TilePlan reuse=coveringPlan(shown==null?null:shown.current,slot,required,sample,allocation);
    TilePlan planned=coveringPlan(plannedDetails.get(viewKey(slot)),slot,required,sample,allocation);
    // Let useful in-flight work finish. A moving viewport must not continually
    // discard its almost-ready pixels and restart decoding at a new rectangle.
    // The next draw plans the latest viewport after this job completes.
    TilePlan inFlight=plannedDetails.get(viewKey(slot));
    if(planned==null&&inFlight!=null&&inFlight.sample<=sample&&inFlight.density+.00001f>=detailDensity(slot,sample)
        &&(inFlight.wholePage||(inFlight.bytes<=regionAlloc/2&&inFlight.regions.size()==1&&Rect.intersects(inFlight.regions.get(0),required)))){
      synchronized(cacheLock){if(!Collections.disjoint(tilesPending.keySet(),inFlight.keys))return reuse!=null?reuse:atSlot(inFlight,slot);}
    }
    if(reuse!=null&&reuse.wholePage)return reuse;
    if(deepZoom){
      TilePlan whole=wholePagePlan(slot,allocation);
      if(whole!=null){
        if(sameTiles(reuse,whole))return reuse;
        if(planned!=null&&sameTiles(planned,whole))return planned;
        plannedDetails.put(viewKey(slot),whole);detailPlansCreated++;return whole;
      }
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
      int aheadMin=(deepZoom?24:32)*sample;
      float aheadFrac=deepZoom?.12f:.2f;
      if(Math.abs(dx)>Math.max(aheadMin,(area.width()-required.width())*aheadFrac))aheadX=dx>0?1:-1;
      if(Math.abs(dy)>Math.max(aheadMin,(area.height()-required.height())*aheadFrac))aheadY=dy>0?1:-1;
      if(aheadX==0&&aheadY==0)return reuse;
    }
    while(sample<raster.sample){
    // A modest source-space apron absorbs many pinch/pan frames. Prefer the
    // required sharp level with a smaller apron over reducing its resolution.
    float[] margins=deepZoom?new float[]{.50f,.35f,.25f,.125f,.0625f,0}:new float[]{.25f,.125f,.0625f,0};
    for(float margin:margins){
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
      if(plan.bytes<=regionAlloc/2&&plan.bytes+retained<=regionAlloc&&(!library.isDocumentPage(raster.url)||plan.bytes<=24_000_000L)){
        if(reuse!=null){Rect old=reuse.regions.get(0);boolean extendsAhead=aheadX<0&&left<old.left||aheadX>0&&right>old.right||aheadY<0&&top<old.top||aheadY>0&&bottom>old.bottom;if(!extendsAhead||sample!=reuse.sample)return reuse;}
        plannedDetails.put(viewKey(slot),plan);detailPlansCreated++;return reuse==null?plan:reuse;
      }
    }
    sample*=2;
    }
    return null;
  }
  private void drawBoundTiles(Canvas canvas,TilePlan plan,Slot slot,RectF slotRect){
    if(plan==null||plan.boundBitmaps==null||slot.raster==null||!plan.boundEffectsKey.equals(effectsKey))return;
    int count=Math.min(plan.regions.size(),plan.boundBitmaps.size());
    float rw=slot.raster.width,rh=slot.raster.height,w=slotRect.width(),h=slotRect.height();
    for(int i=0;i<count;i++){
      Bitmap bmp=plan.boundBitmaps.get(i);
      if(bmp==null||bmp.isRecycled())continue;
      Rect region=plan.regions.get(i);
      tileDstRect.set(slotRect.left+region.left/rw*w,slotRect.top+region.top/rh*h,slotRect.left+region.right/rw*w,slotRect.top+region.bottom/rh*h);
      canvas.drawBitmap(bmp,null,tileDstRect,pagePaint);
    }
  }
  private boolean drawTiles(Canvas canvas,TilePlan plan,boolean requestMissing){
    if(plan==null)return false;Slot slot=plan.slot;Raster raster=slot.raster;
    List<Rect> missing=new ArrayList<>();List<String> keys=new ArrayList<>();List<Tile> ready=new ArrayList<>();boolean complete=true;
    synchronized(cacheLock){for(int i=0;i<plan.keys.size();i++){String key=plan.keys.get(i);Tile tile=tiles.get(key);ready.add(tile);if(tile==null){complete=false;if(requestMissing&&!tilesPending.containsKey(key)&&!failedTiles.contains(key)){tilesPending.put(key,generation);missing.add(plan.regions.get(i));keys.add(key);}}}}
    List<Bitmap> processed=null,rawList=null;
    String settings=null;boolean matching=true;
    if(complete){
      boolean changed=NativeImageAdjustments.changed(effects);
      if(changed)processed=new ArrayList<>(ready.size());
      else rawList=new ArrayList<>(ready.size());
      for(int i=0;i<ready.size();i++){
        Bitmap raw=ready.get(i).bitmap;
        if(!changed){rawList.add(raw);continue;}
        String key=plan.keys.get(i);
        Bitmap bitmap=adjust(key,raw);processed.add(bitmap);
        AdjustedRaster result=bitmap==raw?null:adjusted.get(key);
        if(result==null&&!failedAdjustments.contains(key+"\n"+effectsKey))complete=false;
        String revision=result==null?"":result.effectsKey;
        if(i==0)settings=revision;else matching&=Objects.equals(settings,revision);
      }
      if(complete){
        if(changed&&matching)plan.boundBitmaps=processed;
        else if(rawList!=null)plan.boundBitmaps=rawList;
        else{
          rawList=new ArrayList<>(ready.size());
          for(int i=0;i<ready.size();i++)rawList.add(ready.get(i).bitmap);
          plan.boundBitmaps=rawList;
        }
        plan.boundEffectsKey=effectsKey;
      }else{
        plan.boundBitmaps=null;
      }
    }
    // Geometry and decoding determine the pixel density. Changes to the
    // filters must never send a complete detail region back to the base bitmap.
    if(complete&&canvas!=null)for(int i=0;i<ready.size();i++){
      Rect region=plan.regions.get(i);
      tileDstRect.set(slot.rect.left+(float)region.left/raster.width*slot.rect.width(),slot.rect.top+(float)region.top/raster.height*slot.rect.height(),slot.rect.left+(float)region.right/raster.width*slot.rect.width(),slot.rect.top+(float)region.bottom/raster.height*slot.rect.height());
      canvas.drawBitmap(plan.boundBitmaps.get(i),null,tileDstRect,pagePaint);
    }
    if(missing.isEmpty()||!requestMissing)return complete;
    final int resolution=plan.sample;final float density=plan.density;final boolean wholePage=plan.wholePage;final long expected=generation;
    final boolean isUltraLarge=raster.ultraLarge;
    details.execute(0,()->{
      BitmapRegionDecoder decoder=null;
      Bitmap fullFallback=null;
      boolean ultraLocked=false;
      List<Tile> decoded=new ArrayList<>();List<String> decodedKeys=new ArrayList<>();
      try{
        synchronized(cacheLock){if(stopped||expected!=generation||Collections.disjoint(visibleTiles,keys))return;}
        boolean pdf=library.isDocumentPage(raster.url);
        if(!pdf&&isUltraLarge){
          ReaderBitmapDecoder.lockUltraLarge(()->{checkGeneration(expected);synchronized(cacheLock){if(stopped||Collections.disjoint(visibleTiles,keys))throw new ReaderCancelledException();}});
          ultraLocked=true;
          decoder=library.openUltraLargeRegionDecoder(raster.url);
          for(int i=0;i<missing.size();i++){
            synchronized(cacheLock){if(stopped||expected!=generation||!visibleTiles.contains(keys.get(i)))break;}
            Rect content=missing.get(i);
            RectF raw=new RectF(content);raster.toOriginal.mapRect(raw);Rect region=new Rect();raw.roundOut(region);region.intersect(0,0,decoder.getWidth(),decoder.getHeight());
            if(region.isEmpty())continue;
            Bitmap bitmap=ReaderBitmapDecoder.region(decoder,region,resolution,false,()->{checkGeneration(expected);synchronized(cacheLock){if(Collections.disjoint(visibleTiles,keys))throw new IOException("阅读请求已取消。");}});
            if(bitmap==null)continue;
            Bitmap oriented=orient(bitmap,raster.orientation);
            if(oriented!=bitmap)bitmap.recycle();
            bitmap=oriented;
            bitmap.setHasMipMap(true);bitmap.prepareToDraw();Tile tile=new Tile();tile.bitmap=bitmap;tile.source=content;
            decoded.add(tile);decodedKeys.add(keys.get(i));
          }
          synchronized(cacheLock){
            if(stopped||expected!=generation)return;
            for(int i=0;i<decoded.size();i++){if(!visibleTiles.contains(decodedKeys.get(i)))continue;Tile tile=decoded.get(i),old=tiles.put(decodedKeys.get(i),tile);tileBytes+=tile.bitmap.getAllocationByteCount()-(old==null?0:old.bitmap.getAllocationByteCount());decoded.set(i,null);tileDecodes++;nativeTileDecodes++;}
            trim();
          }
          post(()->{if(expected==generation){if(pendingFrame!=null)commitFrame();refreshMotionTilesNow();postInvalidateOnAnimation();}});
          return;
        }
        byte[] data=pdf?null:library.readerImage(raster.url);
        boolean nativeSampling=pdf;
        if(!pdf&&wholePage&&missing.size()==1&&resolution==1
            &&missing.get(0).left==0&&missing.get(0).top==0
            &&missing.get(0).right==raster.width&&missing.get(0).bottom==raster.height){
          synchronized(cacheLock){if(stopped||expected!=generation||!visibleTiles.contains(keys.get(0)))return;}
          BitmapFactory.Options options=new BitmapFactory.Options();options.inPreferredConfig=Bitmap.Config.ARGB_8888;options.inSampleSize=1;
          Bitmap bitmap=BitmapFactory.decodeByteArray(data,0,data.length,options);
          if(bitmap!=null){
            checkGeneration(expected);
            synchronized(cacheLock){if(stopped||expected!=generation||Collections.disjoint(visibleTiles,keys)){bitmap.recycle();return;}}
            bitmap=orient(bitmap,raster.orientation);
            bitmap.setHasMipMap(true);bitmap.prepareToDraw();
            Tile tile=new Tile();tile.bitmap=bitmap;tile.source=new Rect(missing.get(0));
            decoded.add(tile);decodedKeys.add(keys.get(0));
            nativeSampling=true;
          }
        }else if(!pdf&&wholePage&&missing.size()>1){
          try{
            decoder=BitmapRegionDecoder.newInstance(data,0,data.length,false);
            nativeSampling=ReaderBitmapDecoder.useNativeSampling(data.length,decoder.getWidth(),decoder.getHeight());
          }catch(IOException unsupported){
            decoder=null;
            BitmapFactory.Options options=new BitmapFactory.Options();options.inPreferredConfig=Bitmap.Config.ARGB_8888;options.inSampleSize=1;
            fullFallback=BitmapFactory.decodeByteArray(data,0,data.length,options);
            if(fullFallback==null)throw unsupported;
            fullFallback=orient(fullFallback,raster.orientation);
            nativeSampling=true;
          }
          for(int i=0;i<missing.size();i++){
            synchronized(cacheLock){if(stopped||expected!=generation||!visibleTiles.contains(keys.get(i)))break;}
            Rect content=missing.get(i);
            Bitmap bitmap;
            if(decoder!=null){
              RectF raw=new RectF(content);raster.toOriginal.mapRect(raw);Rect region=new Rect();raw.roundOut(region);region.intersect(0,0,decoder.getWidth(),decoder.getHeight());
              bitmap=ReaderBitmapDecoder.region(decoder,region,1,false,()->{checkGeneration(expected);synchronized(cacheLock){if(Collections.disjoint(visibleTiles,keys))throw new IOException("阅读请求已取消。");}});
              if(bitmap!=null)bitmap=orient(bitmap,raster.orientation);
            }else{
              Rect bounds=new Rect(content);bounds.intersect(0,0,fullFallback.getWidth(),fullFallback.getHeight());
              bitmap=bounds.isEmpty()?null:Bitmap.createBitmap(fullFallback,bounds.left,bounds.top,bounds.width(),bounds.height());
            }
            if(bitmap==null)continue;
            bitmap.setHasMipMap(true);bitmap.prepareToDraw();Tile tile=new Tile();tile.bitmap=bitmap;tile.source=content;
            decoded.add(tile);decodedKeys.add(keys.get(i));
          }
        }else{
          if(!pdf)decoder=BitmapRegionDecoder.newInstance(data,0,data.length,false);
          nativeSampling=pdf||ReaderBitmapDecoder.useNativeSampling(data.length,decoder.getWidth(),decoder.getHeight());
          for(int i=0;i<missing.size();i++){
            synchronized(cacheLock){if(stopped||expected!=generation||!visibleTiles.contains(keys.get(i)))break;}
            Rect content=missing.get(i),coverage=new Rect(content);
            RectF raw=new RectF(coverage);raster.toOriginal.mapRect(raw);Rect region=new Rect();raw.roundOut(region);region.intersect(0,0,pdf?raster.width:decoder.getWidth(),pdf?raster.height:decoder.getHeight());
            Bitmap bitmap=pdf?library.readerDocument(raster.url,1,1,region,resolution,false,density).bitmap:ReaderBitmapDecoder.region(decoder,region,resolution,false,()->{checkGeneration(expected);synchronized(cacheLock){if(Collections.disjoint(visibleTiles,keys))throw new IOException("阅读请求已取消。");}});if(bitmap==null)continue;bitmap=orient(bitmap,raster.orientation);
            bitmap.setHasMipMap(true);bitmap.prepareToDraw();Tile tile=new Tile();tile.bitmap=bitmap;tile.source=content;
            decoded.add(tile);decodedKeys.add(keys.get(i));
          }
        }
        // Publish a visible region together. Publishing each tile separately
        // made the upper part repeatedly sharpen while the rest was unchanged.
        synchronized(cacheLock){
          if(stopped||expected!=generation)return;
          if(wholePage&&decoded.size()!=missing.size())return;
          for(int i=0;i<decoded.size();i++){if(!visibleTiles.contains(decodedKeys.get(i)))continue;Tile tile=decoded.get(i),old=tiles.put(decodedKeys.get(i),tile);tileBytes+=tile.bitmap.getAllocationByteCount()-(old==null?0:old.bitmap.getAllocationByteCount());decoded.set(i,null);tileDecodes++;if(nativeSampling)nativeTileDecodes++;}
          trim();
        }
        post(()->{if(expected==generation){if(pendingFrame!=null)commitFrame();refreshMotionTilesNow();postInvalidateOnAnimation();}});
      }catch(Exception|OutOfMemoryError ignored){synchronized(cacheLock){if(expected==generation&&(ignored.getMessage()==null||!ignored.getMessage().contains("已取消"))){if(failedTiles.size()>1024)failedTiles.clear();failedTiles.addAll(keys);}}/* Keep the base without retrying unsupported tiles every frame. */}
      finally{if(ultraLocked)ReaderBitmapDecoder.ULTRA_LARGE_DECODE_LOCK.unlock();for(Tile tile:decoded)if(tile!=null)tile.bitmap.recycle();if(fullFallback!=null)fullFallback.recycle();if(decoder!=null)decoder.recycle();synchronized(cacheLock){for(String key:keys)if(Objects.equals(tilesPending.get(key),expected))tilesPending.remove(key);}post(()->{if(expected==generation&&active){if(pendingFrame!=null)commitFrame();refreshMotionTilesNow();postInvalidateOnAnimation();}});}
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
            LocalLibrary.UltraLargeSource ultra=library.openOversizedReaderImage(url);
            if(ultra!=null){
              w=ultra.width;h=ultra.height;orientation=ultra.orientation;
              int ultraSample=1;while(Math.max(w,h)/(ultraSample*2)>=480)ultraSample*=2;
              sample=ultraSample;
              library.awaitPreviewTurn();
              checkGeneration(request.generation);
              synchronized(cacheLock){if(previewRestoring.get(url)!=request||cache.containsKey(url)||previewCache.containsKey(url))return;}
              ReaderBitmapDecoder.lockUltraLarge(()->{checkGeneration(request.generation);synchronized(cacheLock){if(previewRestoring.get(url)!=request||cache.containsKey(url)||previewCache.containsKey(url))throw new ReaderCancelledException();}});
              try{bitmap=ReaderBitmapDecoder.decodeUltraLargePreview(ultra,library.contentResolver(),ultraSample,()->checkGeneration(request.generation));}
              finally{ReaderBitmapDecoder.ULTRA_LARGE_DECODE_LOCK.unlock();}
            }else{
              byte[] data=library.readerImage(url);BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
              BitmapFactory.decodeByteArray(data,0,data.length,options);w=options.outWidth;h=options.outHeight;
              if(!ReaderBitmapDecoder.isUltraLargePixelBounds(w,h))throw new IOException("图片尺寸无效。");
              boolean isOversized=!ReaderBitmapDecoder.isNormalPixelBounds(w,h);
              if(isOversized&&ImageAnimation.animated(data))throw new IOException("图片尺寸超出上限。");
              options.inJustDecodeBounds=false;options.inSampleSize=1;while(Math.max(w,h)/(options.inSampleSize*2)>=480)options.inSampleSize*=2;
              library.awaitPreviewTurn();
              checkGeneration(request.generation);
              synchronized(cacheLock){if(previewRestoring.get(url)!=request||cache.containsKey(url)||previewCache.containsKey(url))return;}
              sample=options.inSampleSize;
              try{orientation=new android.media.ExifInterface(new ByteArrayInputStream(data)).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION,1);}catch(IOException ignored){}
              if(isOversized){
                LocalLibrary.UltraLargeSource memUltra=new LocalLibrary.UltraLargeSource(null,null,data,w,h,orientation>=1&&orientation<=8?orientation:1,data.length,options.outMimeType);
                ReaderBitmapDecoder.lockUltraLarge(()->{checkGeneration(request.generation);synchronized(cacheLock){if(previewRestoring.get(url)!=request||cache.containsKey(url)||previewCache.containsKey(url))throw new ReaderCancelledException();}});
                try{bitmap=ReaderBitmapDecoder.decodeUltraLargePreview(memUltra,library.contentResolver(),sample,()->checkGeneration(request.generation));}
                finally{ReaderBitmapDecoder.ULTRA_LARGE_DECODE_LOCK.unlock();}
              }else{
                bitmap=BitmapFactory.decodeByteArray(data,0,data.length,options);if(bitmap==null)throw new IOException("预览无法读取。");
              }
            }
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
  private Bitmap adjustReadOnly(Raster raster){
    if(raster==null)return null;
    if(!NativeImageAdjustments.changed(effects))return raster.bitmap;
    AdjustedRaster ready=adjusted.get(rasterAdjustmentKey(raster));
    return ready!=null&&ready.effectsKey.equals(effectsKey)?ready.bitmap:raster.bitmap;
  }
  private void drainAdjustWaitersFor(String cacheKey){
    List<Runnable> waiters=adjustWaiters.remove(cacheKey);
    if(waiters!=null)for(Runnable waiter:waiters)waiter.run();
  }
  private void drainAdjustWaiters(){
    if(adjustWaiters.isEmpty())return;
    List<Runnable> waiters=new ArrayList<>();
    for(List<Runnable> list:adjustWaiters.values())waiters.addAll(list);
    adjustWaiters.clear();
    for(Runnable waiter:waiters)waiter.run();
  }
  private void whenAdjustedReady(Raster raster,long expected,boolean panorama,Runnable ready){
    if(stopped||!validGeneration(expected)||!NativeImageAdjustments.changed(effects)||displayReady(raster)
        ||(panorama&&panoramaBase!=null)){
      ready.run();return;
    }
    String key=rasterAdjustmentKey(raster),cacheKey=key+"\n"+effectsKey;
    adjustWaiters.computeIfAbsent(cacheKey,ignored->new ArrayList<>()).add(ready);
    adjust(key,raster.bitmap);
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
      try{
        adjustWork.execute(()->{
          int tid=android.os.Process.myTid();
          try{android.os.Process.setThreadPriority(tid,panoramaBase!=null
            ?android.os.Process.THREAD_PRIORITY_BACKGROUND
            :android.os.Process.THREAD_PRIORITY_DEFAULT);}
          catch(IllegalArgumentException|SecurityException ignored){}
          Bitmap processed=null;try{if(expected==generation&&settingsKey.equals(effectsKey))processed=NativeImageAdjustments.apply(source,settings);}catch(OutOfMemoryError ignored){}
          final Bitmap result=processed;
          if(result!=null)result.prepareToDraw();
          post(()->{
            if(Objects.equals(adjusting.get(cacheKey),expected))adjusting.remove(cacheKey);
            if(expected!=generation||!settingsKey.equals(effectsKey)){drainAdjustWaitersFor(cacheKey);return;}
            if(result==null){
              // A memory failure keeps one stable fallback for this source and
              // setting, then releases navigation instead of retrying forever.
              failedAdjustments.add(cacheKey);
              refreshPixels();drainAdjustWaitersFor(cacheKey);return;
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
            drainAdjustWaitersFor(cacheKey);
          });
        });
      }catch(RejectedExecutionException ignored){
        adjusting.remove(cacheKey);
        drainAdjustWaitersFor(cacheKey);
      }
    }
    return ready==null?source:ready.bitmap;
  }
  void onResume(){
    if(!active||stopped)return;
    List<Slot> missingSlots=new ArrayList<>();
    List<Frame> missingFrames=new ArrayList<>();
    synchronized(cacheLock){
      for(Raster raster:cache.values()){
        if(pinned.contains(raster.url)||adjacentUrls.contains(raster.url))raster.textureWarmRequested=false;
      }
      if(current!=null){
        for(Slot s:current.slots)if(s.raster==null||cachedBody(s.url)==null){s.raster=cachedBody(s.url);if(s.raster==null){missingSlots.add(s);missingFrames.add(current);}}
        if(current.swipe!=null){
          for(Side side:new Side[]{current.swipe.left,current.swipe.right}){
            if(side!=null&&side.frame!=null)for(Slot s:side.frame.slots){
              if(cachedBody(s.url)==null){missingSlots.add(s);missingFrames.add(side.frame);}
            }
          }
        }
      }
    }
    warmFocusedPages();
    for(int i=0;i<missingSlots.size();i++)reloadBody(missingSlots.get(i),missingFrames.get(i));
    invalidate();
  }
  void trimMemory(){trimMemory(android.content.ComponentCallbacks2.TRIM_MEMORY_COMPLETE);}
  void trimMemory(int level){
    library.releaseReaderDetails();
    if(level==android.content.ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN
        ||level<android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW)return;
    boolean critical=level==android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL
        ||level>=android.content.ComponentCallbacks2.TRIM_MEMORY_COMPLETE;
    boolean moderate=level>=android.content.ComponentCallbacks2.TRIM_MEMORY_MODERATE;
    synchronized(cacheLock){
      if(critical){
        Iterator<Map.Entry<String,Raster>> it=cache.entrySet().iterator();
        while(it.hasNext()){
          Map.Entry<String,Raster> e=it.next();
          if(!pinned.contains(e.getKey())){
            notifyEviction(e.getKey());
            bytes-=e.getValue().bitmap.getAllocationByteCount();
            it.remove();
          }
        }
      }else{
        long target=moderate?0:budget/2;
        Iterator<Map.Entry<String,Raster>> it=cache.entrySet().iterator();
        while((moderate||bytes>target)&&it.hasNext()){
          Map.Entry<String,Raster> e=it.next();
          String url=e.getKey();
          if(pinned.contains(url)||adjacentUrls.contains(url))continue;
          notifyEviction(url);
          bytes-=e.getValue().bitmap.getAllocationByteCount();
          it.remove();
        }
      }
      tiles.clear();tileBytes=0;
    }
    tilePresentations.clear();completeTilePlans.clear();restoreTilePlans.clear();plannedDetails.clear();adjusted.clear();adjustedBytes=0;
  }
  JSONObject stats()throws JSONException{synchronized(cacheLock){return new JSONObject().put("active",active).put("movingRetainedFrames",movingRetainedFrames).put("deviceBudget",deviceBudget).put("decodeConcurrency",bodyDecodes.concurrency()).put("drawnFrames",drawnFrames).put("emptyFrames",emptyFrames).put("retainedFrames",retainedFrames).put("bitmapDecodes",bitmapDecodes).put("bitmapHits",bitmapHits).put("nativeBitmapDecodes",nativeBitmapDecodes).put("nativeTileDecodes",nativeTileDecodes).put("tileDecodes",tileDecodes).put("decodeMs",decodeMs).put("readMs",readMs).put("bitmapBytes",bytes).put("tileBytes",tileBytes).put("displayRasterBytes",displayBytes).put("displayRasterBuilds",displayBuilds).put("displayRasterHits",displayHits).put("displayRasterBuildMs",displayBuildMs).put("tileFilterBuilds",tileFilterBuilds).put("budget",budget).put("visiblePages",current==null?0:current.slots.size()).put("previewHits",previewHits).put("sharedPreviewDraws",sharedPreviewDraws).put("rasterDiskHits",rasterDiskHits).put("rasterSourceSkips",rasterSourceSkips).put("refinements",refinements).put("refinementFailures",refinementFailures).put("refinementCancellations",refinementCancellations).put("previewRestores",previewRestores).put("previewSlots",previews.size()).put("previewRasterUrls",new JSONArray(previewRasterUrls)).put("tileBudget",tileBudget()).put("cancelledLoads",cancelledLoads).put("retiredBytes",retiredBytes).put("coalescedFrames",coalescedFrames).put("retainedLoads",retainedLoads).put("clearPrefetches",clearPrefetches).put("rasterWriteCount",rasterWriteCount).put("deferredRasterWrites",deferredRasterWrites).put("pendingRasterWrites",pendingWrites.size());}}
  void close(){resetSwipe();synchronized(cacheLock){stopped=true;generation++;warmGeneration++;pendingWrites.clear();workingKeys.clear();pageKeys.clear();}library.setReaderPreviewSource(null);foreground.getQueue().clear();prefetch.getQueue().clear();foreground.shutdownNow();prefetch.shutdownNow();details.shutdownNow();previewWork.shutdownNow();textureWarm.shutdownNow();adjustWork.shutdownNow();rasterWrites.shutdownNow();current=null;pendingFrame=null;queuedGeometry=null;plannedDetails.clear();synchronized(cacheLock){cache.clear();previewCache.clear();previewRestoring.clear();previewRestoreFailed.clear();tiles.clear();bytes=0;previewBytes=0;tileBytes=0;}adjusted.clear();adjusting.clear();drainAdjustWaiters();}
}

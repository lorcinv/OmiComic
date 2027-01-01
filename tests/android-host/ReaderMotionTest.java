package io.github.lorcinv.omicomic;

import android.content.Context;
import android.graphics.*;
import android.os.Looper;
import android.os.SystemClock;
import android.view.MotionEvent;
import static android.view.MotionEvent.*;
import org.json.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.*;
import java.io.IOException;
import java.lang.reflect.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.Assert.*;

/** Executes the production surface. Only file I/O is shadowed; detail work is
 * deliberately blocked so that a decoder can never hide a presentation stall. */
@RunWith(RobolectricTestRunner.class)
@Config(manifest=Config.NONE,sdk=28,shadows=ReaderMotionTest.Library.class,instrumentedPackages="io.github.lorcinv.omicomic")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@LooperMode(LooperMode.Mode.PAUSED)
public class ReaderMotionTest {
  @Implements(value=LocalLibrary.class,isInAndroidSdk=false,callThroughByDefault=false)
  public static class Library {
    static byte[] encoded;
    static int previewReads,bodyReads;
    static boolean cancelNext;
    static CountDownLatch entered,proceed;
    static int priorities;
    @Implementation protected java.io.Closeable foregroundBody(){
      priorities++;
      return ()->priorities--;
    }
    @Implementation protected byte[] readerImage(String url)throws Exception{
      bodyReads++;
      if(entered!=null){entered.countDown();proceed.await(5,TimeUnit.SECONDS);}
      if(cancelNext){cancelNext=false;throw new ReaderCancelledException();}
      if(encoded==null)throw new java.io.IOException("missing");
      return encoded;
    }
    @Implementation protected LocalLibrary.ReaderPreview readerPreview(String url){
      previewReads++;return null;
    }
    @Implementation protected void __constructor__(Context context){}
    @Implementation protected LocalLibrary.DocumentRaster readerDocument(String url,int w,int h,Rect region,int sample,boolean fitWindow){
      if(!"exact.pdf".equals(url)||region!=null)return null;
      Bitmap body=Bitmap.createBitmap(397,596,Bitmap.Config.ARGB_8888);
      body.eraseColor(Color.WHITE);
      return new LocalLibrary.DocumentRaster(body,1600,2400,5,true);
    }
    @Implementation protected boolean isPdfPage(String url){return url.endsWith("pdf");}
    @Implementation protected boolean isDocumentPage(String url){return url.endsWith("pdf");}
  }
  NativeReaderSurface surface;CountDownLatch release;Bitmap screen;int width=400,height=600;
  static Object get(Object o,String name)throws Exception{Field f=o.getClass().getDeclaredField(name);f.setAccessible(true);return f.get(o);}
  static void set(Object o,String name,Object v)throws Exception{Field f=o.getClass().getDeclaredField(name);f.setAccessible(true);f.set(o,v);}
  static Object invoke(Object o,String name,Class<?>[] types,Object... args)throws Exception{Method m=o.getClass().getDeclaredMethod(name,types);m.setAccessible(true);return m.invoke(o,args);}
  void start(String url)throws Exception{
    Context context=RuntimeEnvironment.getApplication();surface=new NativeReaderSurface(context,new LocalLibrary(context));surface.layout(0,0,width,height);set(surface,"active",true);set(surface,"session",1L);set(surface,"budget",100L*1024*1024);
    CountDownLatch entered=new CountDownLatch(1);release=new CountDownLatch(1);
    ((ReaderWorkQueue)get(surface,"details")).execute(-100,()->{entered.countDown();try{release.await(30,TimeUnit.SECONDS);}catch(InterruptedException ignored){Thread.currentThread().interrupt();}});
    assertTrue(entered.await(5,TimeUnit.SECONDS));
    Bitmap body=Bitmap.createBitmap(400,600,Bitmap.Config.ARGB_8888);Canvas bodyCanvas=new Canvas(body);bodyCanvas.scale(.25f,.25f);pattern(bodyCanvas);
    Class<?> type=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Raster");Constructor<?> ctor=type.getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);ctor.setAccessible(true);
    Object raster=ctor.newInstance(url,body,1600,2400,4,1);
    ((Map)get(surface,"cache")).put(url,raster);set(surface,"bytes",(long)body.getAllocationByteCount());
    screen=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
    apply(url,-width,-(width*4.5f-height)/2,false);completeDetail();draw();assertTrue((Boolean)get(surface,"lastDrawSharp"));
  }
  static void pattern(Canvas canvas){Paint paint=new Paint();paint.setColor(Color.RED);canvas.drawRect(0,0,800,1200,paint);paint.setColor(Color.GREEN);canvas.drawRect(800,0,1600,1200,paint);paint.setColor(Color.BLUE);canvas.drawRect(0,1200,800,2400,paint);paint.setColor(Color.YELLOW);canvas.drawRect(800,1200,1600,2400,paint);}
  int expectedCenter(float x,float y){float sourceX=(width/2f-x)*1600/(width*3f),sourceY=(height/2f-y)*2400/(width*4.5f);return sourceY<1200?(sourceX<800?Color.RED:Color.GREEN):(sourceX<800?Color.BLUE:Color.YELLOW);}
  JSONObject frame(String url,float x,float y,boolean panorama)throws Exception{
    JSONArray rect=new JSONArray(new float[]{x,y,x+width*3f,y+width*4.5f});return new JSONObject().put("session",1).put("viewportWidth",width).put("clip",new JSONArray(new int[]{0,0,width,height})).put("zoom",3).put("panorama",panorama).put("slots",new JSONArray().put(new JSONObject().put("url",url).put("rect",rect).put("alpha",1))).put("expected",new JSONArray().put(rect));
  }
  void apply(String url,float x,float y,boolean panorama)throws Exception{invoke(surface,"applyFrame",new Class[]{JSONObject.class},frame(url,x,y,panorama));draw();}
  void draw(){surface.draw(new Canvas(screen));}
  RectF pose()throws Exception{return new RectF((RectF)get(((List)get(get(surface,"current"),"slots")).get(0),"rect"));}
  void completeDetail()throws Exception{
    Map plans=(Map)get(surface,"plannedDetails"),tiles=(Map)get(surface,"tiles"),pending=(Map)get(surface,"tilesPending");
    synchronized(get(surface,"cacheLock")){
      for(Object plan:plans.values()){
        List<Rect> regions=(List<Rect>)get(plan,"regions");List<String> keys=(List<String>)get(plan,"keys");float density=(Float)get(plan,"density");
        for(int i=0;i<keys.size();i++){
          if(!tiles.containsKey(keys.get(i))){Rect r=regions.get(i);Class<?> type=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Tile");Constructor<?> ctor=type.getDeclaredConstructor();ctor.setAccessible(true);Object tile=ctor.newInstance();Bitmap bitmap=Bitmap.createBitmap((int)Math.ceil(r.width()*density),(int)Math.ceil(r.height()*density),Bitmap.Config.ARGB_8888);Canvas detailCanvas=new Canvas(bitmap);detailCanvas.scale(density,density);detailCanvas.translate(-r.left,-r.top);pattern(detailCanvas);set(tile,"bitmap",bitmap);set(tile,"source",r);tiles.put(keys.get(i),tile);set(surface,"tileBytes",(Long)get(surface,"tileBytes")+bitmap.getAllocationByteCount());}
          pending.remove(keys.get(i));
        }
      }
    }
    invoke(surface,"commitFrame",new Class[]{});draw();
  }
  @After public void stop(){if(surface!=null)surface.close();if(release!=null)release.countDown();Library.encoded=null;Library.previewReads=Library.bodyReads=0;Library.cancelNext=false;Library.entered=Library.proceed=null;Library.priorities=0;}
  void submit(JSONObject frame)throws Exception{
    invoke(surface,"applyFrame",new Class[]{JSONObject.class},frame);
    draw();
  }
  private final List<String> events=new ArrayList<>();
  private JSONObject payload;
  private JSONObject pager()throws Exception{
    start("base");
    surface.setSwipeListener((name,data)->{events.add(name);payload=data;});
    Map cache=(Map)get(surface,"cache");
    Object body=cache.get("base");
    Constructor<?> ctor=body.getClass().getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
    ctor.setAccessible(true);
    Bitmap white=Bitmap.createBitmap(400,600,Bitmap.Config.ARGB_8888);
    white.eraseColor(Color.WHITE);
    for(String url:new String[]{"a","b","c","d"})cache.put(url,ctor.newInstance(url,white,400,600,1,1));
    set(surface,"background",0xff2e3440);
    JSONArray first=new JSONArray(new int[]{0,0,50,75}),second=new JSONArray(new int[]{50,0,134,75});
    JSONArray pages=new JSONArray().put(new JSONObject().put("url","a").put("rect",first))
      .put(new JSONObject().put("url","b").put("rect",second).put("joinPrevious",true));
    JSONArray incoming=new JSONArray(pages.toString());
    incoming.getJSONObject(0).put("url","c");
    incoming.getJSONObject(1).put("url","d");
    JSONObject config=new JSONObject().put("enabled",true).put("safeArea",new JSONArray(new int[]{0,20,134,180}))
      .put("left",new JSONObject().put("kind","boundary").put("direction",-1))
      .put("right",new JSONObject().put("kind","native").put("direction",1).put("token",4).put("key","next").put("slots",incoming));
    JSONObject data=frame("a",0,0,false).put("pageKey","old").put("viewportWidth",134).put("zoom",1)
      .put("clip",new JSONArray(new int[]{0,0,134,201})).put("slots",pages)
      .put("expected",new JSONArray().put(first).put(second)).put("nativeSwipe",config);
    submit(data);
    return data;
  }
  // Robolectric recycles trackers across cases. Its cleared movement slots
  // retain old coordinates, so keep unrelated gestures outside the 200 ms window.
  private static long time=100;
  @Before public void separateInputStreams(){time+=500;}
  private long downTime;
  private boolean touch(boolean intercept,int action,float x,float y){
    time+=20;
    if(action==ACTION_DOWN)downTime=time;
    MotionEvent e=MotionEvent.obtain(downTime,time,action,x,y,0);
    try{return intercept?surface.onInterceptSwipeTouch(e):surface.onSwipeTouchEvent(e);}
    finally{e.recycle();}
  }
  private void drag(int distance)throws Exception{
    assertFalse(touch(true,ACTION_DOWN,300,200));
    assertTrue(touch(true,ACTION_MOVE,300-distance-(Float)get(surface,"slopPx"),200));
  }
  private void tick()throws Exception{
    SystemClock.sleep(16);
    draw();
    flushPosts();
  }
  // This detached View queues post() callbacks until attachment.
  private void flushPosts()throws Exception{
    Method queue=android.view.View.class.getDeclaredMethod("getRunQueue");
    queue.setAccessible(true);
    Object actions=queue.invoke(surface);
    invoke(actions,"executeActions",new Class[]{android.os.Handler.class},new android.os.Handler(Looper.getMainLooper()));
    Shadows.shadowOf(Looper.getMainLooper()).idle();
  }
  private List<?> slots()throws Exception{return (List<?>)get(get(surface,"current"),"slots");}
  @Test public void stopZoomAtEdgeYieldsFirstOutwardDragEvenBeforeAck()throws Exception{
    pager();
    JSONObject config=new JSONObject().put("anchorKey","book").put("enabled",true)
      .put("safeArea",new JSONArray(new int[]{0,0,width,height}))
      .put("minDx",-100).put("maxDx",100).put("minDy",-200).put("maxDy",200);
    submit(frame("base",0,0,false).put("nativeZoomPan",config));
    set(surface,"zoomPanBase",get(surface,"current"));
    set(surface,"zoomPanFlinging",true);
    set(surface,"zoomPanOffsetX",-100);
    assertFalse(touch(true,ACTION_DOWN,200,200));
    assertFalse((boolean)get(surface,"zoomPanFlinging"));
    assertTrue(payload.getBoolean("settling"));
    assertEquals(-100,payload.getDouble("dxCssPx"),.01);
    assertFalse(touch(true,ACTION_MOVE,100,200));
    assertFalse(surface.draggingZoomPan());
    assertFalse(touch(true,ACTION_DOWN,200,200));
    assertTrue(touch(true,ACTION_MOVE,280,200));
    assertTrue(surface.draggingZoomPan());
  }
  @Test public void zoomTurnKeepsBothGroupsRigidAcrossLatePanAcks()throws Exception{
    pager();
    JSONArray area=new JSONArray(new int[]{0,0,width,height});
    JSONObject side=new JSONObject().put("kind","native").put("direction",1).put("key","next")
      .put("token",1).put("zoom",3).put("panX",400).put("panY",0).put("minY",-400).put("maxY",400)
      .put("slots",new JSONArray().put(new JSONObject().put("url","a").put("rect",new JSONArray(new int[]{0,0,1200,1800}))));
    JSONObject config=new JSONObject().put("anchorKey","book").put("enabled",true).put("safeArea",area)
      .put("minDx",-100).put("maxDx",100).put("minDy",-200).put("maxDy",200)
      .put("turn",new JSONObject().put("safeArea",area).put("right",side));
    JSONObject data=frame("base",-700,0,false).put("pageKey","start").put("nativeZoomPan",config);
    submit(data);
    set(surface,"zoomPanBase",get(surface,"current"));
    set(surface,"zoomPanFlinging",true);
    set(surface,"zoomPanOffsetX",-100);
    set(surface,"zoomPanOffsetY",-50);
    assertFalse(touch(true,ACTION_DOWN,300,200));
    assertTrue(touch(true,ACTION_MOVE,155,200));
    assertNull(get(surface,"zoomPanBase"));
    assertTrue((boolean)get(surface,"swipeDragging"));
    int offset=(int)get(surface,"swipeOffsetPx");
    assertEquals(-127,offset);
    drawWhileLocked();
    Bitmap before=screen.copy(Bitmap.Config.ARGB_8888,false);
    submit(data.put("zoomPanSyncAck",payload.getLong("syncSeq")));
    assertTrue(before.sameAs(screen));
    assertEquals(Color.WHITE,screen.getPixel(350,200));
    assertNotEquals(Color.WHITE,screen.getPixel(80,200));
    touch(false,ACTION_UP,155,200);
    for(int i=0;i<30&&get(surface,"swipeBase")!=null;i++)tick();
    assertEquals("native-swipe-commit",events.get(events.size()-1));
    assertEquals(400,payload.getDouble("panX"),0);
    assertEquals(-50,payload.getDouble("panY"),0);
  }
  @Test public void entryPoseRequiresPaintedSameSessionAndPreservesProjection()throws Exception{
    pager();
    JSONObject frame=frame("base",0,0,false).put("zoom",1);
    JSONArray rect=new JSONArray(new int[]{0,8,390,593});
    frame.getJSONArray("slots").getJSONObject(0).put("rect",rect);
    frame.put("expected",new JSONArray().put(rect));
    invoke(surface,"applyFrame",new Class[]{JSONObject.class},frame);
    assertNull(surface.entryPages(1));
    draw();
    assertNull(surface.entryPages(2));
    assertEquals(585,surface.entryPages(1).getJSONObject(0).getInt("height"));
    assertEquals(Color.RED,screen.getPixel(100,10));
    assertEquals(Color.BLUE,screen.getPixel(100,590));
    Bitmap before=screen.copy(Bitmap.Config.ARGB_8888,false);
    submit(frame.put("panorama",true));
    assertTrue(before.sameAs(screen));
  }
  @Test public void panoramaAnchorsInsideTallPageWhenItsHeightChanges()throws Exception{
    pager();submit(panorama(true,0,0));
    touch(true,ACTION_DOWN,200,480);
    assertTrue(touch(true,ACTION_MOVE,200,240));
    JSONObject resized=panorama(true,-240,payload.getLong("syncSeq"));
    JSONArray strip=resized.getJSONObject("nativePanorama").getJSONArray("strip");
    strip.getJSONObject(0).put("rect",new JSONArray(new int[]{0,-240,400,560}));
    strip.getJSONObject(1).put("rect",new JSONArray(new int[]{0,560,400,1160}));
    submit(resized);
    // 540/600 under the centre before reflow must remain 720/800 afterwards.
    assertEquals(-180,get(surface,"panoramaOffsetPx"));
  }
  @Test public void panoramaDragDoesNotRebindEachSample()throws Exception{
    pager();submit(panorama(true,0,0));
    touch(true,ACTION_DOWN,200,480);
    assertTrue(touch(true,ACTION_MOVE,200,410));
    for(int i=0;i<20;i++){
      touch(false,ACTION_MOVE,200,407-i*3);
      tick();
      assertEquals(-73-i*3,get(surface,"panoramaOffsetPx"));
    }
    assertEquals(1,get(surface,"panoramaBinds"));
  }
  private JSONObject panorama(boolean vertical,int shift,long ack)throws Exception{
    JSONObject data=frame("base",0,0,true).put("zoom",1).put("panoramaSyncAck",ack);
    int x=vertical?0:shift,y=vertical?shift:0;
    JSONArray rect=new JSONArray(new int[]{x,y,x+400,y+600});
    JSONArray strip=new JSONArray().put(new JSONObject().put("url","base").put("rect",rect));
    data.put("slots",new JSONArray(strip.toString())).put("expected",new JSONArray().put(rect));
    strip.put(new JSONObject().put("url","a").put("rect",new JSONArray(vertical?
      new int[]{0,y+600,400,y+1200}:new int[]{x+400,0,x+800,600})));
    return data.put("nativePanorama",new JSONObject().put("enabled",true).put("vertical",vertical)
      .put("safeArea",new JSONArray(new int[]{0,30,400,580})).put("anchorKey","book").put("syncAck",ack)
      .put("minDelta",-1200-shift).put("maxDelta",-shift).put("strip",strip));
  }
  @Test public void nativeRunwayStopsAtMissingBodyAndAlwaysSendsSettlement()throws Exception{
    pager();
    JSONObject frame=panorama(true,0,0);
    frame.getJSONObject("nativePanorama").getJSONArray("strip").put(
      new JSONObject().put("url","b").put("rect",new JSONArray(new int[]{0,1200,400,1800})));
    submit(frame);
    touch(true,ACTION_DOWN,200,480);
    assertTrue(touch(true,ACTION_MOVE,200,250));
    set(surface,"panoramaFlinging",true);
    set(surface,"panoramaSpeed",-1d);
    set(surface,"panoramaOffsetPx",-300);
    set(surface,"lastSyncTime",SystemClock.uptimeMillis()-200);
    events.clear();
    invoke(surface,"syncPanorama",new Class[]{boolean.class},false);
    assertTrue(events.isEmpty());
    Object config=get(get(surface,"panoramaBase"),"panoramaConfig");
    List slots=(List)get(get(config,"strip"),"slots");
    set(slots.get(1),"drawBitmap",null);
    invoke(surface,"syncPanorama",new Class[]{boolean.class},false);
    assertEquals(1,events.size());
    invoke(surface,"syncPanorama",new Class[]{boolean.class},true);
    assertTrue(payload.getBoolean("settling"));
  }
  @Test public void firstMoveUsesPreparedStripWithoutCacheLock()throws Exception{
    pager();
    JSONObject frame=panorama(false,0,0);
    frame.getJSONObject("nativePanorama").put("preparedMotion",true);
    submit(frame);
    touch(true,ACTION_DOWN,390,100);
    Object lock=get(surface,"cacheLock");
    CountDownLatch held=new CountDownLatch(1),done=new CountDownLatch(1);
    FutureTask<Boolean> probe=new FutureTask<>(()->{
      synchronized(lock){held.countDown();return done.await(2,TimeUnit.SECONDS);}
    });
    new Thread(probe).start();
    assertTrue(held.await(2,TimeUnit.SECONDS));
    try{
      touch(true,ACTION_MOVE,300,100);draw();
      assertEquals(Color.WHITE,screen.getPixel(320,100));
      touch(false,ACTION_MOVE,280,100);draw();
      assertEquals(Color.WHITE,screen.getPixel(300,100));
    }finally{done.countDown();}
    assertTrue("first MOVE blocked on cacheLock",probe.get());
    touch(false,ACTION_CANCEL,280,100);
    submit(panorama(false,-110,payload.getLong("syncSeq")));
    assertNull(get(surface,"panoramaBase"));
  }
  @Test public void firstMoveWithColdSlotDoesNotBlockOnCacheLock()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    cache.remove("a");
    JSONObject frame=panorama(false,0,0);
    frame.getJSONObject("nativePanorama").put("preparedMotion",true);
    submit(frame);
    touch(true,ACTION_DOWN,390,100);
    Object lock=get(surface,"cacheLock");
    CountDownLatch held=new CountDownLatch(1),done=new CountDownLatch(1);
    FutureTask<Boolean> probe=new FutureTask<>(()->{
      synchronized(lock){held.countDown();return done.await(2,TimeUnit.SECONDS);}
    });
    new Thread(probe).start();
    assertTrue(held.await(2,TimeUnit.SECONDS));
    try{
      touch(true,ACTION_MOVE,300,100);draw();
      assertEquals(Color.GREEN,screen.getPixel(320,100));
      touch(false,ACTION_MOVE,70,100);draw();
      assertEquals(Color.GREEN,screen.getPixel(320,100));
    }finally{done.countDown();}
    assertTrue("cold prepared MOVE blocked on cacheLock",probe.get());
  }
  private void drawWhileLocked()throws Exception{
    Object lock=get(surface,"cacheLock");
    CountDownLatch held=new CountDownLatch(1),done=new CountDownLatch(1);
    FutureTask<Boolean> probe=new FutureTask<>(()->{
      synchronized(lock){held.countDown();return done.await(2,TimeUnit.SECONDS);}
    });
    new Thread(probe).start();
    assertTrue(held.await(2,TimeUnit.SECONDS));
    try{draw();}finally{done.countDown();}
    assertTrue("panorama draw blocked on cacheLock",probe.get());
  }
  @Test public void verticalPanoramaFollowsFingerRebasesExactlyAndCatchesFlingImmediately()throws Exception{
    pager();submit(panorama(true,0,0));
    assertFalse(touch(true,ACTION_DOWN,200,480));
    assertTrue(touch(true,ACTION_MOVE,200,250));
    assertEquals(-230,get(surface,"panoramaOffsetPx"));
    assertEquals("native-panorama-sync",events.get(0));
    assertEquals(-230,payload.getDouble("deltaCssPx"),0);
    long seq=payload.getLong("syncSeq");
    assertTrue(touch(false,ACTION_MOVE,200,220));
    drawWhileLocked();
    assertEquals(Color.BLUE,screen.getPixel(80,60));
    assertEquals(Color.WHITE,screen.getPixel(80,400));
    Bitmap before=screen.copy(Bitmap.Config.ARGB_8888,false);
    submit(panorama(true,-230,seq));
    assertEquals(-30,get(surface,"panoramaOffsetPx"));
    assertTrue("rebase moved pixels",before.sameAs(screen));
    submit(panorama(true,-230,seq));
    submit(panorama(true,0,0));
    assertTrue("duplicate or stale ACK moved pixels",before.sameAs(screen));
    touch(false,ACTION_MOVE,200,180);
    touch(false,ACTION_UP,200,210);
    assertEquals(-70,get(surface,"panoramaOffsetPx"));
    assertTrue((boolean)get(surface,"panoramaFlinging"));
    double speed=(double)get(surface,"panoramaSpeed"),tau=360+260*Math.min(1,Math.abs(speed)/4);
    SystemClock.sleep(16);
    drawWhileLocked();
    int pose=(int)get(surface,"panoramaOffsetPx");
    assertEquals(Math.round(-70+speed*tau*(1-Math.exp(-16/tau))),pose);
    assertTrue(pose<-70);
    assertTrue(touch(true,ACTION_DOWN,200,300));
    assertFalse((boolean)get(surface,"panoramaFlinging"));
    tick();
    assertEquals(pose,get(surface,"panoramaOffsetPx"));
    touch(false,ACTION_MOVE,200,322);
    assertEquals(pose+22,get(surface,"panoramaOffsetPx"));
    touch(false,ACTION_CANCEL,200,322);
    assertTrue(payload.getBoolean("settling"));
    submit(panorama(true,pose+22-230,payload.getLong("syncSeq")));
    assertNull(get(surface,"panoramaBase"));
  }
  @Test public void horizontalPanoramaPassesTapsCrossAxisAndPinchesAndReportsLogicalEdges()throws Exception{
    pager();submit(panorama(false,0,0));
    assertFalse(touch(true,ACTION_DOWN,200,10));
    assertFalse(surface.trackingSwipe());
    for(int i=0;i<2;i++){
      assertFalse(touch(true,ACTION_DOWN,200,100));
      assertFalse(touch(true,ACTION_MOVE,201,100));
      assertFalse(touch(true,ACTION_UP,201,100));
    }
    assertFalse(touch(true,ACTION_DOWN,200,100));
    assertFalse(touch(true,ACTION_MOVE,201,180));
    assertFalse(surface.trackingSwipe());
    assertFalse(touch(true,ACTION_DOWN,200,100));
    assertFalse(touch(true,ACTION_POINTER_DOWN,200,100));
    assertFalse(surface.trackingSwipe());
    assertTrue(events.isEmpty());
    for(boolean rtl:new boolean[]{false,true}){
      JSONObject data=panorama(false,0,0);
      data.getJSONObject("nativePanorama").put("rtl",rtl);
      submit(data);
      assertFalse(touch(true,ACTION_DOWN,100,100));
      assertTrue(touch(true,ACTION_MOVE,165,100));
      touch(false,ACTION_UP,164,100);
      assertEquals(0,get(surface,"panoramaOffsetPx"));
      assertEquals(rtl?1:-1,payload.getInt("boundaryDirection"));
      assertTrue(payload.getBoolean("settling"));
      submit(data.put("panoramaSyncAck",payload.getLong("syncSeq")));
    }
  }
  @Test public void combinedA1A2A3MotionBindGuardAndRecover()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object ahead=cache.remove("a");
    Map keys=(Map)get(surface,"pageKeys");
    keys.put("a","page-2");
    cache.put("a",ahead);
    JSONObject data=panorama(false,0,0);
    JSONObject strip=data.getJSONObject("nativePanorama")
      .put("keyedBodies",true).put("guardPose",true).put("preparedMotion",true).put("moreAfter",true);
    strip.getJSONArray("strip").getJSONObject(1).put("url","").put("workKey","page-2");
    submit(data);
    // 1. Prepared keyed slot resolves via workKey during submit, so first MOVE skips cacheLock.
    touch(true,ACTION_DOWN,390,100);
    Object lock=get(surface,"cacheLock");
    CountDownLatch held=new CountDownLatch(1),done=new CountDownLatch(1);
    FutureTask<Boolean> probe=new FutureTask<>(()->{
      synchronized(lock){held.countDown();return done.await(2,TimeUnit.SECONDS);}
    });
    new Thread(probe).start();
    assertTrue(held.await(2,TimeUnit.SECONDS));
    try{
      touch(true,ACTION_MOVE,300,100);draw();
      assertEquals(Color.WHITE,screen.getPixel(320,100));
    }finally{done.countDown();}
    assertTrue("combined A1+A2+A3 first MOVE blocked on cacheLock",probe.get());
    touch(false,ACTION_CANCEL,300,100);flushPosts();
    // Exhaust guard retries (6 * 500ms) -> cleanly resets panoramaBase instead of wedging.
    for(int i=0;i<6;i++){
      Shadows.shadowOf(Looper.getMainLooper()).idleFor(500,TimeUnit.MILLISECONDS);
      flushPosts();
    }
    assertNull(get(surface,"panoramaBase"));

    // 2. Cold keyed slot does not accumulate ghost travel and immediately binds on publish.
    cache.remove("a");
    JSONObject cold=panorama(false,0,0);
    cold.getJSONObject("nativePanorama")
      .put("keyedBodies",true).put("guardPose",true).put("preparedMotion",true);
    cold.getJSONObject("nativePanorama").getJSONArray("strip").getJSONObject(1).put("url","").put("workKey","page-2");
    submit(cold);
    touch(true,ACTION_DOWN,390,100);
    touch(true,ACTION_MOVE,70,100);draw();
    assertEquals(Color.GREEN,screen.getPixel(300,100));
    cache.put("a",ahead);
    invoke(surface,"refreshPixels",new Class[]{ahead.getClass()},ahead);draw();
    assertEquals(Color.GREEN,screen.getPixel(300,100));
    touch(false,ACTION_MOVE,50,100);draw();
    assertEquals(Color.WHITE,screen.getPixel(390,100));
  }
  @Test public void keyedBodyPublishesWithoutWebReply()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object ahead=cache.remove("a");
    JSONObject data=panorama(false,0,0);
    JSONObject strip=data.getJSONObject("nativePanorama").put("keyedBodies",true);
    strip.getJSONArray("strip").getJSONObject(1).put("url","").put("workKey","page-2");
    submit(data);
    touch(true,ACTION_DOWN,390,100);
    touch(true,ACTION_MOVE,70,100);draw();
    assertEquals(Color.GREEN,screen.getPixel(300,100));
    Map keys=(Map)get(surface,"pageKeys");
    cache.put("a",ahead);keys.put("a","wrong");
    invoke(surface,"refreshPixels",new Class[]{ahead.getClass()},ahead);draw();
    assertEquals(Color.GREEN,screen.getPixel(300,100));
    keys.put("a","page-2");
    invoke(surface,"refreshPixels",new Class[]{ahead.getClass()},ahead);draw();
    assertEquals(Color.WHITE,screen.getPixel(300,100));
    assertEquals(Color.GREEN,screen.getPixel(20,100));
  }
  @Test public void keyedBodyIgnoresPreviewAndStaleGenerationOnBind()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object ahead=cache.remove("a");
    Field previewField=ahead.getClass().getDeclaredField("preview");
    previewField.setAccessible(true);
    previewField.setBoolean(ahead,true);
    cache.put("a",ahead);
    Map keys=(Map)get(surface,"pageKeys");
    keys.put("a","page-2");
    JSONObject data=panorama(false,0,0);
    JSONObject strip=data.getJSONObject("nativePanorama").put("keyedBodies",true);
    strip.getJSONArray("strip").getJSONObject(1).put("url","").put("workKey","page-2");
    submit(data);
    touch(true,ACTION_DOWN,390,100);
    touch(true,ACTION_MOVE,70,100);draw();
    assertEquals(Color.GREEN,screen.getPixel(300,100));
    previewField.setBoolean(ahead,false);
    Class<?> pendingType=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$PendingRaster");
    Constructor<?> pCtor=pendingType.getDeclaredConstructor(long.class,long.class);
    pCtor.setAccessible(true);
    Object staleReq=pCtor.newInstance(999L,0L);
    Field keyField=pendingType.getDeclaredField("key");
    keyField.setAccessible(true);
    keyField.set(staleReq,"page-2");
    Field reqField=ahead.getClass().getDeclaredField("request");
    reqField.setAccessible(true);
    reqField.set(ahead,staleReq);
    set(surface,"panoramaLastBindOffset",Integer.MIN_VALUE);
    invoke(surface,"bindPanoramaPixels",new Class[]{});draw();
    assertEquals(Color.GREEN,screen.getPixel(300,100));
    Object validReq=pCtor.newInstance(get(surface,"generation"),0L);
    keyField.set(validReq,"page-2");
    reqField.set(ahead,validReq);
    set(surface,"panoramaLastBindOffset",Integer.MIN_VALUE);
    invoke(surface,"bindPanoramaPixels",new Class[]{});draw();
    assertEquals(Color.WHITE,screen.getPixel(300,100));
  }
  @Test public void guardedFrontierReversesAndSurvivesLostAck()throws Exception{
    pager();
    JSONObject data=panorama(false,0,0);
    data.getJSONObject("nativePanorama").put("guardPose",true).put("moreAfter",true);
    submit(data);
    touch(true,ACTION_DOWN,390,100);
    touch(true,ACTION_MOVE,-170,100);draw();
    assertEquals(Color.WHITE,screen.getPixel(399,100));
    touch(false,ACTION_MOVE,-150,100);draw();
    assertEquals(Color.GREEN,screen.getPixel(10,100));
    assertEquals(Color.WHITE,screen.getPixel(21,100));
    touch(false,ACTION_CANCEL,-150,100);flushPosts();
    long lost=payload.getLong("syncSeq");
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(499,TimeUnit.MILLISECONDS);draw();
    assertEquals(Color.WHITE,screen.getPixel(300,100));
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(1,TimeUnit.MILLISECONDS);draw();
    assertEquals(Color.WHITE,screen.getPixel(300,100));
    long retry1=payload.getLong("syncSeq");
    assertTrue(retry1>lost);
    flushPosts();
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(500,TimeUnit.MILLISECONDS);draw();
    assertEquals(Color.WHITE,screen.getPixel(300,100));
    assertTrue(payload.getLong("syncSeq")>retry1);
    submit(data.put("panoramaSyncAck",lost));
    assertEquals(Color.WHITE,screen.getPixel(300,100));
    JSONObject ready=panorama(false,-380,payload.getLong("syncSeq"));
    ready.getJSONObject("nativePanorama").put("guardPose",true).put("moreAfter",true);
    ready.getJSONArray("slots").put(ready.getJSONObject("nativePanorama").getJSONArray("strip").getJSONObject(1));
    JSONObject wrong=new JSONObject(ready.toString());
    wrong.getJSONObject("nativePanorama").getJSONArray("strip").getJSONObject(1).put("url","b");
    submit(wrong);
    assertNotNull(get(surface,"panoramaBase"));
    assertEquals(Color.WHITE,screen.getPixel(300,100));
    submit(ready);
    assertNull(get(surface,"panoramaBase"));
    assertEquals(Color.WHITE,screen.getPixel(300,100));
  }
  @Test public void guardedColdBodyDoesNotAccumulateTravel()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object ahead=cache.remove("a");
    JSONObject data=panorama(false,0,0);
    data.getJSONObject("nativePanorama").put("guardPose",true);
    submit(data);
    touch(true,ACTION_DOWN,390,100);
    touch(true,ACTION_MOVE,70,100);draw();
    cache.put("a",ahead);
    invoke(surface,"refreshPixels",new Class[]{});draw();
    assertEquals(Color.GREEN,screen.getPixel(300,100));
    touch(false,ACTION_MOVE,50,100);draw();
    assertEquals(Color.WHITE,screen.getPixel(390,100));
  }
  @Test public void guardedPureCrossAxisReportsTravelWithoutMainDelta()throws Exception{
    pager();
    JSONObject data=panorama(false,0,0).put("zoom",2);
    data.getJSONObject("nativePanorama").put("guardPose",true).put("minCross",-300).put("maxCross",300);
    submit(data);
    touch(true,ACTION_DOWN,200,400);
    touch(true,ACTION_MOVE,200,220);draw();
    assertEquals(0,payload.getDouble("deltaCssPx"),0);
    assertEquals(-180,payload.getDouble("crossDeltaCssPx"),0);
    assertEquals(Color.BLUE,screen.getPixel(100,200));
  }
  @Test public void guardedVerticalPureCrossAxisReportsTravelWithoutMainDelta()throws Exception{
    pager();
    JSONObject data=panorama(true,0,0).put("zoom",2);
    data.getJSONObject("nativePanorama").put("guardPose",true).put("minCross",-300).put("maxCross",300);
    submit(data);
    touch(true,ACTION_DOWN,300,200);
    touch(true,ACTION_MOVE,100,200);draw();
    assertEquals(0,payload.getDouble("deltaCssPx"),0);
    assertEquals(-200,payload.getDouble("crossDeltaCssPx"),0);
    assertEquals(Color.GREEN,screen.getPixel(180,200));
  }
  @Test public void droppedPanoramaSettleAckExpiresAt500ms()throws Exception{
    pager();submit(panorama(true,0,0));
    assertFalse(touch(true,ACTION_DOWN,100,300));
    assertTrue(touch(true,ACTION_MOVE,100,200));
    touch(false,ACTION_CANCEL,100,200);
    flushPosts();
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(499,TimeUnit.MILLISECONDS);
    assertNotNull(get(surface,"panoramaBase"));
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(1,TimeUnit.MILLISECONDS);
    assertNull(get(surface,"panoramaBase"));
    assertEquals(0,get(surface,"panoramaOffsetPx"));
  }
  @Test public void pulledPanoramaReversesOnFirstPixelAndTapRestartsAckWait()throws Exception{
    pager();submit(panorama(false,0,0));
    assertFalse(touch(true,ACTION_DOWN,100,100));
    assertTrue(touch(true,ACTION_MOVE,190,100));
    assertEquals(0,get(surface,"panoramaOffsetPx"));
    touch(false,ACTION_MOVE,189,100);
    assertEquals(-1,get(surface,"panoramaOffsetPx"));
    assertEquals(0,get(surface,"panoramaBoundary"));
    touch(false,ACTION_CANCEL,189,100);
    assertFalse(touch(true,ACTION_DOWN,150,100));
    assertFalse(touch(true,ACTION_UP,150,100));
    flushPosts();
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(500,TimeUnit.MILLISECONDS);
    assertNull(get(surface,"panoramaBase"));
  }
  @Test public void latePanoramaPixelsAndCoalescedAcksKeepTheHeldPose()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object ahead=cache.remove("a");
    submit(panorama(false,0,0));
    touch(true,ACTION_DOWN,390,100);
    assertTrue(touch(true,ACTION_MOVE,230,100));
    assertTrue(payload.getDouble("velocityCss")<0);
    touch(false,ACTION_MOVE,70,100);
    assertEquals(2,events.size());
    assertEquals(-160,payload.getDouble("deltaCssPx"),0);
    draw();
    assertEquals(Color.RED,screen.getPixel(100,100));
    assertEquals(Color.GREEN,screen.getPixel(300,100));
    assertEquals(-320,get(surface,"panoramaOffsetPx"));
    cache.put("a",ahead);
    invoke(surface,"refreshPixels",new Class[]{});
    draw();
    assertEquals(Color.WHITE,screen.getPixel(200,100));
    Bitmap before=screen.copy(Bitmap.Config.ARGB_8888,false);
    submit(panorama(false,-320,payload.getLong("syncSeq")));
    assertTrue(before.sameAs(screen));
    assertEquals(0,get(surface,"panoramaOffsetPx"));
    time+=150;
    touch(false,ACTION_UP,70,100);
    assertTrue(payload.getBoolean("settling"));
    assertFalse((boolean)get(surface,"panoramaFlinging"));
    assertEquals(0,payload.getDouble("deltaCssPx"),0);
  }
  private static void assertCyan(int pixel){
    // Lossy WebP and JPEG conversion may differ by a few channel values.
    assertTrue(Integer.toHexString(pixel),Color.alpha(pixel)==255&&Color.red(pixel)<8&&Color.green(pixel)>247&&Color.blue(pixel)>247);
  }
  // Controlled late publication, not a decode-speed benchmark. Exercise the
  // production draw path with sampled CBZ entries on three physical canvases.
  @Test public void coldPanoramaCanvasMatrix()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Constructor<?> ctor=cache.get("base").getClass().getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
    ctor.setAccessible(true);
    for(int[] size:new int[][]{{2160,3840},{3840,5760},{4096,6144}}){
      for(Bitmap.CompressFormat format:new Bitmap.CompressFormat[]{Bitmap.CompressFormat.JPEG,Bitmap.CompressFormat.PNG,Bitmap.CompressFormat.WEBP}){
        Bitmap source=Bitmap.createBitmap(size[0],size[1],Bitmap.Config.ARGB_8888);
        source.eraseColor(Color.CYAN);
        java.io.ByteArrayOutputStream cbz=new java.io.ByteArrayOutputStream();
        try(java.util.zip.ZipOutputStream zip=new java.util.zip.ZipOutputStream(cbz)){
          zip.putNextEntry(new java.util.zip.ZipEntry("001."+format.name().toLowerCase(Locale.ROOT)));
          assertTrue(source.compress(format,90,zip));
        }finally{source.recycle();}
        Bitmap body;
        try(java.util.zip.ZipInputStream zip=new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(cbz.toByteArray()))){
          assertNotNull(zip.getNextEntry());
          byte[] bytes=zip.readAllBytes();
          BitmapFactory.Options opts=new BitmapFactory.Options();
          opts.inJustDecodeBounds=true;
          BitmapFactory.decodeByteArray(bytes,0,bytes.length,opts);
          assertEquals(size[0],opts.outWidth);assertEquals(size[1],opts.outHeight);
          opts.inJustDecodeBounds=false;opts.inSampleSize=4;
          body=BitmapFactory.decodeByteArray(bytes,0,bytes.length,opts);
        }
        assertNotNull(body);
        Object page=ctor.newInstance("a",body,size[0],size[1],4,1);
        for(int[] device:new int[][]{{1080,2400,420},{1440,3200,560},{2160,3840,640}}){
          width=device[0];height=device[1];
          surface.layout(0,0,width,height);
          screen.recycle();
          screen=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
          screen.setDensity(device[2]);
          for(int round=0;round<3;round++){
            cache.remove("a");
            JSONObject data=panorama(false,0,0);
            JSONObject cfg=data.getJSONObject("nativePanorama");
            JSONArray first=new JSONArray(new int[]{0,0,width,height});
            data.getJSONArray("slots").getJSONObject(0).put("rect",first);
            data.put("expected",new JSONArray().put(first));
            cfg.put("safeArea",first).put("minDelta",-width);
            cfg.getJSONArray("strip").getJSONObject(0).put("rect",first);
            cfg.getJSONArray("strip").getJSONObject(1).put("rect",new JSONArray(new int[]{width,0,width*2,height}));
            submit(data);
            touch(true,ACTION_DOWN,width*.9f,height*.5f);
            assertTrue(touch(true,ACTION_MOVE,width*.1f,height*.5f));
            draw();
            assertEquals(Color.GREEN,screen.getPixel(width*3/4,height/4));
            assertNotEquals(get(surface,"background"),screen.getPixel(width/2,height/2));
            cache.put("a",page);
            invoke(surface,"refreshPixels",new Class[]{});
            draw();
            assertCyan(screen.getPixel(width/2,height/2));
            touch(false,ACTION_MOVE,width*.6f,height*.5f);
            draw();
            assertEquals(Color.GREEN,screen.getPixel(width/2,height/4));
            assertCyan(screen.getPixel(width*9/10,height/4));
            invoke(surface,"resetSwipe",new Class[]{});
          }
        }
      }
    }
  }
  @Test public void rtlColdEdgeSurvivesRebaseUntilPublication()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object page=cache.remove("a");
    for(int shift:new int[]{0,320}){
      JSONObject data=panorama(false,shift,shift==0?0:payload.getLong("syncSeq"));
      JSONObject cfg=data.getJSONObject("nativePanorama");
      cfg.put("rtl",true).put("minDelta",-shift).put("maxDelta",400-shift);
      cfg.getJSONArray("strip").getJSONObject(1).put("rect",new JSONArray(new int[]{shift-400,0,shift,600}));
      submit(data);
      if(shift==0){
        touch(true,ACTION_DOWN,10,100);
        assertTrue(touch(true,ACTION_MOVE,330,100));
      }
      draw();
      assertEquals(Color.RED,screen.getPixel(100,100));
      assertEquals(Color.GREEN,screen.getPixel(300,100));
    }
    cache.put("a",page);
    invoke(surface,"refreshPixels",new Class[]{});
    draw();
    assertEquals(Color.WHITE,screen.getPixel(100,100));
    assertEquals(Color.RED,screen.getPixel(350,100));
  }
  @Test public void verticalLoadingPlaceholderKeepsRealMarginsAndStopsAtThePageEdge()throws Exception{
    pager();
    JSONObject data=panorama(true,0,0);
    JSONObject config=data.getJSONObject("nativePanorama");
    config.getJSONArray("strip").remove(1);
    JSONArray rect=new JSONArray(new int[]{40,0,360,750});
    config.getJSONArray("strip").getJSONObject(0).put("rect",rect);
    data.getJSONArray("slots").getJSONObject(0).put("rect",rect);
    data.put("expected",new JSONArray().put(rect));
    config.put("missingPages",new JSONArray().put(new JSONArray(new int[]{40,750,360,1500})));
    submit(data);
    touch(true,ACTION_DOWN,200,550);
    assertTrue(touch(true,ACTION_MOVE,200,80));
    drawWhileLocked();
    assertEquals(-150f,(Float)get(surface,"panoramaShown"),0);
    assertEquals(get(surface,"background"),screen.getPixel(10,400));
    assertEquals(Color.BLUE,screen.getPixel(100,590));
    touch(false,ACTION_MOVE,200,500);
    draw();
    assertEquals(-50f,(Float)get(surface,"panoramaShown"),0);
  }
  @Test public void horizontalFlingRetainsPixelsAcrossAnEmptyColdStrip()throws Exception{
    pager();
    submit(panorama(false,0,0));
    touch(true,ACTION_DOWN,350,100);
    assertTrue(touch(true,ACTION_MOVE,230,100));
    touch(false,ACTION_MOVE,160,100);
    draw();
    Bitmap visible=screen.copy(Bitmap.Config.ARGB_8888,false);
    touch(false,ACTION_UP,162,100);
    assertTrue((boolean)get(surface,"panoramaFlinging"));
    JSONObject cold=panorama(false,-190,payload.getLong("syncSeq")).put("slots",new JSONArray());
    cold.getJSONObject("nativePanorama").put("strip",new JSONArray());
    submit(cold);
    for(int i=0;i<8;i++){
      screen.eraseColor(Color.BLACK);
      tick();
      assertTrue("lost the last panorama pixels",visible.sameAs(screen));
    }
    assertTrue(events.size()>1);
    assertNotNull(get(surface,"panoramaBase"));
    submit(panorama(false,0,payload.getLong("syncSeq")));
    draw();
    assertFalse(visible.sameAs(screen));
  }
  @Test public void panoramaNeverStretchesAnAvailablePreview()throws Exception{
    pager();
    ((Map)get(surface,"previewCache")).put("a",((Map)get(surface,"cache")).remove("a"));
    submit(panorama(false,0,0));
    touch(true,ACTION_DOWN,390,100);
    assertTrue(touch(true,ACTION_MOVE,70,100));
    drawWhileLocked();
    assertNotEquals(Color.WHITE,screen.getPixel(200,100));
    assertNull(((Map)get(surface,"cache")).get("a"));
  }
  @Test public void panoramaIgnoresPreviewEdgeAfterFinalAckAndBindsClearBody()throws Exception{
    pager();
    Object page=((Map)get(surface,"cache")).remove("a");
    ((Map)get(surface,"previewCache")).put("a",page);
    submit(panorama(false,0,0));
    touch(true,ACTION_DOWN,390,100);
    assertTrue(touch(true,ACTION_MOVE,70,100));
    touch(false,ACTION_CANCEL,70,100);
    JSONObject partial=panorama(false,-320,payload.getLong("syncSeq"));
    JSONObject edge=partial.getJSONObject("nativePanorama").getJSONArray("strip").getJSONObject(1);
    partial.getJSONArray("expected").put(edge.getJSONArray("rect"));
    submit(partial);
    draw();
    assertNull(get(surface,"panoramaBase"));
    assertEquals(1,slots().size());
    assertEquals(Color.RED,screen.getPixel(35,100));
    assertEquals(Color.GREEN,screen.getPixel(300,100));
    assertNotNull(get(surface,"pendingFrame"));
    ((Map)get(surface,"cache")).put("a",page);
    partial.getJSONArray("slots").put(edge);
    submit(partial);
    assertNull(get(surface,"pendingFrame"));
    assertNull(get(get(surface,"current"),"panoramaUnderlay"));
    assertEquals(2,slots().size());
    assertEquals(Color.WHITE,screen.getPixel(200,100));
  }
  @Test public void horizontalPanoramaFlingReachesBoundAndSettlesOnce()throws Exception{
    pager();
    JSONObject data=panorama(false,0,0);
    data.getJSONObject("nativePanorama").put("minDelta",-245);
    submit(data);
    touch(true,ACTION_DOWN,350,100);
    assertTrue(touch(true,ACTION_MOVE,230,100));
    touch(false,ACTION_MOVE,160,100);
    draw();
    assertEquals(-190,get(surface,"panoramaOffsetPx"));
    assertEquals(Color.WHITE,screen.getPixel(300,100));
    touch(false,ACTION_UP,162,100);
    assertTrue((boolean)get(surface,"panoramaFlinging"));
    for(int i=0;i<20&&(boolean)get(surface,"panoramaFlinging");i++)tick();
    assertFalse((boolean)get(surface,"panoramaFlinging"));
    assertEquals(-245,get(surface,"panoramaOffsetPx"));
    assertTrue(payload.getBoolean("settling"));
    int count=events.size();tick();assertEquals(count,events.size());
  }
  @Test public void interceptedPanoramaReturnsAValidTwoPointerStreamToChild()throws Exception{
    pager();submit(panorama(false,0,0));
    try(org.robolectric.android.controller.ActivityController<android.app.Activity> activity=Robolectric.buildActivity(android.app.Activity.class).setup()){
      LaunchReveal parent=new LaunchReveal(activity.get());
      parent.setSwipeSurface(surface);parent.finish();
      List<Integer> actions=new ArrayList<>();
      android.view.View child=new android.view.View(activity.get());
      child.setOnTouchListener((view,e)->{actions.add(e.getActionMasked());return true;});
      parent.addView(child);parent.layout(0,0,width,height);child.layout(0,0,width,height);
      downTime=time+20;
      for(int action:new int[]{ACTION_DOWN,ACTION_MOVE}){
        MotionEvent e=MotionEvent.obtain(downTime,time+=20,action,action==ACTION_DOWN?300:240,200,0);
        parent.dispatchTouchEvent(e);e.recycle();
      }
      assertTrue(surface.draggingPanorama());
      MotionEvent.PointerProperties[] ids={new MotionEvent.PointerProperties(),new MotionEvent.PointerProperties()};
      MotionEvent.PointerCoords[] coords={new MotionEvent.PointerCoords(),new MotionEvent.PointerCoords()};
      for(int i=0;i<2;i++){ids[i].id=i;coords[i].x=240-i*100;coords[i].y=200;}
      MotionEvent pinch=MotionEvent.obtain(downTime,time+=20,ACTION_POINTER_DOWN|(1<<ACTION_POINTER_INDEX_SHIFT),2,ids,coords,0,0,1,1,0,0,0,0);
      parent.dispatchTouchEvent(pinch);pinch.recycle();
      assertEquals(Arrays.asList(ACTION_DOWN,ACTION_CANCEL,ACTION_DOWN,ACTION_POINTER_DOWN),actions);
      assertFalse(surface.trackingSwipe());
      assertTrue(payload.getBoolean("settling"));
      assertEquals(-60,payload.getDouble("deltaCssPx"),0);
    }
  }
  @Test public void tabletFlingNeverTakesLongerThanSlowRelease()throws Exception{
    pager();
    surface.layout(0,0,2560,600);
    set(surface,"destination",2253);
    android.widget.Scroller scroller=(android.widget.Scroller)get(surface,"scroller");
    set(surface,"releaseVelocity",0f);
    invoke(surface,"startSettle",new Class[]{});
    int slow=scroller.getDuration();
    assertEquals(574,slow);
    for(float speed:new float[]{2000,24000}){
      set(surface,"releaseVelocity",speed);
      invoke(surface,"startSettle",new Class[]{});
      assertTrue(scroller.getDuration()<=slow);
    }
  }
  @Test public void retainedFrameKeepsSwipeUntilExplicitlyDisabled()throws Exception{
    JSONObject data=pager();
    Object held=get(surface,"current"),config=get(held,"swipe");
    assertNotNull(config);
    data.getJSONArray("slots").getJSONObject(0).put("url","missing");
    submit(data);
    assertSame(held,get(surface,"current"));
    assertSame(config,get(held,"swipe"));
    data.remove("nativeSwipe");
    submit(data);
    assertNull(get(held,"swipe"));
  }
  @Test public void pauseCancelsTrackingAndRestoresDrag()throws Exception{
    pager();
    touch(true,ACTION_DOWN,300,200);
    surface.cancelSwipe();
    assertNull(get(surface,"velocity"));
    drag(100);
    surface.cancelSwipe();
    assertNull(get(surface,"swipeBase"));
    assertEquals(0,pose().left,0);
  }
  @Test public void pagerLeavesTapsPinchChromeWebAndVerticalScrollAlone()throws Exception{
    JSONObject data=pager();
    for(int y:new int[]{10,590}){
      assertFalse(touch(true,ACTION_DOWN,300,y));
      assertFalse(touch(true,ACTION_MOVE,100,y));
    }
    for(int action:new int[]{ACTION_UP,ACTION_POINTER_DOWN,ACTION_MOVE}){
      assertFalse(touch(true,ACTION_DOWN,300,200));
      assertFalse(touch(true,action,295,action==ACTION_MOVE?300:200));
      assertFalse(touch(true,ACTION_MOVE,100,200));
    }
    data.getJSONObject("nativeSwipe").getJSONObject("right").put("kind","web");
    submit(data);
    assertFalse(touch(true,ACTION_DOWN,300,200));
    assertFalse(touch(true,ACTION_MOVE,100,200));
    assertEquals(0,pose().left,0);
  }
  @Test public void everyPhysicalDragPositionKeepsBothSpreadsOpaqueAndRigid()throws Exception{
    pager();
    assertFalse(((Paint)get(surface,"pagePaint")).isAntiAlias());
    assertTrue(((Paint)get(surface,"previewPaint")).isAntiAlias());
    drag(0);
    for(int x=0;x<=400;x++){
      assertTrue(touch(false,ACTION_MOVE,300-x-(Float)get(surface,"slopPx"),200));
      assertEquals(-x,get(surface,"swipeOffsetPx"));
      draw();
      for(String field:new String[]{"swipeBase","swipeNeighbour"})for(Object slot:(List<?>)get(get(surface,field),"slots")){
        RectF r=(RectF)get(slot,"rect");
        String url=(String)get(slot,"url");
        int origin=("ab".contains(url)?0:400)-x;
        boolean first="ac".contains(url);
        int shift=(Integer)get(surface,"swipeOffsetPx")+(field.equals("swipeNeighbour")?width:0);
        assertEquals(origin+(first?0:149),r.left+shift,0);
        assertEquals(first?149:251,r.width(),0);
      }
      for(int pixel=0;pixel<400;pixel++)assertEquals(Color.WHITE,screen.getPixel(pixel,100));
    }
  }
  // Robolectric's default ShadowScroller uses linear motion. Exercise Android's
  // actual computeScrollOffset and the production interpolator instead.
  @Implements(android.widget.Scroller.class)
  public static class RealScroller {}
  @Config(shadows={Library.class,RealScroller.class})
  @Test public void reverseLiftJitterKeepsLastMoveAndGlidesForward()throws Exception{
    pager();
    drag(60);
    float x=200-(Float)get(surface,"slopPx");
    assertTrue(touch(false,ACTION_MOVE,x,200));
    int previous=-(Integer)get(surface,"swipeOffsetPx"),reverse=0;
    assertEquals(100,previous);
    assertTrue(touch(false,ACTION_UP,x+10,200));
    assertEquals(-previous,get(surface,"swipeOffsetPx"));
    for(int i=0;i<30&&events.isEmpty();i++){
      tick();
      int position=events.isEmpty()?-(Integer)get(surface,"swipeOffsetPx"):400;
      if(position<previous)reverse++;
      previous=position;
    }
    assertEquals(0,reverse);
    assertEquals(Collections.singletonList("native-swipe-commit"),events);
  }
  @Config(shadows={Library.class,RealScroller.class})
  @Test public void fastFlingAdvancesOnlyOnDrawAndCommitsAfterLanding()throws Exception{
    pager();
    drag(140);
    // Drive the velocity-matched case independently of ShadowVelocityTracker.
    invoke(surface,"releaseTracker",new Class[]{});
    set(surface,"landing",get(get(get(surface,"swipeBase"),"swipe"),"right"));
    set(surface,"destination",-400);
    set(surface,"releaseVelocity",-6000f);
    invoke(surface,"startSettle",new Class[]{});
    android.widget.Scroller scroller=(android.widget.Scroller)get(surface,"scroller");
    assertEquals(240,scroller.getDuration());
    SystemClock.sleep(17);
    assertEquals(-140,get(surface,"swipeOffsetPx"));
    draw();
    int first=-(Integer)get(surface,"swipeOffsetPx")-140;
    assertEquals(260*(1-Math.pow(1-17d/240,5)),first,1);
    SystemClock.sleep(250);
    draw();
    assertEquals(-400,get(surface,"swipeOffsetPx"));
    assertTrue(events.isEmpty());
    flushPosts();
    assertEquals(Collections.singletonList("native-swipe-commit"),events);
    assertEquals("c",get(slots().get(0),"url"));
    assertEquals(0,pose().left,0);
  }
  @Config(shadows={Library.class,RealScroller.class})
  @Test public void glideDeceleratesAndPromotesOnceIgnoringStaleGeometry()throws Exception{
    JSONObject old=pager();
    drag(100);
    assertTrue(touch(false,ACTION_UP,200-(Float)get(surface,"slopPx"),200));
    int previous=100,lastStep=300;
    for(int i=0;i<42&&events.isEmpty();i++){
      tick();
      int position=events.isEmpty()?-(Integer)get(surface,"swipeOffsetPx"):400;
      int step=position-previous;
      assertTrue("step="+step+" after "+lastStep,step>=0&&step<=lastStep+1);
      if(i==0)assertTrue(step>40);
      previous=position;lastStep=step;
    }
    assertEquals(Collections.singletonList("native-swipe-commit"),events);
    assertEquals(4,payload.getInt("token"));
    assertEquals("next",payload.getString("key"));
    assertEquals(1,payload.getLong("session"));
    assertEquals(1,payload.getInt("direction"));
    assertEquals(new HashSet<>(Arrays.asList("c","d")),get(surface,"pinned"));
    Object promoted=get(surface,"current");
    submit(old);
    assertSame(promoted,get(surface,"current"));
    assertEquals("c",get(slots().get(0),"url"));
    assertEquals(0,pose().left,0);
    assertEquals(149,pose().right,0);
    submit(old.put("pageKey","next").put("slots",old.getJSONObject("nativeSwipe").getJSONObject("right").getJSONArray("slots")));
    assertNull(get(surface,"awaitingCommitKey"));
    assertEquals(149,pose().right,0);
  }
  @Test public void canCatchGlideAndCancelOrPullAcrossBookBoundary()throws Exception{
    pager();drag(110);
    touch(false,ACTION_UP,184,200);
    tick();
    int offset=(Integer)get(surface,"swipeOffsetPx");
    assertTrue(offset<-100);
    assertTrue(touch(true,ACTION_DOWN,150,200));
    assertEquals(offset,get(surface,"swipeOffsetPx"));
    touch(false,ACTION_MOVE,180,200);
    assertEquals(offset+30,get(surface,"swipeOffsetPx"));
    touch(false,ACTION_CANCEL,180,200);
    for(int i=0;i<30;i++)tick();
    assertTrue(events.isEmpty());
    assertEquals(0,pose().left,0);
    assertFalse(touch(true,ACTION_DOWN,100,200));
    assertTrue(touch(true,ACTION_MOVE,240,200));
    int edge=(Integer)get(surface,"swipeOffsetPx");
    assertTrue(edge>0&&edge<50);
    touch(false,ACTION_UP,240,200);
    for(int i=0;i<30;i++)tick();
    assertEquals(Collections.singletonList("native-swipe-boundary"),events);
    assertEquals(-1,payload.getInt("direction"));
    assertEquals(0,pose().left,0);
  }
  @Test public void splitNeighbourMovesItsClipWithTheSource()throws Exception{
    JSONObject data=pager();
    JSONObject half=new JSONObject().put("url","c").put("half","R")
      .put("rect",new JSONArray(new int[]{-67,0,67,75})).put("clip",new JSONArray(new int[]{0,0,67,75}));
    data.getJSONObject("nativeSwipe").getJSONObject("right").put("slots",new JSONArray().put(half));
    submit(data);drag(120);
    Object incoming=((List<?>)get(get(surface,"swipeNeighbour"),"slots")).get(0);
    int shift=width+(Integer)get(surface,"swipeOffsetPx");
    assertEquals("R",get(incoming,"half"));
    assertEquals(280,((RectF)get(incoming,"clip")).left+shift,0);
    assertEquals(80,((RectF)get(incoming,"rect")).left+shift,0);
    draw();assertEquals(Color.WHITE,screen.getPixel(399,100));
    touch(false,ACTION_UP,174,200);
    for(int i=0;i<30;i++)tick();
    assertEquals(-200,pose().left,0);
    assertEquals(0,((RectF)get(slots().get(0),"clip")).left,0);
  }
  private void twoPointers(int action,float first,float second){
    MotionEvent.PointerProperties[] ids={new MotionEvent.PointerProperties(),new MotionEvent.PointerProperties()};
    MotionEvent.PointerCoords[] coords={new MotionEvent.PointerCoords(),new MotionEvent.PointerCoords()};
    for(int i=0;i<2;i++){
      ids[i].id=i;
      coords[i].x=i==0?first:second;
      coords[i].y=200;
    }
    int count=2;
    if(action==ACTION_MOVE){
      ids[0]=ids[1];coords[0]=coords[1];
      count=1;
    }
    MotionEvent event=MotionEvent.obtain(downTime,time+=20,action,count,ids,coords,0,0,1,1,0,0,0,0);
    try{assertTrue(surface.onSwipeTouchEvent(event));}finally{event.recycle();}
  }
  @Test public void switchingPointersDuringDragPreservesPoseAndReverseWebClamps()throws Exception{
    JSONObject data=pager();
    data.getJSONObject("nativeSwipe").getJSONObject("left").put("kind","web");
    submit(data);
    drag(100);
    twoPointers(ACTION_POINTER_DOWN|(1<<ACTION_POINTER_INDEX_SHIFT),192,50);
    twoPointers(ACTION_POINTER_UP,192,50);
    assertEquals(-100,get(surface,"swipeOffsetPx"));
    twoPointers(ACTION_MOVE,192,70);
    assertEquals(-80,get(surface,"swipeOffsetPx"));
    twoPointers(ACTION_MOVE,192,210);
    assertEquals(0,get(surface,"swipeOffsetPx"));
    touch(false,ACTION_CANCEL,210,200);
    assertTrue(events.isEmpty());
  }
  @Test public void parentCancelsChildOnlyWhenHorizontalDragWins()throws Exception{
    pager();
    try(org.robolectric.android.controller.ActivityController<android.app.Activity> activity=Robolectric.buildActivity(android.app.Activity.class).setup()){
      LaunchReveal parent=new LaunchReveal(activity.get());
      parent.setSwipeSurface(surface);
      parent.finish();
      List<Integer> childActions=new ArrayList<>();
      android.view.View child=new android.view.View(activity.get());
      child.setOnTouchListener((view,e)->{
        childActions.add(e.getActionMasked());
        view.getParent().requestDisallowInterceptTouchEvent(true);
        return true;
      });
      parent.addView(child);
      parent.layout(0,0,width,height);
      child.layout(0,0,width,height);
      long start=time+20;
      for(int action:new int[]{ACTION_DOWN,ACTION_MOVE,ACTION_MOVE,ACTION_CANCEL}){
        time+=20;
        MotionEvent e=MotionEvent.obtain(start,time,action,280-(time-start),200,0);
        parent.dispatchTouchEvent(e);
        e.recycle();
      }
      assertEquals(Arrays.asList(ACTION_DOWN,ACTION_CANCEL),childActions);
      assertTrue((Integer)get(surface,"swipeOffsetPx")<0);
    }
  }
  private void settle()throws Exception{
    for(int i=0;i<42&&get(surface,"swipeBase")!=null;i++)tick();
    assertNull(get(surface,"swipeBase"));
    assertNull(get(surface,"swipeNeighbour"));
    assertFalse(surface.trackingSwipe());
    assertNotNull(get(get(surface,"current"),"swipe"));
  }
  private void up(int distance)throws Exception{
    assertTrue(touch(false,ACTION_UP,300-distance-Math.signum(distance)*(Float)get(surface,"slopPx"),200));
  }
  @Test public void missingBodyGlidesImmediatelyAndBindsLatePixels()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object missing=cache.remove("d");
    // Hold a foreground decode open until after release.
    ((Set)get(surface,"frameLoads")).add(get(surface,"generation")+":d");
    drag(100);
    assertEquals(Collections.singletonList("native-swipe-prepare"),events);
    assertNull(get(surface,"pendingFrame"));
    up(100);
    assertFalse(((android.widget.Scroller)get(surface,"scroller")).isFinished());
    tick();
    int offset=(Integer)get(surface,"swipeOffsetPx");
    assertTrue(offset<-100);
    assertTrue(touch(true,ACTION_DOWN,200,200));
    assertEquals(offset,get(surface,"swipeOffsetPx"));
    assertTrue(touch(false,ACTION_UP,200,200));
    synchronized(get(surface,"cacheLock")){cache.put("d",missing);}
    invoke(surface,"refreshPixels",new Class[]{});
    Object slot=((List<?>)get(get(surface,"swipeNeighbour"),"slots")).get(1);
    assertSame(get(missing,"bitmap"),get(slot,"drawBitmap"));
    settle();
    assertEquals(Arrays.asList("native-swipe-prepare","native-swipe-commit"),events);
    assertSame(missing,get(slots().get(1),"raster"));
  }
  @Test public void pendingTracksAtEightMillisecondIntervalsAndUpgradesInPlace()throws Exception{
    JSONObject data=pager(),side=data.getJSONObject("nativeSwipe").getJSONObject("right");
    JSONArray incoming=side.getJSONArray("slots");
    side.put("kind","pending").remove("slots");
    submit(data);
    drag(40);
    Object base=get(surface,"swipeBase");
    for(int i=41;i<=140;i++){
      SystemClock.sleep(8);
      assertTrue(touch(false,ACTION_MOVE,300-i-(Float)get(surface,"slopPx"),200));
      draw();
      assertEquals(-i,get(surface,"swipeOffsetPx"));
    }
    assertEquals(Collections.singletonList("native-swipe-prepare"),events);
    assertEquals(4,payload.getInt("token"));
    assertEquals("next",payload.getString("key"));
    side.put("slots",new JSONArray().put(incoming.get(0)));
    submit(data);
    assertEquals(Color.WHITE,screen.getPixel(300,100));
    side.put("kind","native").put("slots",incoming);
    submit(data);
    assertSame(base,get(surface,"swipeBase"));
    assertEquals(-140,get(surface,"swipeOffsetPx"));
    assertEquals(2,((List<?>)get(get(surface,"swipeNeighbour"),"slots")).size());
    up(140);
    settle();
    assertEquals(Arrays.asList("native-swipe-prepare","native-swipe-commit"),events);
  }
  @Test public void pendingCommitDropsPeekKeysBeforeNextSeek()throws Exception{
    JSONObject data=pager();
    data.getJSONObject("nativeSwipe").getJSONObject("right").put("kind","pending").remove("slots");
    submit(data);
    drag(140);
    Set keys=(Set)get(surface,"peekKeys");
    keys.add("next");
    up(140);settle();
    assertEquals("native-swipe-commit",events.get(events.size()-1));
    assertTrue(keys.isEmpty());
  }
  @Test public void emptyPendingLandingPostsFinishThenReconcilesWhenDecoded()throws Exception{
    JSONObject data=pager(),side=data.getJSONObject("nativeSwipe").getJSONObject("right");
    JSONArray incoming=side.getJSONArray("slots");
    side.put("kind","pending").remove("slots");
    submit(data);
    drag(140);
    up(140);
    tick();assertTrue((Integer)get(surface,"swipeOffsetPx")<-140);
    settle();
    assertTrue(slots().isEmpty());
    assertEquals("next",payload.getString("key"));
    assertEquals(1,payload.getLong("commitSeq"));
    submit(data.put("commitAck",1).put("retainedFor","next"));
    assertEquals(0L,get(surface,"awaitingCommitSeq"));
    assertTrue(slots().isEmpty());
    data.remove("retainedFor");
    submit(data.put("pageKey","next").put("slots",incoming));
    assertEquals("c",get(slots().get(0),"url"));
    assertEquals(Color.WHITE,screen.getPixel(200,100));
  }
  @Test public void normalizedAckAndLatestBufferedTimeoutBothRecover()throws Exception{
    JSONObject data=pager();
    drag(130);up(130);settle();
    long seq=payload.getLong("commitSeq");
    submit(data);
    assertSame(data,get(surface,"commitFallbackGeometry"));
    submit(new JSONObject(data.toString()).put("pageKey","normalized").put("commitAck",seq));
    assertEquals(0L,get(surface,"awaitingCommitSeq"));
    assertNull(get(surface,"commitFallbackGeometry"));
    assertEquals("normalized",get(get(get(surface,"current"),"swipe"),"pageKey"));
    drag(130);up(130);settle();
    assertEquals(seq+1,payload.getLong("commitSeq"));
    submit(data);
    submit(new JSONObject(data.toString()).put("pageKey","latest"));
    flushPosts();
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(499,TimeUnit.MILLISECONDS);
    assertEquals(seq+1,get(surface,"awaitingCommitSeq"));
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(1,TimeUnit.MILLISECONDS);
    assertEquals(0L,get(surface,"awaitingCommitSeq"));
    assertNull(get(surface,"awaitingCommitKey"));
    assertEquals("latest",get(get(get(surface,"current"),"swipe"),"pageKey"));
    drag(70);surface.cancelSwipe();
  }
  @Test public void timeoutDefersUntilChainedDragCancelsWithoutAck()throws Exception{
    JSONObject data=pager(),config=data.getJSONObject("nativeSwipe");
    config.put("right2",new JSONObject(config.getJSONObject("right").toString())
      .put("key","third").put("token",6).put("slots",data.getJSONArray("slots")));
    submit(data);
    drag(130);up(130);settle();
    submit(data);
    flushPosts();
    drag(100);
    Object base=get(surface,"swipeBase");
    assertEquals("next",get(get(base,"swipe"),"pageKey"));
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(500,TimeUnit.MILLISECONDS);
    assertSame(data,get(surface,"commitFallbackGeometry"));
    assertSame(base,get(surface,"swipeBase"));
    assertEquals(-100,get(surface,"swipeOffsetPx"));
    flushPosts(); // Attach the 200 ms retry posted by the detached view.
    JSONObject late=new JSONObject(data.toString()).put("pageKey","late");
    submit(late);
    assertSame(base,get(surface,"swipeBase"));
    assertTrue(touch(false,ACTION_MOVE,300-(Float)get(surface,"slopPx"),200));
    assertTrue(touch(false,ACTION_CANCEL,300,200));
    assertNull(get(surface,"swipeBase"));
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(199,TimeUnit.MILLISECONDS);
    assertEquals(1L,get(surface,"awaitingCommitSeq"));
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(1,TimeUnit.MILLISECONDS);
    assertEquals(0L,get(surface,"awaitingCommitSeq"));
    assertNull(get(surface,"commitFallbackGeometry"));
    assertEquals("late",get(get(get(surface,"current"),"swipe"),"pageKey"));
    assertEquals(Collections.singletonList("native-swipe-commit"),events);
  }
  @Config(shadows={Library.class,RealScroller.class})
  @Test public void twentyConsecutiveDoubleTurnsChainCatchReverseAndRecover()throws Exception{
    JSONObject data=pager(),config=data.getJSONObject("nativeSwipe");
    config.put("pageToken",2).put("right2",new JSONObject(config.getJSONObject("right").toString())
      .put("key","third").put("token",6).put("slots",data.getJSONArray("slots")));
    submit(data);
    for(int cycle=0;cycle<5;cycle++){
      drag(120);up(120);
      tick();
      int caught=(int)get(surface,"swipeOffsetPx");
      assertTrue(touch(true,ACTION_DOWN,200,200));
      assertEquals(caught,get(surface,"swipeOffsetPx"));
      touch(false,ACTION_MOVE,190,200);
      assertEquals(caught-10,get(surface,"swipeOffsetPx"));
      touch(false,ACTION_UP,190,200);
      for(int i=0;i<20&&(int)get(surface,"swipeOffsetPx")>-328;i++)tick();
      assertNotNull(get(surface,"swipeBase"));
      drag(130); // Tail catch commits #1 synchronously and starts #2.
      assertEquals(4,payload.getInt("token"));
      up(130);settle();
      assertEquals(6,payload.getInt("token"));
      assertEquals("third",payload.getString("key"));
      for(int token:new int[]{4,2}){
        assertFalse(touch(true,ACTION_DOWN,70,200));
        assertTrue(touch(true,ACTION_MOVE,230,200));
        assertTrue(touch(false,ACTION_UP,230,200));
        settle();
        assertEquals(token,payload.getInt("token"));
        assertEquals(-1,payload.getInt("direction"));
      }
      assertEquals("old",payload.getString("key"));
      assertEquals((cycle+1)*4,payload.getLong("commitSeq"));
      submit(data.put("commitAck",payload.getLong("commitSeq")));
      assertEquals(0L,get(surface,"awaitingCommitSeq"));
      drag(40);
      touch(false,ACTION_MOVE,430,200);
      assertTrue((int)get(surface,"swipeOffsetPx")>0);
      touch(false,ACTION_MOVE,180,200);
      assertTrue((int)get(surface,"swipeOffsetPx")<-100);
      touch(false,ACTION_CANCEL,180,200);settle();
    }
    assertEquals(20,events.size());
    drag(100);surface.cancelSwipe();
    assertNull(get(surface,"swipeBase"));
  }
  @Test public void settlingAndDragDoNotEnterCacheOrDetailPlanning()throws Exception{
    pager();
    Object lock=get(surface,"cacheLock");
    long decodes=(long)get(surface,"tileDecodes"),plans=(long)get(surface,"detailPlansCreated");
    drag(110);
    Object fixed=get(surface,"current");
    for(boolean settling:new boolean[]{false,true}){
      if(settling)up(110);
      CountDownLatch held=new CountDownLatch(1),done=new CountDownLatch(1);
      FutureTask<Boolean> probe=new FutureTask<>(()->{
        synchronized(lock){
          held.countDown();
          return done.await(2,TimeUnit.SECONDS);
        }
      });
      new Thread(probe).start();
      assertTrue(held.await(2,TimeUnit.SECONDS));
      try{
        for(int i=0;i<6;i++){SystemClock.sleep(8);draw();}
      }finally{done.countDown();}
      assertTrue("draw waited on cacheLock (trim/tileBudget)",probe.get());
      assertSame(fixed,get(surface,"current"));
      assertEquals(decodes,get(surface,"tileDecodes"));
      assertEquals(plans,get(surface,"detailPlansCreated"));
    }
    settle();
  }
  @Test public void doublePageSeamsStayOpaqueAcrossThemesAndDirections()throws Exception{
    JSONObject original=pager();
    int[] row=new int[width];
    for(int color:new int[]{0xff292f3a,0xff2e3440,0xffefefed})for(boolean rtl:new boolean[]{false,true}){
      set(surface,"background",color);
      JSONObject data=new JSONObject(original.toString()).put("commitAck",get(surface,"commitSequence"));
      JSONObject config=data.getJSONObject("nativeSwipe");
      if(rtl){
        Object right=config.get("right");
        config.put("right",config.get("left")).put("left",right);
      }
      submit(data);
      int sign=rtl?1:-1;
      float x=200+sign*(Float)get(surface,"slopPx");
      assertFalse(touch(true,ACTION_DOWN,200,200));
      assertTrue(touch(true,ACTION_MOVE,x+sign*10,200));
      for(int i=11;i<=160;i++){
        assertTrue(touch(false,ACTION_MOVE,x+sign*i,200));
        draw();
        screen.getPixels(row,0,width,0,100,width,1);
        for(int pixel:row)assertEquals(Color.WHITE,pixel);
      }
      assertTrue(touch(false,ACTION_UP,x+sign*160,200));
      for(int i=0;i<48&&get(surface,"swipeBase")!=null;i++){
        SystemClock.sleep(8);draw();flushPosts();
        screen.getPixels(row,0,width,0,100,width,1);
        for(int pixel:row)assertEquals(Color.WHITE,pixel);
      }
      assertNull(get(surface,"swipeBase"));
    }
  }
  @Test public void unchangedSidesAndWarmedBodiesSubmitNoPrefetchJobs()throws Exception{
    JSONObject spread=pager();
    Object pdf=invoke(surface,"load",new Class[]{String.class,int.class,int.class,long.class,long.class},"exact.pdf",400,600,0L,-1L);
    ReaderWorkQueue queue=(ReaderWorkQueue)get(surface,"prefetch");
    CountDownLatch held=new CountDownLatch(1),resume=new CountDownLatch(1);
    queue.execute(-10,()->{held.countDown();try{resume.await(5,TimeUnit.SECONDS);}catch(InterruptedException ignored){}});
    assertTrue(held.await(2,TimeUnit.SECONDS));
    try{
      spread.getJSONObject("nativeSwipe").getJSONObject("right").getJSONArray("slots").getJSONObject(0).put("url","exact.pdf");
      submit(spread);
      assertEquals(1,queue.getQueue().size());
      assertEquals(5,get(queue.getQueue().peek(),"priority"));
      for(int i=0;i<12;i++)submit(spread);
      assertEquals(1,queue.getQueue().size());
    }finally{resume.countDown();}
    queue.submit(()->{}).get(3,TimeUnit.SECONDS);
    long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);
    while(!(boolean)get(pdf,"textureWarmRequested")&&System.nanoTime()<end)Thread.sleep(5);
    assertTrue((boolean)get(pdf,"textureWarmRequested"));
    long tasks=queue.getTaskCount();
    for(int i=0;i<12;i++){submit(spread);invoke(surface,"warmFocusedPages",new Class[]{});}
    assertEquals(tasks,queue.getTaskCount());
  }
  @Test public void panoramaDecodesForItsCrossAxisAndUpgradesOnlyOnce()throws Exception{
    start("base");
    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(3840,5495,java.awt.image.BufferedImage.TYPE_BYTE_GRAY),"jpeg",bytes);
    Library.encoded=bytes.toByteArray();
    for(String axis:new String[]{"height","height","width","height"}){
      CompletableFuture<JSONObject> reply=new CompletableFuture<>();
      surface.prepare(new JSONObject().put("session",1).put("url","portrait").put("width",1920).put("height",1080).put("fitAxis",axis),
        (value,error)->{if(error!=null)reply.completeExceptionally(error);else reply.complete(value);});
      JSONObject info=reply.get(8,TimeUnit.SECONDS);
      Object raster=((Map)get(surface,"cache")).get("portrait");
      int sample=Library.bodyReads==1?4:2;
      assertEquals(sample,get(raster,"sample"));
      Bitmap bitmap=(Bitmap)get(raster,"bitmap");
      assertEquals(Library.bodyReads==1?960:1920,bitmap.getWidth());
      assertEquals(Library.bodyReads==1?1374:2748,bitmap.getHeight());
      assertEquals(bitmap.getAllocationByteCount(),info.getLong("decodedBytes"));
      if("width".equals(axis))assertEquals(2,sample);
    }
    assertEquals(2,Library.bodyReads);
  }
  @Test public void nativeTrimReportsOnlyMissingUrlsFromThisSession()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object restored=cache.get("c");
    set(surface,"bytes",5L*400*600*4);
    surface.trimMemory();
    assertTrue(cache.containsKey("a"));assertTrue(cache.containsKey("b"));
    assertFalse(cache.containsKey("c"));assertFalse(cache.containsKey("d"));
    // The next decode may win the race against the UI-thread notification.
    cache.put("c",restored);
    flushPosts();
    assertEquals(Collections.singletonList("native-reader-evict"),events);
    assertEquals(1L,payload.getLong("session"));
    JSONArray lost=payload.getJSONArray("urls");
    Set<String> urls=new HashSet<>();
    for(int i=0;i<lost.length();i++)urls.add(lost.getString(i));
    assertEquals(new HashSet<>(Arrays.asList("base","d")),urls);
  }
  @Test public void fittedBodiesNeedTilesOnlyAfterZoom()throws Exception{
    start("base");
    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(3840,5495,java.awt.image.BufferedImage.TYPE_BYTE_GRAY),"jpeg",bytes);
    Library.encoded=bytes.toByteArray();
    for(int[] size:new int[][]{{1080,2400,1080,1545,1512,2164},{1600,1274,890,1274,1246,1784},{1800,2400,1677,2400,1920,2748}}){
      String url="fit"+size[0];
      CompletableFuture<JSONObject> reply=new CompletableFuture<>();
      surface.prepare(new JSONObject().put("session",1).put("url",url).put("width",size[0]).put("height",size[1]).put("contain",true),
        (value,error)->{if(error!=null)reply.completeExceptionally(error);else reply.complete(value);});
      JSONObject result=reply.get(8,TimeUnit.SECONDS);
      assertEquals(3840,result.getInt("width"));assertEquals(5495,result.getInt("height"));
      assertEquals(4L*size[4]*size[5],result.getLong("decodedBytes"));
      Object raster=((Map)get(surface,"cache")).get(url),slot=slots().get(0);
      set(slot,"raster",raster);set(slot,"url",url);
      RectF rect=(RectF)get(slot,"rect");rect.set(0,0,size[2],size[3]);
      Class<?>[] types={slot.getClass(),RectF.class,long.class};
      RectF clip=new RectF(0,0,width,height);
      assertNull(invoke(surface,"tilePlan",types,slot,clip,32L<<20));
      rect.set(0,0,2*size[2],2*size[3]);
      assertNotNull(invoke(surface,"tilePlan",types,slot,clip,32L<<20));
    }
  }
  @Test public void bothIdleLanesPreloadAndForegroundGetsNextPermit()throws Exception{
    ReaderDecodeGate gate=new ReaderDecodeGate();
    ReaderDecodeGate.Permit first=gate.enter(()->true,()->{}),second=gate.enter(()->true,()->{});
    ExecutorService pool=Executors.newFixedThreadPool(2);
    CountDownLatch waiting=new CountDownLatch(1);
    try{
      Future<ReaderDecodeGate.Permit> visible=pool.submit(()->gate.enter(()->false,waiting::countDown));
      assertTrue(waiting.await(2,TimeUnit.SECONDS));
      Future<ReaderDecodeGate.Permit> background=pool.submit(()->gate.enter(()->true,()->{}));
      first.close();
      try(ReaderDecodeGate.Permit permit=visible.get(2,TimeUnit.SECONDS)){assertFalse(background.isDone());}
      background.get(2,TimeUnit.SECONDS).close();
    }finally{first.close();second.close();pool.shutdownNow();}
  }
  @Test public void containSampleAndRealCacheUpgradeFromPairToSingle()throws Exception{
    start("base");
    Class<?>[] types={int.class,int.class,int.class,int.class,boolean.class};
    for(int[] sample:new int[][]{{540,2400,1,4},{1080,2400,1,2},{1080,2400,0,2},{960,1080,1,2},{1280,1600,1,2}})
      assertEquals(sample[3],invoke(surface,"sampleFor",types,3840,5495,sample[0],sample[1],sample[2]!=0));
    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(3840,5495,java.awt.image.BufferedImage.TYPE_BYTE_BINARY),"png",bytes);
    Library.encoded=bytes.toByteArray();
    Map cache=(Map)get(surface,"cache");
    for(int w:new int[]{540,1080,540}){
      CompletableFuture<JSONObject> reply=new CompletableFuture<>();
      surface.prepare(new JSONObject().put("session",1).put("url","large").put("width",w).put("height",2400).put("contain",true),
        (value,error)->{if(error!=null)reply.completeExceptionally(error);else reply.complete(value);});
      JSONObject info=reply.get(8,TimeUnit.SECONDS);
      assertEquals(Library.bodyReads==1?960:1512,((Bitmap)get(cache.get("large"),"bitmap")).getWidth());
      assertEquals(((Bitmap)get(cache.get("large"),"bitmap")).getAllocationByteCount(),info.getLong("decodedBytes"));
    }
    assertEquals(2,Library.bodyReads);
    assertEquals(3,get(cache.get("large"),"sample"));
  }
  @Test public void pinnedReloadSurvivesSeekBeforeUrlHasWorkKey()throws Exception{
    start("base");
    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(80,120,java.awt.image.BufferedImage.TYPE_BYTE_BINARY),"png",bytes);
    Library.encoded=bytes.toByteArray();
    Library.entered=new CountDownLatch(1);Library.proceed=new CountDownLatch(1);
    submit(frame("new",0,0,false).put("zoom",1));
    assertTrue(Library.entered.await(3,TimeUnit.SECONDS));
    Object work=((Map)get(surface,"pending")).get("new");
    try{
      assertEquals("",get(work,"key"));
      surface.seek(new JSONObject().put("session",1).put("seek",4).put("keep",new JSONArray().put("other")));
      assertEquals(4L,get(work,"seek"));
    }finally{Library.proceed.countDown();}
    ((CompletableFuture)get(work,"future")).get(5,TimeUnit.SECONDS);
    invoke(surface,"commitFrame",new Class[]{});
    assertEquals("new",get(slots().get(0),"url"));
    assertEquals(1,Library.bodyReads);
  }
  @Test public void pendingAckPaintsTheFirstReadyHalfWithoutWaitingForSecond()throws Exception{
    JSONObject data=pager(),side=data.getJSONObject("nativeSwipe").getJSONObject("right");
    JSONArray incoming=side.getJSONArray("slots");
    side.put("kind","pending").remove("slots");
    submit(data);drag(140);up(140);settle();draw();
    assertEquals(get(surface,"background"),screen.getPixel(100,100));
    submit(data.put("commitAck",1).put("retainedFor","next").put("pendingSlots",new JSONArray().put(incoming.get(0))));
    assertEquals(1,slots().size());
    assertEquals("c",get(slots().get(0),"url"));
    assertEquals(Color.WHITE,screen.getPixel(100,100));
    assertEquals(get(surface,"background"),screen.getPixel(300,100));
    submit(data.put("pendingSlots",incoming));
    assertEquals(Color.WHITE,screen.getPixel(300,100));
  }
  @Test public void gesturePeekRunsInForegroundAndLandedMissingBodyUsesPreview()throws Exception{
    pager();
    Object missing=((Map)get(surface,"cache")).remove("d");
    ((Map)get(surface,"previewCache")).put("d",missing);
    Library.entered=new CountDownLatch(1);Library.proceed=new CountDownLatch(1);
    try{
      drag(170);
      assertTrue(Library.entered.await(3,TimeUnit.SECONDS));
      assertTrue(((Set)get(surface,"pinned")).contains("d"));
      assertEquals(1,Library.priorities);
      up(170);settle();draw();
      assertEquals(1,Library.priorities);
      assertNull(get(slots().get(1),"raster"));
      assertEquals(Color.WHITE,screen.getPixel(300,100));
    }finally{Library.proceed.countDown();}
  }
  @Test public void exactFitPdfRoundingSkipsDetailButRealZoomStillPlans()throws Exception{
    JSONObject spread=pager();
    Object pdf=invoke(surface,"load",new Class[]{String.class,int.class,int.class,long.class,long.class},
      "exact.pdf",400,600,0L,-1L);
    assertFalse(((Bitmap)get(pdf,"bitmap")).hasMipMap());
    assertTrue(((Paint)get(surface,"pagePaint")).isFilterBitmap());
    assertFalse((boolean)get(pdf,"textureWarmRequested"));
    spread.getJSONObject("nativeSwipe").getJSONObject("right").getJSONArray("slots").getJSONObject(0).put("url","exact.pdf");
    submit(spread);
    long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
    while(!(boolean)get(pdf,"textureWarmRequested")&&System.nanoTime()<end)Thread.sleep(5);
    assertTrue("adjacent PDF never warmed",(boolean)get(pdf,"textureWarmRequested"));
    JSONObject data=frame("exact.pdf",0,0,false).put("zoom",1);
    JSONArray rect=new JSONArray(new int[]{0,0,400,600});
    data.getJSONArray("slots").getJSONObject(0).put("rect",rect);
    submit(data.put("expected",new JSONArray().put(rect)));
    Object slot=slots().get(0);
    Class<?>[] types={slot.getClass(),RectF.class,long.class};
    RectF clip=new RectF(0,0,width,height);
    assertNull(invoke(surface,"tilePlan",types,slot,clip,32L<<20));
    assertTrue((boolean)get(surface,"lastDrawSharp"));
    ((RectF)get(slot,"rect")).set(0,0,600,900);
    assertNotNull(invoke(surface,"tilePlan",types,slot,clip,32L<<20));
  }
  @Test public void canReverseBeforeAckedSecondBitmapArrives()throws Exception{
    JSONObject data=pager(),config=data.getJSONObject("nativeSwipe");
    ((Map)get(surface,"cache")).remove("d");
    ((Set)get(surface,"frameLoads")).add(get(surface,"generation")+":d");
    drag(150);up(150);settle();
    JSONObject back=new JSONObject().put("kind","native").put("direction",-1).put("key","old")
      .put("token",0).put("slots",data.getJSONArray("slots"));
    config.put("left",back).put("pageToken",4);
    submit(data.put("commitAck",1).put("pageKey","next").put("slots",config.getJSONObject("right").getJSONArray("slots")));
    assertNotNull(get(surface,"pendingFrame"));
    assertFalse(touch(true,ACTION_DOWN,80,200));
    assertTrue(touch(true,ACTION_MOVE,250,200));
    assertEquals("old",get(get(surface,"swipeNeighbourSide"),"key"));
    assertTrue((int)get(surface,"swipeOffsetPx")>140);
    assertTrue(touch(false,ACTION_UP,250,200));
    assertTrue((float)get(surface,"releaseVelocity")>0);
    assertEquals(400,get(surface,"destination"));
    settle();
    assertEquals(events.toString(),"old",payload.getString("key"));
    assertNull(get(surface,"pendingFrame"));
    flushPosts();
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(500,TimeUnit.MILLISECONDS);
    assertEquals(0L,get(surface,"awaitingCommitSeq"));
    assertEquals("a",get(slots().get(0),"url"));
    drag(120);surface.cancelSwipe();
  }
  @Test public void resizeAndOverlayAbortPendingTurn()throws Exception{
    JSONObject data=pager();
    drag(120);
    touch(false,ACTION_UP,174,200);
    surface.layout(0,0,width,height-1);
    assertNull(get(surface,"swipeBase"));
    assertEquals(0,pose().left,0);
    submit(data);
    drag(120);
    data.getJSONObject("nativeSwipe").put("enabled",false);
    submit(data);
    assertFalse(touch(false,ACTION_UP,174,200));
    assertNull(get(surface,"swipeBase"));
    assertTrue(events.isEmpty());
  }
  @Test public void looperCoalescesToLatestWithoutWaitingForVsync()throws Exception{
    start("a");
    try(org.robolectric.android.controller.ActivityController<android.app.Activity> activity=Robolectric.buildActivity(android.app.Activity.class).setup()){
      activity.get().setContentView(surface);
      Shadows.shadowOf(Looper.getMainLooper()).idle();
      surface.layout(0,0,width,height);
      surface.frame(frame("a",-10,0,false));
      surface.frame(frame("a",-20,0,false));
      Shadows.shadowOf(Looper.getMainLooper()).idle();
      assertEquals(1L,get(surface,"coalescedFrames"));
      assertNull(get(surface,"queuedGeometry"));
      assertEquals(-20,pose().left,0);
    }
  }
  @Test public void doublePageSharesOnePhysicalOriginAtFractionalViewportScale()throws Exception{
    String url="https://omi.local/media/archive";start(url);
    // The WebView reports 134 CSS pixels across a 400 px surface. Independent
    // rounding of the second origin would alternate between 149 and 150 px.
    for(int x=-14;x<=28;x++){
      JSONArray a=new JSONArray(new int[]{x,0,x+50,75}),b=new JSONArray(new int[]{x+50,0,x+96,75});
      JSONObject first=new JSONObject().put("url",url).put("rect",a);
      JSONObject second=new JSONObject().put("url",url).put("rect",b).put("joinPrevious",true);
      submit(frame(url,0,0,false).put("viewportWidth",134).put("zoom",1)
        .put("slots",new JSONArray().put(first).put(second)).put("expected",new JSONArray().put(a).put(b)));
      Object current=get(surface,"current");
      RectF left=pose(),right=(RectF)get(((List)get(current,"slots")).get(1),"rect");
      assertEquals(Math.round(x*400f/134),left.left,0);
      assertEquals(149,left.width(),0);
      assertEquals(left.right,right.left,0);
      assertEquals(137,right.width(),0);
      assertNull(get(surface,"pendingFrame"));
      assertEquals(left,((List)get(current,"expected")).get(0));
      assertEquals(right,((List)get(current,"expected")).get(1));
    }
  }
  @Test public void scrubRequiresClearTargetAndReleaseWaitsForCompleteFrame()throws Exception{
    String url="https://omi.local/media/archive";
    start(url);
    submit(frame(url,0,0,true).put("zoom",1));
    Object held=get(surface,"current");
    JSONObject next=frame(url,0,0,true).put("scrubbing",true).put("zoom",1);
    JSONObject slot=next.getJSONArray("slots").getJSONObject(0);
    submit(next);
    assertSame("a fully covered edge is not the requested page",held,get(surface,"current"));
    slot.put("rect",new JSONArray(new int[]{0,0,60,height}));
    submit(next);
    assertSame("edge page displaced the target",held,get(surface,"current"));
    slot.put("target",true);
    submit(next);
    Object partial=get(surface,"current");
    assertNotSame(held,partial);
    assertTrue((boolean)get(partial,"scrubbing"));
    next.put("scrubbing",false);
    submit(next);
    assertSame("release accepted an incomplete frame",partial,get(surface,"current"));
    slot.put("rect",new JSONArray(new int[]{0,0,width,height}));
    submit(next);
    assertNull(get(surface,"pendingFrame"));
    assertFalse((boolean)get(get(surface,"current"),"scrubbing"));
  }
  @Test public void cachedPreviewWaitsForPromotionInSingleAndDoubleFrames()throws Exception{
    String url="https://omi.local/media/archive",other=url+"2";
    start(url);
    Object held=get(surface,"current");
    Map cache=(Map)get(surface,"cache");
    Object clear=cache.get(url);
    Constructor<?> ctor=clear.getClass().getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);ctor.setAccessible(true);
    Object preview=ctor.newInstance(other,Bitmap.createBitmap(8,8,Bitmap.Config.ARGB_8888),1600,2400,200,1);
    Constructor<?> pending=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$PendingRaster").getDeclaredConstructor(long.class,long.class);
    pending.setAccessible(true);set(preview,"request",pending.newInstance(0L,0L));
    CompletableFuture<Object> ready=new CompletableFuture<>();
    set(preview,"preview",true);set(preview,"promoting",true);set(preview,"clearFuture",ready);
    cache.put(other,preview);
    Object request=invoke(surface,"requestRaster",new Class[]{String.class,int.class,int.class,long.class,long.class,String.class,boolean.class,boolean.class},
        other,width,height,0L,0L,"",true,false);
    assertSame(ready,request);
    JSONObject next=frame(other,0,0,false).put("zoom",1);
    submit(next);
    assertSame(held,get(surface,"current"));
    next.getJSONArray("slots").put(frame(url,0,0,false).getJSONArray("slots").get(0));
    submit(next);
    assertSame(held,get(surface,"current"));
    Object full=ctor.newInstance(other,get(clear,"bitmap"),1600,2400,4,1);
    synchronized(get(surface,"cacheLock")){cache.put(other,full);}
    ready.complete(full);
    invoke(surface,"commitFrame",new Class[]{});
    assertNotSame(held,get(surface,"current"));
    assertNull(get(surface,"pendingFrame"));
    for(Object body:(List)get(get(surface,"current"),"slots"))assertFalse((boolean)get(get(body,"raster"),"preview"));
  }
  @Test public void cancelledReloadCanRetryButCorruptionHoldsTheLastClearFrame()throws Exception{
    String url="https://omi.local/media/archive",missing=url+"2";
    start(url);
    try(org.robolectric.android.controller.ActivityController<android.app.Activity> activity=
        Robolectric.buildActivity(android.app.Activity.class).setup()){
      activity.get().setContentView(surface);
      Object held=get(surface,"current");
      Library.cancelNext=true;
      JSONObject next=frame(missing,0,0,false).put("zoom",1);
      submit(next);
      Set failures=(Set)get(surface,"failedFrameLoads");
      long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
      while(!failures.contains(missing)&&System.nanoTime()<end){
        Thread.sleep(10);
        Shadows.shadowOf(Looper.getMainLooper()).idle();
      }
      assertTrue(failures.contains(missing));
      assertEquals("cancelled work should be retried once",2,Library.bodyReads);
      submit(next);
      assertSame(held,get(surface,"current"));
      assertTrue("corrupt body must not loop",((Set)get(surface,"frameLoads")).isEmpty());
      submit(frame(url,0,0,false).put("zoom",1));
      assertTrue("leaving the page should allow a later retry",failures.isEmpty());
    }
  }
  @Test public void evictedLargeBodySkipsThumbnailProbe()throws Exception{
    start("https://omi.local/media/archive");
    String url="https://omi.local/media/evicted";
    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(4001,4000,java.awt.image.BufferedImage.TYPE_BYTE_BINARY),"png",bytes);
    Library.encoded=bytes.toByteArray();
    submit(frame(url,0,0,false).put("zoom",1));
    ReaderWorkQueue queue=(ReaderWorkQueue)get(surface,"foreground");
    CountDownLatch finished=new CountDownLatch(queue.getCorePoolSize());
    for(int i=0;i<queue.getCorePoolSize();i++)queue.execute(10,()->{
      finished.countDown();
      try{finished.await(8,TimeUnit.SECONDS);}catch(InterruptedException e){Thread.currentThread().interrupt();}
    });
    assertTrue(finished.await(8,TimeUnit.SECONDS));
    invoke(surface,"commitFrame",new Class[]{});
    assertEquals(0,Library.previewReads);
    assertNull(get(surface,"pendingFrame"));
    Object body=get(((List)get(get(surface,"current"),"slots")).get(0),"raster");
    assertEquals(url,get(body,"url"));
    assertFalse((boolean)get(body,"preview"));
  }
  void follows(String url,boolean panorama)throws Exception{
    start(url);
    float maxX=width*2f,maxY=width*4.5f-height;
    for(float[] fraction:new float[][]{{.85f,.85f},{.1f,.1f},{.8f,.8f},{.1f,.85f},{.85f,.1f},{.1f,.1f}}){
      float x=Math.round(-maxX*fraction[0]),y=Math.round(-maxY*fraction[1]);
      apply(url,x,y,panorama);RectF p=pose();assertEquals("decoder froze horizontal pan",x,p.left,0);assertEquals("decoder froze vertical pan",y,p.top,0);
      assertEquals("displayed pixels did not follow the finger",expectedCenter(x,y),screen.getPixel(width/2,height/2));
    }
    RectF held=pose();for(int i=0;i<3;i++)completeDetail();assertEquals("detail completion moved the held image",held,pose());assertTrue("settled detail never became sharp",(Boolean)get(surface,"lastDrawSharp"));
    JSONObject stats=surface.stats();assertTrue(stats.getLong("tileBytes")<=stats.getLong("tileBudget"));assertTrue(stats.getLong("bitmapBytes")+stats.getLong("tileBytes")<=stats.getLong("budget"));
  }
  @Test public void archiveOrdinaryFollowsWhileDecoderBlocked()throws Exception{follows("https://omi.local/media/archive",false);}
  @Test public void archivePanoramaFollowsWhileDecoderBlocked()throws Exception{follows("https://omi.local/media/archive",true);}
  @Test public void pdfOrdinaryFollowsWhileDecoderBlocked()throws Exception{follows("https://omi.local/media/pdf",false);}
  @Test public void pdfPanoramaFollowsWhileDecoderBlocked()throws Exception{follows("https://omi.local/media/pdf",true);}
  @Test public void tabletArchiveOrdinaryFollowsWhileDecoderBlocked()throws Exception{width=1000;height=750;follows("https://omi.local/media/archive",false);}
  @Test public void tabletArchivePanoramaFollowsWhileDecoderBlocked()throws Exception{width=1000;height=750;follows("https://omi.local/media/archive",true);}
  @Test public void tabletPdfOrdinaryFollowsWhileDecoderBlocked()throws Exception{width=1000;height=750;follows("https://omi.local/media/pdf",false);}
  @Test public void tabletPdfPanoramaFollowsWhileDecoderBlocked()throws Exception{width=1000;height=750;follows("https://omi.local/media/pdf",true);}
  @Test public void queuedGeometryWinsOverOlderCompletion()throws Exception{
    String url="https://omi.local/media/archive";start(url);Object held=get(surface,"current");apply(url,-600,-900,false);Object obsolete=get(surface,"pendingFrame");if(obsolete==null)obsolete=get(surface,"current");set(surface,"current",held);set(surface,"pendingFrame",obsolete);set(surface,"queuedGeometry",frame(url,-100,-100,false));completeDetail();assertSame("stale completion was published",held,get(surface,"current"));set(surface,"queuedGeometry",null);apply(url,-100,-100,false);assertEquals(-100,pose().left,0);
  }
  @Test public void missingPageBodyDoesNotReplaceVisiblePage()throws Exception{
    start("https://omi.local/media/archive");Object held=get(surface,"current");int pixel=screen.getPixel(width/2,height/2);apply("https://omi.local/media/not-decoded",-400,-600,false);assertSame("missing page replaced decoded pixels",held,get(surface,"current"));assertEquals(pixel,screen.getPixel(width/2,height/2));
  }
  @Test public void splitHalvesClipPixelsAndShareOneDecodedSource()throws Exception{
    String url="https://omi.local/media/archive";start(url);
    for(String half:new String[]{"L","R"}){
      float x=half.equals("L")?100:-100;
      JSONArray rect=new JSONArray(new float[]{x,0,x+400,600}),clip=new JSONArray(new int[]{100,0,300,600});
      JSONObject next=frame(url,0,0,false);next.put("zoom",1).put("expected",new JSONArray().put(clip));
      next.getJSONArray("slots").getJSONObject(0).put("rect",rect).put("clip",clip).put("half",half);
      invoke(surface,"applyFrame",new Class[]{JSONObject.class},next);draw();
      assertEquals("wrong physical half",half.equals("L")?Color.RED:Color.GREEN,screen.getPixel(150,150));
      assertEquals("lower half pixels lost",half.equals("L")?Color.BLUE:Color.YELLOW,screen.getPixel(150,450));
      assertEquals("split painted outside its clip",(int)get(surface,"background"),screen.getPixel(350,150));
      assertEquals("halves duplicated decoded image cache",1,((Map)get(surface,"cache")).size());
    }
    JSONObject full=frame(url,0,0,false);JSONArray rect=new JSONArray(new int[]{0,0,400,600});
    full.put("zoom",1).put("expected",new JSONArray().put(rect));full.getJSONArray("slots").getJSONObject(0).put("rect",rect);
    invoke(surface,"applyFrame",new Class[]{JSONObject.class},full);draw();
    assertEquals("old split clip leaked into full page",Color.RED,screen.getPixel(50,150));
    assertEquals(Color.GREEN,screen.getPixel(350,150));
  }
  @Test public void preparedBodyBudgetIgnoresTransientTileBytes()throws Exception{
    start("base");
    set(surface,"tileBytes",40L*1024*1024);
    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(400,600,java.awt.image.BufferedImage.TYPE_BYTE_GRAY),"png",bytes);
    Library.encoded=bytes.toByteArray();
    CompletableFuture<JSONObject> reply=new CompletableFuture<>();
    surface.prepare(new JSONObject().put("session",1).put("url","budgetCheck").put("width",400).put("height",600).put("contain",true),
      (value,error)->{if(error!=null)reply.completeExceptionally(error);else reply.complete(value);});
    JSONObject info=reply.get(8,TimeUnit.SECONDS);
    assertEquals((100L<<20)-(6L<<20),info.getLong("nativeCacheLimitBytes"));
  }
  @Test public void landscapeSpreadInDoublePairDecodesAtFullWidthOnFirstPass()throws Exception{
    start("base");
    surface.layout(0,0,1080,2400);
    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(5495,3840,java.awt.image.BufferedImage.TYPE_BYTE_BINARY),"png",bytes);
    Library.encoded=bytes.toByteArray();
    Map cache=(Map)get(surface,"cache");
    for(int w:new int[]{540,1080}){
      CompletableFuture<JSONObject> reply=new CompletableFuture<>();
      surface.prepare(new JSONObject().put("session",1).put("url","spread").put("width",w).put("height",2400).put("contain",true),
        (value,error)->{if(error!=null)reply.completeExceptionally(error);else reply.complete(value);});
      reply.get(8,TimeUnit.SECONDS);
    }
    assertEquals(1,Library.bodyReads);
    assertTrue(((Bitmap)get(cache.get("spread"),"bitmap")).getWidth()>=1080);
  }
  @Test public void draggingMissingBodyUsesPreviewCacheImmediately()throws Exception{
    pager();
    Object missing=((Map)get(surface,"cache")).remove("d");
    ((Map)get(surface,"previewCache")).put("d",missing);
    Library.entered=new CountDownLatch(1);Library.proceed=new CountDownLatch(1);
    try{
      drag(170);
      assertTrue(Library.entered.await(3,TimeUnit.SECONDS));
      draw();
      Object neighbour=get(surface,"swipeNeighbour");
      assertNotNull(neighbour);
      List<?> neighbourSlots=(List<?>)get(neighbour,"slots");
      assertNull(get(neighbourSlots.get(1),"raster"));
      assertNotNull(get(neighbourSlots.get(1),"drawBitmap"));
      assertEquals(Color.WHITE,screen.getPixel(300,100));
    }finally{Library.proceed.countDown();}
  }
  @Test public void reloadBodyUsesContainForSingleFitWindowPage()throws Exception{
    start("base");
    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(800,2000,java.awt.image.BufferedImage.TYPE_BYTE_BINARY),"png",bytes);
    Library.encoded=bytes.toByteArray();
    String url="https://omi.local/media/evictedSingle";
    JSONObject next=frame(url,0,0,false).put("zoom",1);
    JSONArray rect=new JSONArray(new int[]{80,0,320,600});
    next.getJSONArray("slots").getJSONObject(0).put("rect",rect);
    next.put("expected",new JSONArray().put(rect));
    submit(next);
    Map cache=(Map)get(surface,"cache");
    long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
    while(!cache.containsKey(url)&&System.nanoTime()<end){
      Thread.sleep(10);
      Shadows.shadowOf(Looper.getMainLooper()).idle();
    }
    assertTrue(cache.containsKey(url));
    Bitmap loaded=(Bitmap)get(cache.get(url),"bitmap");
    assertTrue("Expected contain-fitted supersampled body height <= 1050, got "+loaded.getHeight(),loaded.getHeight()<=1050);
  }
  @Test public void zoomedPanoramaDragAndFlingMovesBothAxesLockFreeAndRebasesCleanly()throws Exception{
    start("base");
    double[] sentMain={0},sentCross={0};
    surface.setSwipeListener((name,data)->{
      events.add(name);payload=data;
      if("native-panorama-sync".equals(name)&&!data.optBoolean("motionOnly")){
        sentMain[0]+=data.optDouble("deltaCssPx",0);
        sentCross[0]+=data.optDouble("crossDeltaCssPx",0);
      }
    });
    JSONObject data=panorama(true,0,0).put("zoom",2.5);
    JSONArray rect=new JSONArray(new int[]{-200,-300,600,900});
    JSONArray strip=data.getJSONObject("nativePanorama").getJSONArray("strip");
    strip.getJSONObject(0).put("rect",rect);
    data.put("slots",new JSONArray().put(new JSONObject().put("url","base").put("rect",rect).put("alpha",1)))
      .put("expected",new JSONArray().put(rect));
    data.getJSONObject("nativePanorama").put("minCross",-200).put("maxCross",200);
    submit(data);
    assertFalse(touch(true,ACTION_DOWN,200,400));
    assertTrue(touch(true,ACTION_MOVE,120,260));
    assertEquals(-140,get(surface,"panoramaOffsetPx"));
    assertEquals(-80,get(surface,"panoramaCrossOffsetPx"));
    drawWhileLocked();
    assertTrue(touch(false,ACTION_MOVE,80,180));
    touch(false,ACTION_UP,80,180);
    assertTrue((boolean)get(surface,"panoramaFlinging"));
    int dragY=(int)get(surface,"panoramaOffsetPx"),dragX=(int)get(surface,"panoramaCrossOffsetPx");
    SystemClock.sleep(16);
    drawWhileLocked();
    assertTrue((int)get(surface,"panoramaOffsetPx")<dragY);
    assertTrue((int)get(surface,"panoramaCrossOffsetPx")<dragX);
    invoke(surface,"settlePanorama",new Class[]{});
    assertEquals("native-panorama-sync",events.get(events.size()-1));
    assertTrue(payload.getBoolean("settling"));
    int settledMain=(int)Math.round(sentMain[0]),settledCross=(int)Math.round(sentCross[0]);
    assertEquals(get(surface,"panoramaOffsetPx"),settledMain);
    assertEquals(get(surface,"panoramaCrossOffsetPx"),settledCross);
    JSONObject rebased=panorama(true,settledMain,payload.getLong("syncSeq")).put("zoom",2.5);
    JSONArray rRect=new JSONArray(new int[]{-200+settledCross,-300+settledMain,600+settledCross,900+settledMain});
    rebased.getJSONObject("nativePanorama").put("minCross",-200-settledCross).put("maxCross",200-settledCross)
      .getJSONArray("strip").getJSONObject(0).put("rect",rRect);
    rebased.put("slots",new JSONArray().put(new JSONObject().put("url","base").put("rect",rRect).put("alpha",1)))
      .put("expected",new JSONArray().put(rRect));
    submit(rebased);
    assertNull(get(surface,"panoramaBase"));
    assertEquals(0,get(surface,"panoramaCrossOffsetPx"));
  }
  @Test public void zoomPanDrawsLockFreeWithBoundTilesAndAvoidsMidMotionSync()throws Exception{
    start("base");
    surface.setSwipeListener((name,data)->{events.add(name);payload=data;});
    JSONObject config=new JSONObject().put("anchorKey","book").put("enabled",true)
      .put("safeArea",new JSONArray(new int[]{0,0,width,height}))
      .put("minDx",-200).put("maxDx",200).put("minDy",-300).put("maxDy",300);
    submit(frame("base",-width,-(width*4.5f-height)/2,false).put("nativeZoomPan",config));
    completeDetail();
    assertFalse(touch(true,ACTION_DOWN,200,300));
    assertTrue(touch(true,ACTION_MOVE,140,220));
    assertTrue(surface.draggingZoomPan());
    assertTrue(events.isEmpty());
    drawWhileLocked();
    touch(false,ACTION_MOVE,100,160);
    touch(false,ACTION_UP,100,160);
    assertTrue((boolean)get(surface,"zoomPanFlinging"));
    double beforePos=(double)get(surface,"zoomPanPosX");
    set(surface,"zoomPanPrevVsyncNanos",SystemClock.elapsedRealtimeNanos()+1_000_000_000L);
    drawWhileLocked();
    assertEquals(beforePos,(double)get(surface,"zoomPanPosX"),0.0001);
    set(surface,"zoomPanPrevVsyncNanos",SystemClock.elapsedRealtimeNanos());
    SystemClock.sleep(16);
    drawWhileLocked();
    assertTrue((double)get(surface,"zoomPanPosX")<beforePos);
    invoke(surface,"settleZoomPan",new Class[]{});
    assertEquals("native-zoom-pan-sync",events.get(events.size()-1));
    assertTrue(payload.getBoolean("settling"));
  }
  @Test public void finalGuardAcceptsSubTwoCssPxRounding()throws Exception{
    pager();
    JSONObject data=panorama(false,0,0);
    data.getJSONObject("nativePanorama").put("guardPose",true).put("moreAfter",true);
    submit(data);
    touch(true,ACTION_DOWN,390,100);
    touch(true,ACTION_MOVE,290,100);draw();
    touch(false,ACTION_CANCEL,290,100);flushPosts();
    long seq=payload.getLong("syncSeq");
    int offset=(int)get(surface,"panoramaOffsetPx");
    JSONObject settled=panorama(false,offset+1,seq);
    settled.getJSONObject("nativePanorama").put("guardPose",true).put("moreAfter",true);
    submit(settled);
    assertNull("finalGuard rejected a 1px rounding difference",get(surface,"panoramaBase"));
  }
  @Test public void panoramaSettleTimeoutPreservesDisplayedPose()throws Exception{
    pager();submit(panorama(true,0,0));
    Object initial=get(surface,"current");
    assertFalse(touch(true,ACTION_DOWN,100,300));
    assertTrue(touch(true,ACTION_MOVE,100,200));draw();
    touch(false,ACTION_CANCEL,100,200);flushPosts();
    Shadows.shadowOf(Looper.getMainLooper()).idleFor(500,TimeUnit.MILLISECONDS);
    assertNull(get(surface,"panoramaBase"));
    assertNotSame("timeout reverted to stale pre-swipe current frame",initial,get(surface,"current"));
    assertFalse(((List<?>)get(get(surface,"current"),"slots")).isEmpty());
  }
  @Test public void emptyPanoramaFrameUpdatesConfigWhileRetainingPixels()throws Exception{
    pager();submit(panorama(false,0,0));
    Object cur=get(surface,"current");
    Object origCfg=get(cur,"panoramaConfig");
    List<?> originalSlots=new ArrayList<>((List<?>)get(cur,"slots"));
    JSONObject empty=panorama(false,-200,0);
    empty.put("slots",new JSONArray());
    submit(empty);
    assertSame(cur,get(surface,"current"));
    assertEquals(originalSlots,get(cur,"slots"));
    assertNotSame("empty frame must update drag geometry",origCfg,get(cur,"panoramaConfig"));
    Object pendingCfg=get(cur,"panoramaConfig");
    JSONObject moved=panorama(false,-300,0);
    moved.getJSONArray("slots").getJSONObject(0).put("url","missing-body");
    submit(moved);
    assertSame("uncommitted pending frame overwrote current panoramaConfig",pendingCfg,get(cur,"panoramaConfig"));
  }
  @Test public void refreshPixelsClearsColdInBandWhenPublished()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object ahead=cache.remove("a");
    JSONObject data=panorama(false,0,0);
    data.getJSONObject("nativePanorama").put("guardPose",true).put("preparedMotion",true);
    submit(data);
    touch(true,ACTION_DOWN,390,100);
    touch(true,ACTION_MOVE,70,100);draw();
    Object base=get(surface,"panoramaBase");
    Object cfg=get(base,"panoramaConfig");
    assertTrue((boolean)get(cfg,"coldInBand"));
    cache.put("a",ahead);
    invoke(surface,"refreshPixels",new Class[]{ahead.getClass()},ahead);
    assertFalse("publishing the missing body did not clear coldInBand",(boolean)get(cfg,"coldInBand"));
  }
  @Test public void guardedFlingPreservesVelocityAcrossTemporaryColdHoldAndCoastsOnPublish()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object ahead=cache.remove("a");
    JSONObject data=panorama(false,0,0);
    data.getJSONObject("nativePanorama").put("guardPose",true).put("moreAfter",true);
    submit(data);
    touch(true,ACTION_DOWN,390,100);
    touch(true,ACTION_MOVE,230,100);
    touch(false,ACTION_MOVE,80,100);draw();
    int clamped=(int)get(surface,"panoramaOffsetPx");
    touch(false,ACTION_UP,80,100);
    assertTrue("fling should stay active while clamped", (boolean)get(surface,"panoramaFlinging"));
    SystemClock.sleep(16);
    drawWhileLocked();
    assertTrue("fling should keep momentum across cold clamp", (boolean)get(surface,"panoramaFlinging"));
    assertTrue("panoramaSpeed was zeroed during temporary clamp", (double)get(surface,"panoramaSpeed")<0);
    cache.put("a",ahead);
    invoke(surface,"refreshPixels",new Class[]{ahead.getClass()},ahead);
    SystemClock.sleep(16);
    drawWhileLocked();
    SystemClock.sleep(16);
    drawWhileLocked();
    assertTrue("fling failed to coast after body published", (int)get(surface,"panoramaOffsetPx")<clamped);
  }
  @Test public void preparedMotionWithColdInBandStillTriggersBindOnFirstMove()throws Exception{
    pager();
    ((Map)get(surface,"cache")).remove("a");
    JSONObject data=panorama(false,0,0);
    data.getJSONObject("nativePanorama").put("guardPose",true).put("preparedMotion",true);
    submit(data);
    Object curCfg=get(get(surface,"current"),"panoramaConfig");
    assertTrue((boolean)get(curCfg,"coldInBand"));
    touch(true,ACTION_DOWN,390,100);
    assertTrue(touch(true,ACTION_MOVE,340,100));
    assertEquals("coldInBand preparedMotion skipped bind trigger",Integer.MIN_VALUE,(int)get(surface,"panoramaLastBindOffset"));
  }
  @Test public void fastFlingProactivelySyncsBeforeReachingFrontMin()throws Exception{
    pager();
    JSONObject data=panorama(false,0,0);
    data.getJSONObject("nativePanorama").put("guardPose",true).put("moreAfter",true).put("minDelta",-2000);
    submit(data);
    touch(true,ACTION_DOWN,350,100);
    assertTrue(touch(true,ACTION_MOVE,300,100));
    Object cfg=get(get(surface,"panoramaBase"),"panoramaConfig");
    set(surface,"panoramaFlinging",true);
    set(surface,"panoramaSpeed",-1.5d);
    set(surface,"panoramaTau",500d);
    set(surface,"panoramaOffsetPx",-50);
    boolean hasRunway=(boolean)invoke(surface,"panoramaHasRunway",new Class[]{cfg.getClass()},cfg);
    assertFalse("expected proactive sync before fast fling reaches frontMin",hasRunway);
  }
  @Test public void slowDragAbsorbsCapacitiveMicroJitterWithoutCreepAndReversesCleanly()throws Exception{
    pager();
    submit(panorama(false,0,0));
    touch(true,ACTION_DOWN,350,100);
    assertTrue(touch(true,ACTION_MOVE,300,100));
    assertEquals(-50,(int)get(surface,"panoramaOffsetPx"));
    touch(false,ACTION_MOVE,301.5f,100);
    assertEquals(-50,(int)get(surface,"panoramaOffsetPx"));
    touch(false,ACTION_MOVE,300.0f,100);
    assertEquals(-50,(int)get(surface,"panoramaOffsetPx"));
    touch(false,ACTION_MOVE,301.2f,100);
    assertEquals(-50,(int)get(surface,"panoramaOffsetPx"));
    touch(false,ACTION_MOVE,300.0f,100);
    assertEquals(-50,(int)get(surface,"panoramaOffsetPx"));
    touch(false,ACTION_MOVE,297.0f,100);
    assertEquals(-53,(int)get(surface,"panoramaOffsetPx"));
    touch(false,ACTION_MOVE,317.0f,100);
    assertEquals(-33,(int)get(surface,"panoramaOffsetPx"));
  }
  @Test public void panoramaDecelerationTailTapersSmoothlyAndStopsAtCutoff()throws Exception{
    pager();
    JSONObject data=panorama(false,0,0).put("viewportWidth",200);
    data.getJSONObject("nativePanorama").put("allowColdScroll",true).put("minDelta",-10000).put("maxDelta",10000);
    submit(data);
    touch(true,ACTION_DOWN,350,100);
    assertTrue(touch(true,ACTION_MOVE,290,100));
    Object config=get(get(surface,"panoramaBase"),"panoramaConfig");
    double factor=((Number)get(config,"factor")).doubleValue(),tau=620.0;
    set(surface,"panoramaDragging",false);set(surface,"panoramaFlinging",true);set(surface,"panoramaTau",tau);
    double prevBraking=Double.POSITIVE_INFINITY;
    for(double speed:new double[]{0.8,0.45,0.449,0.30,0.20,0.10,0.022}){
      double position=-100.25,velocity=-speed*factor;
      set(surface,"panoramaPosition",position);set(surface,"panoramaOffsetPx",-100);
      set(surface,"panoramaSpeed",velocity);set(surface,"panoramaCrossSpeed",0d);
      set(surface,"panoramaPrevVsyncNanos",SystemClock.elapsedRealtimeNanos());
      SystemClock.sleep(16);draw();
      double after=(double)get(surface,"panoramaSpeed");
      double braking=Math.abs(after-velocity);
      assertTrue("tail braking must decrease monotonically at speed="+speed+": "+braking+" >= "+prevBraking,braking<prevBraking);
      prevBraking=braking;
      if(speed>=0.45){
        assertEquals("fast glide keeps the full tau",velocity*Math.exp(-16/tau),after,1e-9);
      }else{
        assertTrue("tail must decay faster than full tau",Math.abs(after)<Math.abs(velocity*Math.exp(-16/tau)));
      }
      // Exact exponential integration preserves distance as tau tapers too.
      double u=Math.min(1,speed/0.45),blend=2.0*u-u*u,effective=220+(tau-220)*blend;
      assertEquals(position+velocity*effective*(1-Math.exp(-16/effective)),(double)get(surface,"panoramaPosition"),1e-7);
      assertEquals(tau,(double)get(surface,"panoramaTau"),0);
      assertEquals((float)(double)get(surface,"panoramaPosition"),(float)get(surface,"panoramaShown"),1e-4f);
    }
    set(surface,"panoramaSpeed",-0.019*factor);set(surface,"panoramaCrossSpeed",0d);
    set(surface,"panoramaPrevVsyncNanos",SystemClock.elapsedRealtimeNanos());
    SystemClock.sleep(16);draw();flushPosts();
    assertFalse("sub-cutoff tail must settle",(boolean)get(surface,"panoramaFlinging"));
  }

  @Test public void panoramaTextureWarmthCoversTwentyFourBodiesWithoutExpandingOrdinaryRank()throws Exception{
    pager();
    assertEquals(2,((ReaderWorkQueue)get(surface,"previewWork")).getCorePoolSize());
    assertEquals(2,((ReaderWorkQueue)get(surface,"previewWork")).getMaximumPoolSize());
    Object template=((Map)get(surface,"cache")).get("base");
    Constructor<?> rasterCtor=template.getClass().getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
    rasterCtor.setAccessible(true);
    Bitmap bitmap=Bitmap.createBitmap(8,12,Bitmap.Config.ARGB_8888);
    Object raster=rasterCtor.newInstance("distant-body",bitmap,8,12,1,1);
    Class<?> requestType=Class.forName(NativeReaderSurface.class.getName()+"$PendingRaster");
    Constructor<?> requestCtor=requestType.getDeclaredConstructor(long.class,long.class);requestCtor.setAccessible(true);
    Object request=requestCtor.newInstance((long)get(surface,"generation"),-1L);
    set(request,"key","distant-key");set(raster,"request",request);
    Map ranks=(Map)get(surface,"workingKeys");
    ((Set)get(surface,"focusedKeys")).add("current-key");
    try{
      for(int rank:new int[]{2,3,23}){
        ranks.put("distant-key",rank);set(raster,"textureWarmRequested",false);
        invoke(surface,"prepareRasterTexture",new Class[]{raster.getClass()},raster);
        assertEquals("ordinary body rank "+rank,rank<3,(boolean)get(raster,"textureWarmRequested"));
      }
      submit(panorama(true,0,0));
      for(int rank:new int[]{3,22,23,24}){
        ranks.put("distant-key",rank);set(raster,"textureWarmRequested",false);
        invoke(surface,"prepareRasterTexture",new Class[]{raster.getClass()},raster);
        assertEquals("panorama body rank "+rank,rank<24,(boolean)get(raster,"textureWarmRequested"));
      }
      ranks.put("distant-key",1);set(raster,"textureWarmRequested",false);
      set(request,"generation",(long)get(surface,"generation")+1);
      invoke(surface,"prepareRasterTexture",new Class[]{raster.getClass()},raster);
      assertFalse("stale body must not upload",(boolean)get(raster,"textureWarmRequested"));
    }finally{bitmap.recycle();}
  }

  @Test public void panoramaBodyDecodeCompletesWhileTextureWorkerIsBusy()throws Exception{
    start("base");
    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(400,600,java.awt.image.BufferedImage.TYPE_BYTE_GRAY),"jpeg",bytes);
    Library.encoded=bytes.toByteArray();
    ExecutorService textures=(ExecutorService)get(surface,"textureWarm");
    CountDownLatch entered=new CountDownLatch(1),resume=new CountDownLatch(1);
    textures.execute(()->{entered.countDown();try{resume.await(8,TimeUnit.SECONDS);}catch(InterruptedException ignored){Thread.currentThread().interrupt();}});
    assertTrue(entered.await(2,TimeUnit.SECONDS));
    try{
      CompletableFuture<JSONObject> reply=new CompletableFuture<>();
      surface.prepare(new JSONObject().put("session",1).put("url","async-panorama").put("width",400).put("height",600).put("fitAxis","width"),
        (value,error)->{if(error!=null)reply.completeExceptionally(error);else reply.complete(value);});
      reply.get(5,TimeUnit.SECONDS);
      Object raster=((Map)get(surface,"cache")).get("async-panorama");
      assertNotNull(raster);
      assertFalse("texture upload ran on the decode lane",(boolean)get(raster,"textureWarmRequested"));
      resume.countDown();textures.submit(()->{}).get(3,TimeUnit.SECONDS);
      assertTrue((boolean)get(raster,"textureWarmRequested"));
    }finally{resume.countDown();}
  }

  @Test public void panoramaDragAndFlingDrawIntegerPixelGridWhileKeepingSubpixelPosition()throws Exception{
    pager();
    submit(panorama(false,0,0));
    touch(true,ACTION_DOWN,350,100);
    assertTrue(touch(true,ACTION_MOVE,299.6f,100));
    draw();
    assertEquals(-50.4f,(float)get(surface,"panoramaShown"),0.001f);
    assertEquals(-50.4,(double)get(surface,"panoramaPosition"),0.001);
    set(surface,"panoramaDragging",false);
    set(surface,"panoramaFlinging",true);
    set(surface,"panoramaSpeed",0d);
    draw();
    assertEquals(-50.4f,(float)get(surface,"panoramaShown"),0.001f);
    assertEquals(-50.4,(double)get(surface,"panoramaPosition"),0.001);
    invoke(surface,"settlePanorama",new Class[]{});
    draw();
    assertEquals(-50.0f,(float)get(surface,"panoramaShown"),0.001f);
  }
  @Test public void keyedPanoramaRebaseMatchesByWorkKeyWithoutEmptyUrlCollision()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object ahead=cache.remove("a");
    JSONObject data=panorama(true,0,0);
    JSONObject cfg=data.getJSONObject("nativePanorama").put("keyedBodies",true);
    JSONArray strip=cfg.getJSONArray("strip");
    strip.getJSONObject(0).put("workKey","page-0");
    strip.getJSONObject(1).put("url","").put("workKey","page-1");
    strip.put(new JSONObject().put("url","").put("workKey","page-2").put("rect",new JSONArray(new int[]{0,1200,400,1800})));
    submit(data);
    touch(true,ACTION_DOWN,200,480);
    assertTrue(touch(true,ACTION_MOVE,200,260));
    int moved=(int)get(surface,"panoramaOffsetPx");
    assertEquals(-220,moved);
    long seq=payload.getLong("syncSeq");
    Map keys=(Map)get(surface,"pageKeys");
    cache.put("a",ahead);
    keys.put("a","page-1");
    invoke(surface,"refreshPixels",new Class[]{ahead.getClass()},ahead);
    draw();
    assertEquals(Color.WHITE,screen.getPixel(200,450));
    // Send a rebased keyed strip where both page-1 and page-2 still have url="".
    JSONObject next=panorama(true,moved,seq);
    JSONObject nextCfg=next.getJSONObject("nativePanorama").put("keyedBodies",true);
    JSONArray nextStrip=nextCfg.getJSONArray("strip");
    nextStrip.getJSONObject(0).put("workKey","page-0");
    nextStrip.getJSONObject(1).put("url","").put("workKey","page-1");
    nextStrip.put(new JSONObject().put("url","").put("workKey","page-2").put("rect",new JSONArray(new int[]{0,1200+moved,400,1800+moved})));
    submit(next);
    assertEquals(0,get(surface,"panoramaOffsetPx"));
    Object base=get(surface,"panoramaBase");
    Object baseCfg=get(base,"panoramaConfig");
    List<?> slots=(List<?>)get(get(baseCfg,"strip"),"slots");
    assertNotNull("page-1 should keep its bound raster on keyed rebase",get(slots.get(1),"raster"));
    assertNull("page-2 must not steal page-1 raster via empty url key",get(slots.get(2),"raster"));
    assertEquals(Color.WHITE,screen.getPixel(200,450));
  }
  @Test public void highSpeedFlingStacksMomentumUsesExtendedTauAndGlidesOverColdSlot()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    cache.remove("a");
    JSONObject data=panorama(false,0,0);
    JSONObject cfg=data.getJSONObject("nativePanorama").put("guardPose",true).put("moreAfter",true).put("minDelta",-1600);
    cfg.getJSONArray("strip").put(new JSONObject().put("url","b").put("rect",new JSONArray(new int[]{800,0,1200,600})));
    submit(data);
    events.clear();
    touch(true,ACTION_DOWN,390,100);
    assertTrue(touch(true,ACTION_MOVE,250,100));
    touch(false,ACTION_MOVE,110,100);
    touch(false,ACTION_UP,110,100);
    assertTrue((boolean)get(surface,"panoramaFlinging"));
    assertTrue((boolean)get(surface,"panoramaFastGlide"));
    double firstSpeed=(double)get(surface,"panoramaSpeed");
    double firstTau=(double)get(surface,"panoramaTau");
    assertTrue("expected fast flick speed > 4, got "+firstSpeed,Math.abs(firstSpeed)>4.0);
    assertTrue("expected extended tau > 620, got "+firstTau,firstTau>620.0);
    assertTrue("expected proactive intentCssPx at ACTION_UP",events.contains("native-panorama-sync")&&payload.optBoolean("motionOnly")&&payload.optDouble("intentCssPx",0)<0);
    SystemClock.sleep(16);
    drawWhileLocked();
    assertTrue("fast glide should move past cold slot instead of freezing at 0",(int)get(surface,"panoramaOffsetPx")<0);
    assertTrue("expected placeholder glide state",(boolean)get(surface,"panoramaGlided"));
    List<?> fbSlots=(List<?>)get(get(surface,"panoramaFallback"),"slots");
    for(Object s:fbSlots)assertNotNull("fallback must only hold real bitmaps",get(s,"drawBitmap"));
    // Catch and flick again in same direction -> stacks velocity above single-flick speed.
    assertTrue(touch(true,ACTION_DOWN,390,100));
    touch(false,ACTION_MOVE,250,100);
    touch(false,ACTION_MOVE,110,100);
    touch(false,ACTION_UP,110,100);
    double stackedSpeed=(double)get(surface,"panoramaSpeed");
    assertTrue("expected stacked speed "+stackedSpeed+" faster than single "+firstSpeed,Math.abs(stackedSpeed)>Math.abs(firstSpeed));
    SystemClock.sleep(16);
    drawWhileLocked();
    assertTrue("stacked fling should move past cold slot",(int)get(surface,"panoramaOffsetPx")<-50);
    // Catch and reverse (staying inside maxDelta=0) -> clears caught momentum instead of adding it back.
    assertTrue(touch(true,ACTION_DOWN,100,100));
    touch(false,ACTION_MOVE,140,100);
    touch(false,ACTION_UP,140,100);
    assertTrue("reverse flick should have positive speed",(double)get(surface,"panoramaSpeed")>0);
    // Catch and hold motionless -> stops cleanly with zero carry-over.
    assertTrue(touch(true,ACTION_DOWN,200,100));
    time+=160;
    touch(false,ACTION_UP,200,100);
    assertFalse((boolean)get(surface,"panoramaFlinging"));
    assertEquals(0d,(double)get(surface,"panoramaSpeed"),0.0001);
  }
  @Test public void keyedWarmExtraPrewarmsUpcomingTextureByWorkKey()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Map keys=(Map)get(surface,"pageKeys");
    Object upcoming=cache.get("b");
    set(upcoming,"textureWarmRequested",false);
    keys.put("b","page-3");
    JSONObject data=panorama(true,0,0);
    JSONArray strip=data.getJSONObject("nativePanorama").put("keyedBodies",true).getJSONArray("strip");
    strip.put(new JSONObject().put("url","").put("workKey","page-3").put("rect",new JSONArray(new int[]{0,1800,400,2400})));
    submit(data);
    set(surface,"panoramaBase",get(surface,"current"));
    set(surface,"panoramaLastDelta",-20f);
    set(surface,"panoramaOffsetPx",0);
    invoke(surface,"bindPanoramaPixels",new Class[]{});
    assertTrue("expected warmExtra keyed slot to trigger texture prewarm",(boolean)get(upcoming,"textureWarmRequested"));
    Object baseCfg=get(get(surface,"panoramaBase"),"panoramaConfig");
    List<?> slots=(List<?>)get(get(baseCfg,"strip"),"slots");
    assertEquals("warmExtra must not mutate slot url","",get(slots.get(2),"url"));
  }
  @Test public void panoramaLargeImageDecodesAtOneToOneWithoutMipmapAndPreservesOrdinarySupersample()throws Exception{
    start("base");
    set(surface,"budget",200L*1024*1024);
    surface.layout(0,0,1080,2400);
    // Test A: 2500x3600 JPEG in panorama (fitAxis="width") drops to sample=2 (1250x1800) with no mipmap.
    java.io.ByteArrayOutputStream bigA=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(2500,3600,java.awt.image.BufferedImage.TYPE_BYTE_GRAY),"jpeg",bigA);
    Library.encoded=bigA.toByteArray();
    CompletableFuture<JSONObject> replyA=new CompletableFuture<>();
    surface.prepare(new JSONObject().put("session",1).put("url","pano2500").put("width",1080).put("height",2400).put("fitAxis","width"),
      (value,error)->{if(error!=null)replyA.completeExceptionally(error);else replyA.complete(value);});
    replyA.get(8,TimeUnit.SECONDS);
    Object rasterA=((Map)get(surface,"cache")).get("pano2500");
    Bitmap bmpA=(Bitmap)get(rasterA,"bitmap");
    assertEquals(2,get(rasterA,"sample"));
    assertEquals(1250,bmpA.getWidth());
    assertEquals(1800,bmpA.getHeight());
    assertFalse("expected 1:1 panorama bitmap to skip mipmap",bmpA.hasMipMap());

    // Test B: 2000x3000 JPEG in panorama fits cleanly to 1080x1620 via exactBody with no mipmap.
    java.io.ByteArrayOutputStream bigB=new java.io.ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(2000,3000,java.awt.image.BufferedImage.TYPE_BYTE_GRAY),"jpeg",bigB);
    Library.encoded=bigB.toByteArray();
    CompletableFuture<JSONObject> replyB=new CompletableFuture<>();
    surface.prepare(new JSONObject().put("session",1).put("url","pano2000").put("width",1080).put("height",2400).put("fitAxis","width"),
      (value,error)->{if(error!=null)replyB.completeExceptionally(error);else replyB.complete(value);});
    replyB.get(8,TimeUnit.SECONDS);
    Bitmap bmpB=(Bitmap)get(((Map)get(surface,"cache")).get("pano2000"),"bitmap");
    assertEquals(1080,bmpB.getWidth());
    assertEquals(1620,bmpB.getHeight());
    assertFalse("expected fitted 1:1 panorama bitmap to skip mipmap",bmpB.hasMipMap());

    // Test C: ordinary single-page mode (contain=true, no fitAxis) preserves 1.4x supersampling and mipmap.
    CompletableFuture<JSONObject> replyC=new CompletableFuture<>();
    surface.prepare(new JSONObject().put("session",1).put("url","single2000").put("width",1080).put("height",2400).put("contain",true),
      (value,error)->{if(error!=null)replyC.completeExceptionally(error);else replyC.complete(value);});
    replyC.get(8,TimeUnit.SECONDS);
    Bitmap bmpC=(Bitmap)get(((Map)get(surface,"cache")).get("single2000"),"bitmap");
    assertTrue("expected ordinary single-page width >= 1500, got "+bmpC.getWidth(),bmpC.getWidth()>=1500);
    assertTrue("expected ordinary single-page bitmap to retain mipmap",bmpC.hasMipMap());
  }
  @Test public void allowColdScrollKeepsSyncingAndPreservesDragAfterColdSettle()throws Exception{
    pager();
    ((Map)get(surface,"cache")).remove("a");
    JSONObject data=panorama(false,0,0);
    data.getJSONObject("nativePanorama").put("guardPose",true).put("allowColdScroll",true).put("moreAfter",true);
    submit(data);
    touch(true,ACTION_DOWN,350,100);
    assertTrue(touch(true,ACTION_MOVE,-130,100));
    draw();
    Object config=get(get(surface,"panoramaBase"),"panoramaConfig");
    assertFalse("cold slots must request real viewport syncs",(boolean)invoke(surface,"panoramaHasRunway",new Class[]{config.getClass()},config));
    set(surface,"lastSyncTime",SystemClock.uptimeMillis()-40);
    invoke(surface,"syncPanorama",new Class[]{boolean.class},false);
    assertFalse(payload.optBoolean("motionOnly"));
    assertTrue("cold sync lost its actual travel",payload.getDouble("deltaCssPx")<0);
    int offset=(int)get(surface,"panoramaOffsetPx");
    touch(false,ACTION_CANCEL,-130,100);
    ((List<?>)get(get(surface,"panoramaFallback"),"slots")).clear();
    JSONObject landed=panorama(false,offset,payload.getLong("syncSeq")).put("slots",new JSONArray());
    landed.getJSONObject("nativePanorama").put("guardPose",true).put("allowColdScroll",true).put("moreAfter",true);
    submit(landed);
    assertNull("cold final ACK must settle immediately",get(surface,"panoramaBase"));
    Object current=get(surface,"current");
    assertTrue(((List<?>)get(current,"slots")).isEmpty());
    assertTrue((boolean)invoke(surface,"panoramaEnabled",new Class[]{current.getClass()},current));
    draw();
    assertFalse(touch(true,ACTION_DOWN,300,100));
    assertTrue("next drag must work without the settle timeout",touch(true,ACTION_MOVE,260,100));
  }
  @Test public void panoramaDiagonalThumbDragInterceptsWhileSteepCrossCancels()throws Exception{
    pager();
    float slop=(float)get(surface,"slopPx"),density=(float)get(surface,"density");
    for(boolean vertical:new boolean[]{false,true}){
      invoke(surface,"resetPanorama",new Class[]{});
      submit(panorama(vertical,0,0));
      assertFalse(touch(true,ACTION_DOWN,200,200));
      assertFalse(touch(true,ACTION_MOVE,vertical?200-slop*1.1f:199,vertical?199:200-slop*1.1f));
      assertTrue("a small thumb arc must remain a candidate",(boolean)get(surface,"panoramaCandidate"));
      assertTrue(touch(true,ACTION_MOVE,200-slop*1.2f,200-slop*1.2f));
      assertTrue((boolean)get(surface,"panoramaDragging"));
      invoke(surface,"resetPanorama",new Class[]{});
      submit(panorama(vertical,0,0));
      assertFalse(touch(true,ACTION_DOWN,200,200));
      float cross=Math.max(24f*density,slop*2.5f)+1;
      assertFalse(touch(true,ACTION_MOVE,vertical?200-cross:199,vertical?199:200-cross));
      assertFalse("a steep perpendicular swipe must cancel",(boolean)get(surface,"panoramaCandidate"));
      assertFalse(touch(true,ACTION_MOVE,100,100));
    }
  }
  @Test public void emptyPanoramaFallbackAndFirstFrameKeepDragConfig()throws Exception{
    pager();
    set(surface,"current",null);
    JSONObject empty=panorama(false,0,0).put("slots",new JSONArray());
    submit(empty);
    Object current=get(surface,"current"),config=get(current,"panoramaConfig");
    assertTrue((boolean)invoke(surface,"panoramaEnabled",new Class[]{current.getClass()},current));
    set(surface,"panoramaBase",current);
    invoke(surface,"promotePanoramaFallback",new Class[]{});
    assertSame(config,get(get(surface,"current"),"panoramaConfig"));
    set(surface,"current",null);
    invoke(surface,"promotePanoramaFallback",new Class[]{});
    assertSame(config,get(get(surface,"current"),"panoramaConfig"));
    draw();
  }
  @Test public void keyedPanoramaPromotesVisibleAndDirectionalAheadWithoutDomRoundTrip()throws Exception{
    pager();
    JSONObject data=panorama(false,0,0);
    JSONArray strip=data.getJSONObject("nativePanorama").put("keyedBodies",true).getJSONArray("strip");
    strip.getJSONObject(0).put("workKey","page-0");
    strip.getJSONObject(1).put("workKey","page-1");
    for(int i=2;i<6;i++)strip.put(new JSONObject().put("url","").put("workKey","page-"+i)
      .put("rect",new JSONArray(new int[]{i*400,0,(i+1)*400,600})));
    submit(data);
    set(surface,"panoramaBase",get(surface,"current"));
    set(surface,"panoramaLastDelta",-20f);
    set(surface,"panoramaOffsetPx",-650);
    invoke(surface,"bindPanoramaPixels",new Class[]{});
    assertEquals(new HashSet<>(Arrays.asList("page-1","page-2")),get(surface,"visibleKeys"));
    assertEquals(new HashSet<>(Arrays.asList("page-1","page-2","page-3","page-4","page-5")),get(surface,"focusedKeys"));
    set(surface,"panoramaLastDelta",20f);
    invoke(surface,"bindPanoramaPixels",new Class[]{});
    assertEquals(new HashSet<>(Arrays.asList("page-0","page-1","page-2")),get(surface,"focusedKeys"));
  }
  @Test public void keyedPublishedBodyBindsAnEmptyUrlWhileWaitingForSettlement()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    Object ahead=cache.remove("a");
    JSONObject data=panorama(false,0,0);
    JSONArray strip=data.getJSONObject("nativePanorama").put("keyedBodies",true).getJSONArray("strip");
    strip.getJSONObject(0).put("workKey","page-0");
    strip.getJSONObject(1).put("url","").put("workKey","page-1");
    submit(data);
    set(surface,"panoramaBase",get(surface,"current"));
    set(surface,"panoramaOffsetPx",-220);
    set(surface,"panoramaLastDelta",-20f);
    invoke(surface,"bindPanoramaPixels",new Class[]{});
    Object config=get(get(surface,"panoramaBase"),"panoramaConfig");
    assertTrue((boolean)get(config,"coldInBand"));
    Class<?> requestType=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$PendingRaster");
    Constructor<?> ctor=requestType.getDeclaredConstructor(long.class,long.class);ctor.setAccessible(true);
    Object request=ctor.newInstance((long)get(surface,"generation"),0L);
    set(request,"key","page-1");set(ahead,"request",request);
    cache.put("a",ahead);
    // The work key is available before the URL registration reaches the DOM.
    invoke(surface,"refreshPixels",new Class[]{ahead.getClass()},ahead);
    Object slot=((List<?>)get(get(config,"strip"),"slots")).get(1);
    assertEquals("a",get(slot,"url"));
    assertSame(ahead,get(slot,"raster"));
    assertNotNull(get(slot,"drawBitmap"));
    assertFalse((boolean)get(config,"coldInBand"));
    draw();assertEquals(Color.WHITE,screen.getPixel(300,100));
  }
  @Test public void allowColdScrollDragsAndDeceleratesPastColdSlotWithoutAirWall()throws Exception{
    pager();
    Map cache=(Map)get(surface,"cache");
    cache.remove("a");
    JSONObject data=panorama(false,0,0);
    JSONObject cfg=data.getJSONObject("nativePanorama")
      .put("guardPose",true).put("allowColdScroll",true).put("moreAfter",true).put("minDelta",-1600);
    cfg.getJSONArray("strip").put(new JSONObject().put("url","b").put("rect",new JSONArray(new int[]{800,0,1200,600})));
    submit(data);
    // 1. Slow drag past 0 directly across the cold slot without an air-wall stop.
    touch(true,ACTION_DOWN,350,100);
    assertTrue(touch(true,ACTION_MOVE,270,100));
    draw();
    int afterDrag=(int)get(surface,"panoramaOffsetPx");
    assertTrue("drag should pass cold slot past 0, got "+afterDrag,afterDrag<0);
    assertEquals((float)(double)get(surface,"panoramaPosition"),(float)get(surface,"panoramaShown"),0.001f);
    assertTrue("expected placeholder glide state during cold drag",(boolean)get(surface,"panoramaGlided"));
    List<?> fbSlots=(List<?>)get(get(surface,"panoramaFallback"),"slots");
    for(Object s:fbSlots)assertNotNull("fallback must only hold real bitmaps",get(s,"drawBitmap"));
    // 2. Medium fling (speed < 4.5) keeps gliding across the cold slot.
    set(surface,"panoramaDragging",false);
    set(surface,"panoramaFlinging",true);
    set(surface,"panoramaFastGlide",false);
    set(surface,"panoramaSpeed",-2.5d);
    set(surface,"panoramaTau",480d);
    set(surface,"panoramaPrevVsyncNanos",SystemClock.elapsedRealtimeNanos()-16_000_000L);
    drawWhileLocked();
    int afterMedium=(int)get(surface,"panoramaOffsetPx");
    assertTrue("medium fling should coast past "+afterDrag+", got "+afterMedium,afterMedium<afterDrag);
    assertEquals((float)(double)get(surface,"panoramaPosition"),(float)get(surface,"panoramaShown"),0.001f);
    // 3. Slowing deceleration (< 1.5) continues coasting without snapping into a cold-slot stop.
    set(surface,"panoramaFastGlide",false);
    set(surface,"panoramaSpeed",-0.8d);
    set(surface,"panoramaPrevVsyncNanos",SystemClock.elapsedRealtimeNanos()-16_000_000L);
    drawWhileLocked();
    int afterSlow=(int)get(surface,"panoramaOffsetPx");
    assertTrue("decelerating fling should coast past "+afterMedium+", got "+afterSlow,afterSlow<afterMedium);
    assertEquals((float)(double)get(surface,"panoramaPosition"),(float)get(surface,"panoramaShown"),0.001f);
    List<?> fbSlotsAfter=(List<?>)get(get(surface,"panoramaFallback"),"slots");
    for(Object s:fbSlotsAfter)assertNotNull("fallback must only hold real bitmaps after fling",get(s,"drawBitmap"));
  }
  @Test public void foregroundGraceClearsOnDrawAndOffscreenPrefetchSkipsInvalidate()throws Exception{
    start("base");
    ReaderDecodeGate gate=(ReaderDecodeGate)get(surface,"bodyDecodes");
    gate.setForegroundGraceMs(500);
    AtomicBoolean entered=new AtomicBoolean();
    CountDownLatch done=new CountDownLatch(1);
    Thread waiter=new Thread(()->{
      try(ReaderDecodeGate.Permit p=gate.enter(()->true,()->{})){entered.set(true);done.countDown();}
      catch(IOException error){throw new RuntimeException(error);}
    });
    waiter.start();
    assertFalse("speculative decode should wait during grace window",done.await(40,TimeUnit.MILLISECONDS));
    draw();
    assertTrue("onDraw should clear foreground grace immediately",done.await(1,TimeUnit.SECONDS));
    waiter.join();
    assertTrue(entered.get());

    // Calling refreshPixels with an offscreen raster must not invalidate the surface,
    // while a raster matching current's slot URL (e.g. preview-to-full promotion) must invalidate.
    Class<?> rasterClass=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Raster");
    java.lang.reflect.Constructor<?> ctor=rasterClass.getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
    ctor.setAccessible(true);
    Bitmap bmp=Bitmap.createBitmap(16,16,Bitmap.Config.ARGB_8888);
    Object offscreen=ctor.newInstance("offscreen-prefetch",bmp,16,16,1,1);
    Shadows.shadowOf(surface).clearWasInvalidated();
    invoke(surface,"refreshPixels",new Class[]{rasterClass},offscreen);
    assertFalse("offscreen prefetch must not invalidate surface",Shadows.shadowOf(surface).wasInvalidated());
    Object currentMatch=ctor.newInstance("base",bmp,16,16,1,1);
    Shadows.shadowOf(surface).clearWasInvalidated();
    invoke(surface,"refreshPixels",new Class[]{rasterClass},currentMatch);
    assertTrue("current slot promotion must invalidate surface",Shadows.shadowOf(surface).wasInvalidated());
    bmp.recycle();

    // LocalLibrary.BodyPriority wakes awaiting preview callers promptly when cancelled.
    Class<?> bpClass=Class.forName("io.github.lorcinv.omicomic.LocalLibrary$BodyPriority");
    java.lang.reflect.Constructor<?> bpCtor=bpClass.getDeclaredConstructor();
    bpCtor.setAccessible(true);
    Object bodyPriority=bpCtor.newInstance();
    java.io.Closeable hold=(java.io.Closeable)invoke(bodyPriority,"enter",new Class[]{});
    AtomicBoolean cancelledFlag=new AtomicBoolean();
    CountDownLatch waitFinished=new CountDownLatch(1);
    boolean[] waitResult={true};
    Thread previewThread=new Thread(()->{
      try{
        waitResult[0]=(boolean)invoke(bodyPriority,"awaitIdle",new Class[]{java.util.function.BooleanSupplier.class},(java.util.function.BooleanSupplier)cancelledFlag::get);
        waitFinished.countDown();
      }catch(Exception error){throw new RuntimeException(error);}
    });
    previewThread.start();
    assertFalse(waitFinished.await(30,TimeUnit.MILLISECONDS));
    cancelledFlag.set(true);
    invoke(bodyPriority,"wake",new Class[]{});
    assertTrue("wake must unblock awaiting previews",waitFinished.await(1,TimeUnit.SECONDS));
    assertFalse("cancelled preview must return false",waitResult[0]);
    previewThread.join();
    hold.close();
  }

  @Test public void deepZoomUsesWholeOriginalAndFallbackTilesStaySafe()throws Exception{
    start("base");
    // 1. At zoom=2f (double-tap, <= 2.05f), tileBudget stays capped at 48 MiB, uses <= 0.25f region apron, and onDraw does not prepareAhead.
    ((Map<?,?>)get(surface,"plannedDetails")).clear();
    Map<String,Object> presentations=(Map<String,Object>)get(surface,"tilePresentations");
    presentations.clear();
    synchronized(get(surface,"cacheLock")){
      ((Map<?,?>)get(surface,"tiles")).clear();
      set(surface,"tileBytes",0L);
    }
    set(surface,"budget",160L*1024*1024);
    JSONArray z2Rect=new JSONArray(new float[]{-200,-300,600,900});
    JSONObject z2Frame=new JSONObject().put("session",1).put("viewportWidth",width)
      .put("clip",new JSONArray(new int[]{0,0,width,height})).put("zoom",2).put("panorama",false)
      .put("slots",new JSONArray().put(new JSONObject().put("url","base").put("rect",z2Rect).put("alpha",1)))
      .put("expected",new JSONArray().put(z2Rect));
    submit(z2Frame);
    assertEquals(48L*1024*1024,(long)invoke(surface,"tileBudget",new Class[]{}));
    Object z2Plan=((Map<?,?>)get(surface,"plannedDetails")).get("base");
    assertNotNull(z2Plan);
    assertFalse("zoom=2f must stay on region tiles",(boolean)get(z2Plan,"wholePage"));
    Rect z2Area=((List<Rect>)get(z2Plan,"regions")).get(0);
    assertTrue("zoom=2f must keep 0.25f margin cap instead of 0.50f (top="+z2Area.top+")",z2Area.top>0);
    completeDetail();
    long z2PlansBefore=(long)get(surface,"detailPlansCreated");
    Object z2Slot=((List<?>)get(get(surface,"current"),"slots")).get(0);
    ((RectF)get(z2Slot,"rect")).offset(-90f,-130f);
    draw();
    assertEquals("onDraw at zoom=2f must not trigger speculative prepareAhead",z2PlansBefore,(long)get(surface,"detailPlansCreated"));
    assertNull("shown.previous must remain null at zoom=2f",get(presentations.get("base"),"previous"));

    // 2. At zoom=3f (> 2.05f), archive image uses a single wholePage original plan and reuses it across pan & zoom-down without new decodes.
    ((Map<?,?>)get(surface,"plannedDetails")).clear();
    presentations.clear();
    JSONObject zpConfig=new JSONObject().put("anchorKey","book").put("enabled",true)
      .put("safeArea",new JSONArray(new int[]{0,0,width,height}))
      .put("minDx",-400).put("maxDx",400).put("minDy",-600).put("maxDy",600);
    submit(frame("base",-width,-(width*4.5f-height)/2,false).put("nativeZoomPan",zpConfig));
    Object wholePlan=((Map<?,?>)get(surface,"plannedDetails")).get("base");
    assertNotNull(wholePlan);
    assertTrue("zoom=3f archive image must use wholePage plan",(boolean)get(wholePlan,"wholePage"));
    assertEquals(1,(int)get(wholePlan,"sample"));
    List<Rect> wholeRegions=(List<Rect>)get(wholePlan,"regions");
    assertEquals(1,wholeRegions.size());
    assertEquals(new Rect(0,0,1600,2400),wholeRegions.get(0));
    completeDetail();
    assertTrue((boolean)get(surface,"lastDrawSharp"));
    long wholePlansBefore=(long)get(surface,"detailPlansCreated");
    long wholeReusesBefore=(long)get(surface,"detailPlanReuses");
    invoke(surface,"refreshMotionTiles",new Class[]{get(surface,"current").getClass(),List.class,float.class,float.class,boolean.class,double.class,float.class},
        get(surface,"current"),slots(),-180f,-260f,true,0.8,1f);
    ((RectF)get(((List<?>)get(get(surface,"current"),"slots")).get(0),"rect")).offset(-180f,-260f);
    draw();
    assertEquals("wholePage must create zero new plans while panning",wholePlansBefore,(long)get(surface,"detailPlansCreated"));
    assertTrue("wholePage must be reused while panning",(long)get(surface,"detailPlanReuses")>wholeReusesBefore);
    assertTrue((boolean)get(surface,"lastDrawSharp"));
    assertNull("shown.previous must stay null with wholePage",get(presentations.get("base"),"previous"));
    // Zooming down to 1.5x still reuses the whole original seamlessly.
    JSONArray z15Rect=new JSONArray(new float[]{-100,-150,500,750});
    submit(new JSONObject().put("session",1).put("viewportWidth",width)
      .put("clip",new JSONArray(new int[]{0,0,width,height})).put("zoom",1.5).put("panorama",false)
      .put("slots",new JSONArray().put(new JSONObject().put("url","base").put("rect",z15Rect).put("alpha",1)))
      .put("expected",new JSONArray().put(z15Rect)));
    assertEquals("zooming back down to 1.5x must reuse wholePage",wholePlansBefore,(long)get(surface,"detailPlansCreated"));
    assertTrue((boolean)get(get(presentations.get("base"),"current"),"wholePage"));
    // Returning to 1x drops wholePage and releases its memory on trim.
    JSONArray z1Rect=new JSONArray(new float[]{0,0,400,600});
    submit(new JSONObject().put("session",1).put("viewportWidth",width)
      .put("clip",new JSONArray(new int[]{0,0,width,height})).put("zoom",1).put("panorama",false)
      .put("slots",new JSONArray().put(new JSONObject().put("url","base").put("rect",z1Rect).put("alpha",1)))
      .put("expected",new JSONArray().put(z1Rect)));
    draw();
    assertNull("zoom=1x must clear wholePage presentation",get(presentations.get("base"),"current"));
    assertNull("zoom=1x must clear planned wholePage",((Map<?,?>)get(surface,"plannedDetails")).get("base"));

    // 3. Multi-stripe split for 4299x6071 (99.6 MiB > 88 MiB single-bitmap cap) stays <= 64 MiB per stripe.
    set(surface,"deviceBudget",256L*1024*1024);
    set(surface,"budget",160L*1024*1024);
    Class<?> rasterType=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Raster");
    Constructor<?> rasterCtor=rasterType.getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
    rasterCtor.setAccessible(true);
    Class<?> slotType=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Slot");
    Constructor<?> slotCtor=slotType.getDeclaredConstructor();slotCtor.setAccessible(true);
    Object normalSlot=slotCtor.newInstance();
    set(normalSlot,"url","normal119");
    set(normalSlot,"rect",new RectF(-400,-600,800,1200));
    set(normalSlot,"raster",rasterCtor.newInstance("normal119",Bitmap.createBitmap(400,600,Bitmap.Config.ARGB_8888),4299,6071,4,1));
    Object multiPlan=invoke(surface,"wholePagePlan",new Class[]{slotType,long.class},normalSlot,160L*1024*1024);
    assertNotNull(multiPlan);
    assertTrue((boolean)get(multiPlan,"wholePage"));
    List<Rect> stripes=(List<Rect>)get(multiPlan,"regions");
    assertEquals(2,stripes.size());
    int coveredY=0;
    for(Rect s:stripes){
      assertEquals(0,s.left);
      assertEquals(4299,s.right);
      assertEquals(coveredY,s.top);
      assertTrue("stripe must stay <= 64 MiB",(long)s.width()*s.height()*4L<=64L*1024*1024);
      coveredY=s.bottom;
    }
    assertEquals(6071,coveredY);
    assertTrue((boolean)invoke(surface,"coversDetail",new Class[]{multiPlan.getClass(),slotType,RectF.class},multiPlan,normalSlot,new RectF(0,0,width,height)));

    // 4. Fallback region-tile path (PDF page at zoom=3f): stays on region tiles, brisk drag posts zoomPanTick, ahead schedules, partial tile never promoted.
    String pdfUrl="fallback.pdf";
    Bitmap pdfBody=Bitmap.createBitmap(400,600,Bitmap.Config.ARGB_8888);
    ((Map<String,Object>)get(surface,"cache")).put(pdfUrl,rasterCtor.newInstance(pdfUrl,pdfBody,1600,2400,4,1));
    ((Map<?,?>)get(surface,"plannedDetails")).clear();
    presentations.clear();
    submit(frame(pdfUrl,-width,-(width*4.5f-height)/2,false).put("nativeZoomPan",zpConfig));
    Object pdfPlan=((Map<?,?>)get(surface,"plannedDetails")).get(pdfUrl);
    assertNotNull(pdfPlan);
    assertFalse("PDF must fall back to region tiles",(boolean)get(pdfPlan,"wholePage"));
    assertTrue("PDF tile must stay <= 24 MiB",(long)get(pdfPlan,"bytes")<=24L*1024*1024);
    completeDetail();
    set(surface,"zoomPanBase",get(surface,"current"));
    set(surface,"zoomPanLastX",200f);
    set(surface,"zoomPanLastY",300f);
    set(surface,"zoomPanLastTileCheck",0L);
    set(surface,"zoomPanTickPosted",false);
    invoke(surface,"moveZoomPan",new Class[]{float.class,float.class,long.class},175f,300f,SystemClock.uptimeMillis());
    assertTrue("brisk 25*factor drag should post zoomPanTick",(boolean)get(surface,"zoomPanTickPosted"));
    long pdfPlansBefore=(long)get(surface,"detailPlansCreated");
    invoke(surface,"refreshMotionTiles",new Class[]{get(surface,"current").getClass(),List.class,float.class,float.class,boolean.class,double.class,float.class},
        get(surface,"current"),slots(),-90f,-100f,true,0.8,1f);
    assertTrue("PDF fallback should schedule directional ahead plan",(long)get(surface,"detailPlansCreated")>pdfPlansBefore);
    Object pdfShown=presentations.get(pdfUrl);
    Object pdfSlot=((List<?>)get(get(surface,"current"),"slots")).get(0);
    Object partialPlan=invoke(surface,"regionPlan",new Class[]{slotType,int.class,Rect.class},pdfSlot,1,new Rect(540,810,900,1200));
    assertFalse((boolean)invoke(surface,"coversDetail",new Class[]{partialPlan.getClass(),slotType,RectF.class},partialPlan,pdfSlot,new RectF(0,0,width,height)));
    Map<String,Object> tiles=(Map<String,Object>)get(surface,"tiles");
    Class<?> tileType=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Tile");
    Constructor<?> tileCtor=tileType.getDeclaredConstructor();tileCtor.setAccessible(true);
    Object partialTile=tileCtor.newInstance();
    Bitmap partialBmp=Bitmap.createBitmap(360,390,Bitmap.Config.ARGB_8888);
    set(partialTile,"bitmap",partialBmp);set(partialTile,"source",new Rect(540,810,900,1200));
    synchronized(get(surface,"cacheLock")){
      tiles.put(((List<String>)get(partialPlan,"keys")).get(0),partialTile);
      set(surface,"tileBytes",(Long)get(surface,"tileBytes")+partialBmp.getAllocationByteCount());
    }
    set(pdfShown,"current",null);
    set(pdfShown,"previous",null);
    draw();
    assertNull("onDraw must never promote a partial-coverage fallback tile",get(pdfShown,"current"));
    assertNull("shown.previous must remain null",get(pdfShown,"previous"));
  }
  @Test public void zoomOutSmoothlyBlendsDetailTilesBeforeLanding()throws Exception{
    start("base");
    Class<?> rasterType=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Raster");
    Constructor<?> rasterCtor=rasterType.getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
    rasterCtor.setAccessible(true);
    Bitmap redBase=Bitmap.createBitmap(400,600,Bitmap.Config.ARGB_8888);
    redBase.eraseColor(Color.RED);
    Object raster=rasterCtor.newInstance("base",redBase,1600,2400,4,1);
    ((Map<String,Object>)get(surface,"cache")).put("base",raster);
    set(surface,"bytes",(long)redBase.getAllocationByteCount());

    Map<String,Object> presentations=(Map<String,Object>)get(surface,"tilePresentations");
    presentations.clear();
    ((Map<?,?>)get(surface,"plannedDetails")).clear();
    synchronized(get(surface,"cacheLock")){
      ((Map<?,?>)get(surface,"tiles")).clear();
      set(surface,"tileBytes",0L);
    }

    // 1. Verify detailBlendAlpha curve matches fitsBody and blends smoothly across (1.0, 1.35] * fitW.
    Method blend=NativeReaderSurface.class.getDeclaredMethod("detailBlendAlpha",RectF.class,rasterType);
    blend.setAccessible(true);
    float fitW=400f*1.005f+2f;
    float aAtFit=(float)blend.invoke(null,new RectF(0,0,400f,600f),raster);
    float aAtExactCap=(float)blend.invoke(null,new RectF(0,0,fitW,600f*1.005f+2f),raster);
    float aLow=(float)blend.invoke(null,new RectF(0,0,fitW*1.08f,600f*1.08f),raster);
    float aMid=(float)blend.invoke(null,new RectF(0,0,fitW*1.175f,600f*1.175f),raster);
    float aHigh=(float)blend.invoke(null,new RectF(0,0,fitW*1.28f,600f*1.28f),raster);
    float aFull=(float)blend.invoke(null,new RectF(0,0,fitW*1.35f,600f*1.35f),raster);
    float aZoom2=(float)blend.invoke(null,new RectF(0,0,800f,1200f),raster);
    assertEquals(0f,aAtFit,0.0001f);
    assertEquals(0f,aAtExactCap,0.0001f);
    assertTrue("aLow="+aLow,aLow>0f&&aLow<aMid);
    assertTrue("aMid="+aMid,aMid>0.4f&&aMid<0.6f);
    assertTrue("aHigh="+aHigh,aHigh>aMid&&aHigh<1f);
    assertEquals(1f,aFull,0.0001f);
    assertEquals(1f,aZoom2,0.0001f);

    // 2. Load a blue wholePage detail tile at 3x so composited pixels expose exact tile alpha.
    submit(frame("base",-width,-(width*4.5f-height)/2,false));
    Object wholePlan=((Map<?,?>)get(surface,"plannedDetails")).get("base");
    assertNotNull(wholePlan);
    assertTrue((boolean)get(wholePlan,"wholePage"));
    Class<?> tileType=Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Tile");
    Constructor<?> tileCtor=tileType.getDeclaredConstructor();tileCtor.setAccessible(true);
    synchronized(get(surface,"cacheLock")){
      String key=((List<String>)get(wholePlan,"keys")).get(0);
      Object tile=tileCtor.newInstance();
      Bitmap blueTile=Bitmap.createBitmap(1600,2400,Bitmap.Config.ARGB_8888);
      blueTile.eraseColor(Color.BLUE);
      set(tile,"bitmap",blueTile);set(tile,"source",new Rect(0,0,1600,2400));
      ((Map<String,Object>)get(surface,"tiles")).put(key,tile);
      set(surface,"tileBytes",(long)blueTile.getAllocationByteCount());
    }
    invoke(surface,"commitFrame",new Class[]{});
    draw();
    int startCenter=screen.getPixel(width/2,height/2);
    assertEquals("3x frame must show opaque blue wholePage tile",Color.BLUE,startCenter);

    // 3. Double-tap restore zoomAnim (3x -> 1x): opaque at u=0, blended mid-band, pure base at u=1.
    JSONArray z1Rect=new JSONArray(new float[]{0,0,400,600});
    JSONObject restoreFrame=new JSONObject().put("session",1).put("viewportWidth",width)
      .put("clip",new JSONArray(new int[]{0,0,width,height})).put("zoom",1).put("panorama",false)
      .put("zoomAnim",new JSONObject().put("id",10).put("duration",260).put("restoring",true))
      .put("slots",new JSONArray().put(new JSONObject().put("url","base").put("rect",z1Rect).put("alpha",1)))
      .put("expected",new JSONArray().put(z1Rect));
    invoke(surface,"applyFrame",new Class[]{JSONObject.class},restoreFrame);
    Object anim=get(surface,"zoomAnim");
    assertNotNull("restoring zoomAnim should start",anim);
    Field startNanosField=anim.getClass().getDeclaredField("startNanos");startNanosField.setAccessible(true);
    long durationNanos=(long)get(anim,"durationNanos");
    long now=SystemClock.elapsedRealtimeNanos();

    // At u = 0: full blue detail tile.
    startNanosField.setLong(anim,now);
    draw();
    int p0=screen.getPixel(width/2,height/2);
    assertTrue("u=0 should be opaque blue, got "+Integer.toHexString(p0),Color.blue(p0)>240&&Color.red(p0)<15);

    // Solve raw where interpolated rect width is ~fitW * 1.175 (474.7 px) and verify blended pixel.
    android.view.animation.Interpolator easing=(android.view.animation.Interpolator)get(surface,"zoomEasing");
    float targetU=(1200f-fitW*1.175f)/(1200f-400f);
    float lo=0f,hi=1f;
    for(int i=0;i<24;i++){float mid=(lo+hi)/2f;if(easing.getInterpolation(mid)<targetU)lo=mid;else hi=mid;}
    long elapsedMid=Math.round(((lo+hi)/2f)*durationNanos);
    startNanosField.setLong(anim,SystemClock.elapsedRealtimeNanos()-elapsedMid);
    draw();
    int pMid=screen.getPixel(width/2,height/2);
    assertTrue("mid-blend should mix red base and blue detail, got "+Integer.toHexString(pMid),
      Color.red(pMid)>70&&Color.blue(pMid)>70);

    // At u = 1 (final restoring frame before finishZoomAnim): pure red base, matching landed frame.
    startNanosField.setLong(anim,SystemClock.elapsedRealtimeNanos()-durationNanos);
    draw();
    int pEnd=screen.getPixel(width/2,height/2);
    assertEquals("u=1 restoring frame must match base with zero flash",Color.RED,pEnd);
    invoke(surface,"finishZoomAnim",new Class[]{});
    draw();
    assertEquals("post-finish resting frame must stay identical to u=1",pEnd,screen.getPixel(width/2,height/2));
    assertNull("zoom=1x must clear wholePage presentation",presentations.get("base")!=null?get(presentations.get("base"),"current"):null);

    // 4. Two-finger pinch-out (3x -> 1.175x -> 1x): blends before clearing at fitsBody.
    submit(frame("base",-width,-(width*4.5f-height)/2,false));
    draw();
    assertEquals(Color.BLUE,screen.getPixel(width/2,height/2));
    float pinchW=fitW*1.175f,pinchH=600f*(pinchW/400f);
    float px=(width-pinchW)/2f,py=(height-pinchH)/2f;
    JSONArray pinchRect=new JSONArray(new float[]{px,py,px+pinchW,py+pinchH});
    submit(new JSONObject().put("session",1).put("viewportWidth",width)
      .put("clip",new JSONArray(new int[]{0,0,width,height})).put("zoom",pinchW/400f).put("panorama",false)
      .put("slots",new JSONArray().put(new JSONObject().put("url","base").put("rect",pinchRect).put("alpha",1)))
      .put("expected",new JSONArray().put(pinchRect)));
    int pPinch=screen.getPixel(width/2,height/2);
    assertTrue("pinch-out mid-band must blend detail into base, got "+Integer.toHexString(pPinch),
      Color.red(pPinch)>70&&Color.blue(pPinch)>70);
    submit(new JSONObject().put("session",1).put("viewportWidth",width)
      .put("clip",new JSONArray(new int[]{0,0,width,height})).put("zoom",1).put("panorama",false)
      .put("slots",new JSONArray().put(new JSONObject().put("url","base").put("rect",z1Rect).put("alpha",1)))
      .put("expected",new JSONArray().put(z1Rect)));
    assertEquals("pinch-out landing at 1x must match pure base",Color.RED,screen.getPixel(width/2,height/2));
    assertNull("pinch-out at 1x must clear shown.current",get(presentations.get("base"),"current"));
  }

  @Test public void panoramaTransitionSkipsJoinSnapUntilCleared()throws Exception{
    start("p0");
    Bitmap bmp=Bitmap.createBitmap(100,200,Bitmap.Config.ARGB_8888);
    bmp.eraseColor(Color.WHITE);
    try{
      Class<?> rasterClass=Class.forName(NativeReaderSurface.class.getName()+"$Raster");
      Constructor<?> ctor=rasterClass.getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
      ctor.setAccessible(true);
      synchronized(get(surface,"cacheLock")){
        Map<String,Object> cache=(Map<String,Object>)get(surface,"cache");
        cache.put("p0",ctor.newInstance("p0",bmp,100,200,1,1));
        cache.put("p1",ctor.newInstance("p1",bmp,100,200,1,1));
      }
      JSONArray slots=new JSONArray()
        .put(new JSONObject().put("url","p0").put("rect",new JSONArray(new float[]{0,0,100,200})).put("alpha",1))
        .put(new JSONObject().put("url","p1").put("rect",new JSONArray(new float[]{102,0,202,200})).put("alpha",1));
      JSONObject transitioning=new JSONObject().put("session",1).put("viewportWidth",width)
        .put("clip",new JSONArray(new int[]{0,0,width,200})).put("zoom",1)
        .put("panorama",true).put("panoramaVertical",false).put("panoramaTransition",true)
        .put("slots",slots);
      invoke(surface,"applyFrame",new Class[]{JSONObject.class},transitioning);
      Object frame1=get(surface,"current");
      assertNotNull(frame1);
      List<?> s1=(List<?>)get(frame1,"slots");
      RectF r1a=(RectF)get(s1.get(0),"rect");
      RectF r1b=(RectF)get(s1.get(1),"rect");
      assertEquals("panoramaTransition must preserve the 2px animated gap",100f,r1a.right,0.01f);
      assertEquals("panoramaTransition must preserve the 2px animated gap",102f,r1b.left,0.01f);
      assertTrue("panoramaTransitionActive should be true during transition",Boolean.TRUE.equals(get(surface,"panoramaTransitionActive")));

      JSONObject settled=new JSONObject(transitioning.toString()).put("panoramaTransition",false);
      invoke(surface,"applyFrame",new Class[]{JSONObject.class},settled);
      Object frame2=get(surface,"current");
      List<?> s2=(List<?>)get(frame2,"slots");
      RectF r2a=(RectF)get(s2.get(0),"rect");
      RectF r2b=(RectF)get(s2.get(1),"rect");
      assertEquals("settled panorama frame must snap the 2px seam closed",r2b.left,r2a.right,0.01f);
      assertEquals("settled panorama frame must keep the center-closest anchor fixed",102f,r2b.left,0.01f);
      assertFalse("panoramaTransitionActive should be false after transition",Boolean.TRUE.equals(get(surface,"panoramaTransitionActive")));
    }finally{bmp.recycle();}
  }

  @Test public void panoramaSubpixelTransitionSlotPreservesFloatGeometryWhileStationaryStaysInteger()throws Exception{
    start("base");
    Bitmap bmp=Bitmap.createBitmap(100,200,Bitmap.Config.ARGB_8888);
    try{
      Class<?> rasterType=Class.forName(NativeReaderSurface.class.getName()+"$Raster");
      Constructor<?> ctor=rasterType.getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
      ctor.setAccessible(true);
      synchronized(get(surface,"cacheLock")){
        Map<String,Object> cache=(Map<String,Object>)get(surface,"cache");
        cache.put("stationary",ctor.newInstance("stationary",bmp,100,200,1,1));
        cache.put("moving",ctor.newInstance("moving",bmp,100,200,1,1));
      }
      JSONArray slots=new JSONArray()
        .put(new JSONObject().put("url","stationary").put("rect",new JSONArray(new double[]{100.3,0,300.3,600})).put("alpha",1))
        .put(new JSONObject().put("url","moving").put("rect",new JSONArray(new double[]{300.3,0,500.3,600})).put("alpha",1).put("subpixel",true));
      JSONObject transitioning=new JSONObject().put("session",1).put("viewportWidth",width)
        .put("clip",new JSONArray(new int[]{0,0,width,600})).put("zoom",1)
        .put("panorama",true).put("panoramaVertical",false).put("panoramaTransition",true)
        .put("slots",slots);
      invoke(surface,"applyFrame",new Class[]{JSONObject.class},transitioning);
      Object frame=get(surface,"current");
      assertNotNull(frame);
      List<?> s=(List<?>)get(frame,"slots");
      RectF stationary=(RectF)get(s.get(0),"rect");
      RectF moving=(RectF)get(s.get(1),"rect");
      assertEquals(100f,stationary.left,1e-4f);
      assertEquals(300f,stationary.right,1e-4f);
      assertEquals(300.3f,moving.left,1e-3f);
      assertEquals(500.3f,moving.right,1e-3f);
    }finally{bmp.recycle();}
  }

  @Test public void panoramaHasRunwayUsesDragDirectionBeforeFirstVelocitySample()throws Exception{
    pager();
    JSONObject data=panorama(false,0,0).put("viewportWidth",400);
    JSONObject cfgJson=data.getJSONObject("nativePanorama")
      .put("minDelta",-2000).put("maxDelta",0);
    JSONArray strip=new JSONArray();
    for(int i=0;i<4;i++){
      strip.put(new JSONObject().put("url",i==0?"base":"a").put("rect",new JSONArray(new int[]{i*400,0,(i+1)*400,600})));
    }
    cfgJson.put("strip",strip);
    submit(data);
    set(surface,"panoramaBase",get(surface,"current"));
    Object cfg=get(get(surface,"panoramaBase"),"panoramaConfig");
    invoke(surface,"bindPanoramaPixels",new Class[]{});
    set(surface,"panoramaDragging",true);
    set(surface,"panoramaFlinging",false);
    set(surface,"panoramaSpeed",0d);
    set(surface,"panoramaLastDelta",-12f);
    set(surface,"panoramaOffsetPx",0);
    boolean hasRunway=(boolean)invoke(surface,"panoramaHasRunway",new Class[]{cfg.getClass()},cfg);
    assertTrue("expected forward drag from page 0 to see decoded runway before first velocity sample",hasRunway);
  }
}

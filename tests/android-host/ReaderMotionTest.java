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
import java.lang.reflect.*;
import java.util.*;
import java.util.concurrent.*;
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
    double speed=(double)get(surface,"panoramaSpeed"),tau=240+160*Math.min(1,Math.abs(speed)/4);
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
    assertEquals(get(surface,"background"),screen.getPixel(200,100));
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
    assertEquals(Color.GREEN,screen.getPixel(35,100));
    assertNotEquals(Color.WHITE,screen.getPixel(200,100));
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
    assertEquals(326,slow);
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
    assertEquals(217,scroller.getDuration());
    SystemClock.sleep(17);
    assertEquals(-140,get(surface,"swipeOffsetPx"));
    draw();
    int first=-(Integer)get(surface,"swipeOffsetPx")-140;
    assertEquals(260*(1-Math.pow(1-17d/217,5)),first,1);
    SystemClock.sleep(220);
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
    for(int i=0;i<30&&events.isEmpty();i++){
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
    for(int i=0;i<26&&get(surface,"swipeBase")!=null;i++)tick();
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
      assertEquals(Library.bodyReads==1?1057:1920,bitmap.getWidth());
      assertEquals(Library.bodyReads==1?1512:2748,bitmap.getHeight());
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
}

package io.github.lorcinv.omicomic;

import android.content.Context;
import android.graphics.*;
import android.os.Looper;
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
    @Implementation protected byte[] readerImage(String url)throws Exception{
      bodyReads++;
      if(cancelNext){cancelNext=false;throw new ReaderCancelledException();}
      if(encoded==null)throw new java.io.IOException("missing");
      return encoded;
    }
    @Implementation protected LocalLibrary.ReaderPreview readerPreview(String url){
      previewReads++;return null;
    }
    @Implementation protected void __constructor__(Context context){}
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
  @After public void stop(){if(surface!=null)surface.close();if(release!=null)release.countDown();Library.encoded=null;Library.previewReads=Library.bodyReads=0;Library.cancelNext=false;}
  void submit(JSONObject frame)throws Exception{
    invoke(surface,"applyFrame",new Class[]{JSONObject.class},frame);
    draw();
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
    Constructor<?> ctor=clear.getClass().getDeclaredConstructors()[0];ctor.setAccessible(true);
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
}

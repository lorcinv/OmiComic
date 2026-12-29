package io.github.lorcinv.omicomic;

import android.content.Context;
import android.graphics.*;
import android.webkit.WebResourceResponse;
import java.io.*;
import java.lang.reflect.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.*;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(manifest=Config.NONE,sdk=28,instrumentedPackages="io.github.lorcinv.omicomic")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class ReaderCoordinationTest {
  private static final List<String> PAGE=Arrays.asList("book","page.jpg","uri\n10\n123","0");

  @Test public void concurrentArchiveReadersBorrowOneVerifiedBufferAndFailuresAreRetriable()throws Exception{
    LocalLibrary.ArchivePages pages=new LocalLibrary.ArchivePages();
    ExecutorService pool=Executors.newFixedThreadPool(2);
    CountDownLatch reading=new CountDownLatch(1),release=new CountDownLatch(1),joining=new CountDownLatch(1);
    AtomicInteger loads=new AtomicInteger();
    byte[] bytes=new byte[100];
    Callable<byte[]> read=()->pages.read(PAGE,()->{
      loads.incrementAndGet();reading.countDown();assertTrue(release.await(4,TimeUnit.SECONDS));return bytes;
    });
    try{
      Future<byte[]> a=pool.submit(read);
      assertTrue(reading.await(2,TimeUnit.SECONDS));
      Future<byte[]> b=pool.submit(()->{joining.countDown();return read.call();});
      assertTrue(joining.await(2,TimeUnit.SECONDS));
      assertThrows(TimeoutException.class,()->b.get(100,TimeUnit.MILLISECONDS));
      release.countDown();
      assertSame(bytes,a.get(2,TimeUnit.SECONDS));assertSame(bytes,b.get(2,TimeUnit.SECONDS));
      assertEquals(1,loads.get());
      assertThrows(IOException.class,()->pages.read(PAGE,()->{throw new IOException("CRC");}));
      assertSame(bytes,pages.read(PAGE,()->bytes));
    }finally{release.countDown();pool.shutdownNow();}
  }

  @Test public void jpegProbeHandsOffBytesAndCachesStaticResultPerSignature()throws Exception{
    LocalLibrary.ArchivePages pages=new LocalLibrary.ArchivePages();
    ByteArrayOutputStream out=new ByteArrayOutputStream();
    Bitmap bitmap=Bitmap.createBitmap(8,12,Bitmap.Config.ARGB_8888);
    try{assertTrue(bitmap.compress(Bitmap.CompressFormat.JPEG,90,out));}finally{bitmap.recycle();}
    byte[] bytes=out.toByteArray();
    AtomicInteger opened=new AtomicInteger();
    Callable<ImageAnimation.Info> probe=()->pages.inspectJpeg(PAGE,()->{opened.incrementAndGet();return bytes;});
    assertNull(pages.probe(PAGE,probe));
    assertNull(pages.probe(PAGE,probe));
    assertSame(bytes,pages.read(PAGE,()->{throw new AssertionError("reopened static page");}));
    assertEquals(1,opened.get());
    assertNull(pages.probe(Arrays.asList("book","page.jpg","uri\n11\n124","0"),probe));
    assertEquals(2,opened.get());
    pages.clear();assertNull(pages.probe(PAGE,probe));assertEquals(3,opened.get());
  }

  @Test public void mislabeledAnimatedContainersRetainTheirMetadataAndStaticImagesStayStatic()throws Exception{
    LocalLibrary.ArchivePages pages=new LocalLibrary.ArchivePages();
    for(String name:new String[]{"animated.gif","animated.webp","animated.png","animated.apng","metadata.png","static.webp","static.png"}){
      byte[] data=Files.readAllBytes(Paths.get("../fixtures/animations",name));
      List<String> key=Arrays.asList("book",name+".jpg","stamp","0");
      ImageAnimation.Info info=pages.probe(key,()->pages.inspectJpeg(key,()->data));
      assertEquals(name,!name.startsWith("static"),info!=null);
      if(info!=null){
        assertTrue(info.width>0&&info.height>0);
        assertEquals(data.length,info.bytes);
        assertEquals(name.endsWith("gif")?"image/gif":name.endsWith("webp")?"image/webp":"image/png",info.mime);
      }
      assertSame(info,pages.probe(key,()->{throw new AssertionError("duplicate probe");}));
    }
  }

  private static Object field(Object target,String name)throws Exception{
    Field f=target.getClass().getDeclaredField(name);f.setAccessible(true);return f.get(target);
  }
  private static byte[] jpeg(int width,int height)throws IOException{
    ByteArrayOutputStream out=new ByteArrayOutputStream();
    javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(width,height,java.awt.image.BufferedImage.TYPE_BYTE_GRAY),"jpeg",out);
    return out.toByteArray();
  }
  @Test public void embeddedJpegPreviewKeepsSourceGeometryAndRejectsUnrelatedAspectRatios()throws Exception{
    byte[] body=jpeg(960,1374);
    for(int width:new int[]{111,220}){
      byte[] thumb=jpeg(width,160);
      ByteArrayOutputStream bytes=new ByteArrayOutputStream();
      DataOutputStream out=new DataOutputStream(bytes);
      out.writeShort(0xffd8);out.writeShort(0xffe1);out.writeShort(2+6+56+thumb.length);
      out.writeBytes("Exif");out.writeShort(0);
      out.writeShort(0x4d4d);out.writeShort(42);out.writeInt(8);
      out.writeShort(0);out.writeInt(14);
      out.writeShort(3);
      out.writeShort(0x103);out.writeShort(3);out.writeInt(1);out.writeShort(6);out.writeShort(0);
      out.writeShort(0x201);out.writeShort(4);out.writeInt(1);out.writeInt(56);
      out.writeShort(0x202);out.writeShort(4);out.writeInt(1);out.writeInt(thumb.length);
      out.writeInt(0);out.write(thumb);out.write(body,2,body.length-2);
      LocalLibrary.JpegHeader result=LocalLibrary.jpegHeader(new ByteArrayInputStream(bytes.toByteArray()));
      assertNotNull(result);assertEquals(960,result.width);assertEquals(1374,result.height);
      if(width==111)assertArrayEquals(thumb,result.thumbnail);else assertNull(result.thumbnail);
    }
    assertNull(LocalLibrary.jpegHeader(new ByteArrayInputStream(new byte[]{1,2,3,4})));
  }
  @Test public void coldPreviewYieldsThenUsesPublishedOrientedBitmapWithoutOpeningAnArchive()throws Exception{
    Context context=RuntimeEnvironment.getApplication();
    LocalLibrary library=new LocalLibrary(context);
    NativeReaderSurface surface=new NativeReaderSurface(context,library);
    ExecutorService pool=Executors.newSingleThreadExecutor();
    Bitmap body=Bitmap.createBitmap(960,640,Bitmap.Config.ARGB_8888);body.eraseColor(Color.RED);
    try{
      // There is deliberately no readable backing file: any cold extraction fails.
      String url="https://omi.local/media/body?v=1";
      Class<?> media=Class.forName(LocalLibrary.class.getName()+"$Media");
      Constructor<?> item=media.getDeclaredConstructor(String.class,String.class,boolean.class,String.class);
      item.setAccessible(true);
      Object preview=item.newInstance("missing.zip","page.jpg",true,"signature");
      Field link=media.getDeclaredField("bodyUrl");link.setAccessible(true);link.set(preview,url);
      ((Map)field(library,"media")).put("pending",preview);
      CountDownLatch checked=new CountDownLatch(1);
      LocalLibrary.ReaderPreviewSource original=(LocalLibrary.ReaderPreviewSource)field(library,"readerPreviewSource");
      library.setReaderPreviewSource(name->{byte[] hit=original.preview(name);checked.countDown();return hit;});
      Future<WebResourceResponse> response;
      try(Closeable first=library.foregroundBody()){
        try(Closeable second=library.foregroundBody()){
          response=pool.submit(()->library.media("pending"));
          assertTrue(checked.await(3,TimeUnit.SECONDS));
        }
        assertThrows(TimeoutException.class,()->response.get(100,TimeUnit.MILLISECONDS));
        Class<?> raster=Class.forName(NativeReaderSurface.class.getName()+"$Raster");
        Constructor<?> ctor=raster.getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
        ctor.setAccessible(true);
        synchronized(field(surface,"cacheLock")){
          ((Map)field(surface,"cache")).put(url,ctor.newInstance(url,body,1280,1920,2,6));
        }
      }
      try(InputStream input=response.get(3,TimeUnit.SECONDS).getData()){
        Bitmap result=BitmapFactory.decodeStream(input);
        assertEquals(480,result.getWidth());assertEquals(320,result.getHeight());
        assertTrue(Color.red(result.getPixel(20,20))>245);result.recycle();
      }
      assertFalse(body.isRecycled());
      assertEquals(1,surface.stats().getInt("previewHits"));
      assertEquals(0,surface.stats().getInt("nativeBitmapDecodes"));
    }finally{pool.shutdownNow();surface.close();library.close();body.recycle();}
  }

  @Test public void filmstripPreviewIgnoresTinyExifThumbnailAndLegacyPoisonedCache()throws Exception{
    byte[] body=jpeg(1920,2748),thumb=jpeg(111,160);
    ByteArrayOutputStream combined=new ByteArrayOutputStream();
    DataOutputStream out=new DataOutputStream(combined);
    out.writeShort(0xffd8);out.writeShort(0xffe1);out.writeShort(2+6+56+thumb.length);
    out.writeBytes("Exif");out.writeShort(0);
    out.writeShort(0x4d4d);out.writeShort(42);out.writeInt(8);
    out.writeShort(0);out.writeInt(14);
    out.writeShort(3);
    out.writeShort(0x103);out.writeShort(3);out.writeInt(1);out.writeShort(6);out.writeShort(0);
    out.writeShort(0x201);out.writeShort(4);out.writeInt(1);out.writeInt(56);
    out.writeShort(0x202);out.writeShort(4);out.writeInt(1);out.writeInt(thumb.length);
    out.writeInt(0);out.write(thumb);out.write(body,2,body.length-2);

    Context context=RuntimeEnvironment.getApplication();
    LocalLibrary library=new LocalLibrary(context);
    File jpegFile=Files.createTempFile("c108-preview",".jpg").toFile();
    Files.write(jpegFile.toPath(),combined.toByteArray());
    try{
      DiskCache thumbnails=(DiskCache)field(library,"thumbnails");
      thumbnails.put("c108",thumb);
      Class<?> media=Class.forName(LocalLibrary.class.getName()+"$Media");
      Constructor<?> item=media.getDeclaredConstructor(String.class,String.class,boolean.class,String.class);
      item.setAccessible(true);
      Object preview=item.newInstance("book.zip","002.jpg",true,"sig");
      Field encodedFile=media.getDeclaredField("encodedFile");encodedFile.setAccessible(true);encodedFile.set(preview,jpegFile);
      ((Map)field(library,"media")).put("c108",preview);

      try(InputStream input=library.media("c108").getData()){
        Bitmap decoded=BitmapFactory.decodeStream(input);
        assertNotNull(decoded);
        assertEquals(335,decoded.getWidth());
        assertEquals(480,decoded.getHeight());
        decoded.recycle();
      }
      assertNotNull(thumbnails.get("c108:p2"));
    }finally{
      library.close();
      Files.deleteIfExists(jpegFile.toPath());
    }
  }

  @Test public void nativeSeekPrioritizesBothImmediateAdjacentSpreads()throws Exception{
    Context context=RuntimeEnvironment.getApplication();
    LocalLibrary library=new LocalLibrary(context);
    NativeReaderSurface surface=new NativeReaderSurface(context,library);
    try{
      surface.configure(new org.json.JSONObject().put("session",1).put("active",true).put("reading",true).put("memoryMb",100).put("concurrency",2));
      surface.seek(new org.json.JSONObject().put("session",1).put("seek",1)
          .put("focus",new org.json.JSONArray(Arrays.asList("p20")))
          .put("keep",new org.json.JSONArray(Arrays.asList("p20","p21","p19","p22","p18"))));
      Method nearLimit=NativeReaderSurface.class.getDeclaredMethod("nearRankLimit");nearLimit.setAccessible(true);
      int singleLimit=(int)nearLimit.invoke(surface);
      Map<String,Integer> singleRanks=(Map<String,Integer>)field(surface,"workingKeys");
      assertEquals(3,singleLimit);
      assertTrue(singleRanks.get("p21")<singleLimit);
      assertTrue(singleRanks.get("p19")<singleLimit);
      assertFalse(singleRanks.get("p22")<singleLimit);

      surface.seek(new org.json.JSONObject().put("session",1).put("seek",2)
          .put("focus",new org.json.JSONArray(Arrays.asList("p20","p21")))
          .put("keep",new org.json.JSONArray(Arrays.asList("p20","p21","p22","p23","p18","p19","p24","p25"))));
      int doubleLimit=(int)nearLimit.invoke(surface);
      Map<String,Integer> doubleRanks=(Map<String,Integer>)field(surface,"workingKeys");
      assertEquals(6,doubleLimit);
      for(String key:Arrays.asList("p22","p23","p18","p19"))assertTrue(doubleRanks.get(key)<doubleLimit);
      assertFalse(doubleRanks.get("p24")<doubleLimit);
    }finally{surface.close();library.close();}
  }

  @Test public void seekCancelsOutOfWindowPanoramaWorkAndPrioritizeOnlyWakesGate()throws Exception{
    Context context=RuntimeEnvironment.getApplication();
    LocalLibrary library=new LocalLibrary(context);
    NativeReaderSurface surface=new NativeReaderSurface(context,library);
    try{
      surface.configure(new org.json.JSONObject().put("session",1).put("active",true).put("reading",true).put("memoryMb",100).put("concurrency",2));
      long generation=(long)field(surface,"generation");
      Class<?> pendingClass=Class.forName(NativeReaderSurface.class.getName()+"$PendingRaster");
      Constructor<?> ctor=pendingClass.getDeclaredConstructor(long.class,long.class);
      ctor.setAccessible(true);
      Object stale=ctor.newInstance(generation,-1L);
      Field keyField=pendingClass.getDeclaredField("key");keyField.setAccessible(true);keyField.set(stale,"old-page");
      Object kept=ctor.newInstance(generation,-1L);
      keyField.set(kept,"p30");
      synchronized(field(surface,"cacheLock")){
        Map<String,Object> pending=(Map<String,Object>)field(surface,"pending");
        pending.put("https://omi.local/media/old",stale);
        pending.put("https://omi.local/media/p30",kept);
      }
      surface.seek(new org.json.JSONObject().put("session",1).put("seek",2)
          .put("focus",new org.json.JSONArray(Arrays.asList("p30")))
          .put("keep",new org.json.JSONArray(Arrays.asList("p30","p31"))));
      Field cancelledField=pendingClass.getDeclaredField("cancelled");cancelledField.setAccessible(true);
      Field seekField=pendingClass.getDeclaredField("seek");seekField.setAccessible(true);
      assertTrue("Out-of-window panorama work (seek=-1) must be cancelled",cancelledField.getBoolean(stale));
      assertFalse("In-window panorama work must be kept",cancelledField.getBoolean(kept));
      assertEquals(2L,seekField.getLong(kept));

      ReaderDecodeGate gate=(ReaderDecodeGate)field(surface,"bodyDecodes");
      ReaderDecodeGate.Permit p1=gate.enter(()->true,()->{});
      ReaderDecodeGate.Permit p2=gate.enter(()->true,()->{});
      AtomicInteger checks=new AtomicInteger();
      CountDownLatch enteredWait=new CountDownLatch(1),woken=new CountDownLatch(1);
      Thread waiter=new Thread(()->{
        try(ReaderDecodeGate.Permit ignored=gate.enter(()->true,()->{
          int count=checks.incrementAndGet();
          if(count==1)enteredWait.countDown();
          else{woken.countDown();throw new ReaderCancelledException();}
        })){
          fail("Waiting decode should have been cancelled after prioritizeOnly wake");
        }catch(IOException expected){
          assertTrue(ReaderCancelledException.causedBy(expected));
        }
      });
      waiter.start();
      try{
        assertTrue(enteredWait.await(2,TimeUnit.SECONDS));
        surface.seek(new org.json.JSONObject().put("session",1).put("prioritizeOnly",true)
            .put("focus",new org.json.JSONArray(Arrays.asList("p32")))
            .put("keep",new org.json.JSONArray(Arrays.asList("p32","p33"))));
        assertTrue("prioritizeOnly seek must wake ReaderDecodeGate",woken.await(2,TimeUnit.SECONDS));
      }finally{
        p1.close();p2.close();waiter.join(2000);
      }
      assertFalse(waiter.isAlive());
    }finally{surface.close();library.close();}
  }

  @Test public void panoramaPreviewYieldsToForegroundBodyAndCancelsWhenSessionChanges()throws Exception{
    Context context=RuntimeEnvironment.getApplication();
    LocalLibrary library=new LocalLibrary(context);
    NativeReaderSurface surface=new NativeReaderSurface(context,library);
    ExecutorService pool=Executors.newSingleThreadExecutor();
    try{
      surface.configure(new org.json.JSONObject().put("session",1).put("active",true).put("reading",true).put("memoryMb",100).put("concurrency",2));
      CountDownLatch done=new CountDownLatch(1),cancelledDone=new CountDownLatch(1);
      java.util.concurrent.atomic.AtomicReference<Exception> firstErr=new java.util.concurrent.atomic.AtomicReference<>(),secondErr=new java.util.concurrent.atomic.AtomicReference<>();
      try(Closeable fg=library.foregroundBody()){
        surface.panoramaPreview(new org.json.JSONObject().put("session",1).put("sourcePath","/local/missing/a.jpg"),(v,e)->{firstErr.set(e);done.countDown();});
        assertFalse("panoramaPreview must wait while foregroundBody is active",done.await(150,TimeUnit.MILLISECONDS));
      }
      assertTrue("panoramaPreview must resume after foregroundBody completes",done.await(3,TimeUnit.SECONDS));
      assertNotNull(firstErr.get());
      assertFalse(ReaderCancelledException.causedBy(firstErr.get()));

      try(Closeable fg=library.foregroundBody()){
        surface.panoramaPreview(new org.json.JSONObject().put("session",1).put("sourcePath","/local/missing/b.jpg"),(v,e)->{secondErr.set(e);cancelledDone.countDown();});
        Thread.sleep(60);
        surface.configure(new org.json.JSONObject().put("session",2).put("active",true).put("reading",true).put("memoryMb",100).put("concurrency",2));
      }
      assertTrue(cancelledDone.await(3,TimeUnit.SECONDS));
      assertTrue("session change must cancel waiting panoramaPreview",ReaderCancelledException.causedBy(secondErr.get()));
    }finally{pool.shutdownNow();surface.close();library.close();}
  }

  @Test public void diskCacheClearWithAbortStopsEarlyWhileDefaultClearRemovesAll()throws Exception{
    File dir=Files.createTempDirectory("omi-cache-abort").toFile();
    try{
      DiskCache cache=new DiskCache(dir,4L*1024*1024);
      for(int i=0;i<5;i++)cache.put("k"+i,new byte[]{1,2,3});
      assertEquals(5,dir.listFiles().length);
      cache.clear(()->true);
      assertEquals("aborting clear immediately must keep all files",5,dir.listFiles().length);
      java.util.concurrent.atomic.AtomicInteger checks=new java.util.concurrent.atomic.AtomicInteger();
      cache.clear(()->checks.incrementAndGet()>2);
      assertEquals("abort after 2 checks must keep at least 3 files",3,dir.listFiles().length);
      cache.clear();
      assertEquals("default clear must delete every file",0,dir.listFiles().length);
    }finally{
      File[] rest=dir.listFiles();if(rest!=null)for(File f:rest)f.delete();
      dir.delete();
    }
  }

  private static int refClamp(double n){return Math.max(0,Math.min(255,(int)Math.round(n)));}
  private static double refDetail(double n){return Math.abs(n)<3?0:Math.max(-24,Math.min(24,n));}
  private static int[] refAdjust(int[] src,int w,int h,org.json.JSONObject s){
    int[] pixels=src.clone();
    double noise=s.optDouble("denoise")/100,sharp=s.optDouble("sharpen")*.007;
    if(noise>0||sharp>0){
      int[] out=new int[pixels.length];double[] range=new double[256];double sigma=5+noise*14;
      for(int i=0;i<256;i++)range[i]=Math.exp(-i*i/(2*sigma*sigma));
      for(int y=0;y<h;y++)for(int x=0;x<w;x++){
        int p=pixels[y*w+x],r=(p>>16)&255,g=(p>>8)&255,b=p&255;double weight=0,br=0,bg=0,bb=0,rr=0,gg=0,bb2=0,ws=0;
        for(int dy=-1;dy<=1;dy++)for(int dx=-1;dx<=1;dx++){
          int q=pixels[Math.min(h-1,Math.max(0,y+dy))*w+Math.min(w-1,Math.max(0,x+dx))];int qr=(q>>16)&255,qg=(q>>8)&255,qb=q&255;
          int spatial=dx==0&&dy==0?4:dx==0||dy==0?2:1;double weightQ=spatial*range[Math.max(Math.abs(qr-r),Math.max(Math.abs(qg-g),Math.abs(qb-b)))];
          weight+=weightQ;rr+=qr*weightQ;gg+=qg*weightQ;bb2+=qb*weightQ;br+=qr*spatial;bg+=qg*spatial;bb+=qb*spatial;ws+=spatial;
        }
        double nr=r+(rr/weight-r)*noise,ng=g+(gg/weight-g)*noise,nb=b+(bb2/weight-b)*noise;
        out[y*w+x]=(p&0xff000000)|(refClamp(nr+refDetail(nr-br/ws)*sharp)<<16)|(refClamp(ng+refDetail(ng-bg/ws)*sharp)<<8)|refClamp(nb+refDetail(nb-bb/ws)*sharp);
      }pixels=out;
    }
    double gamma=1/Math.max(.5,Math.min(2,s.optDouble("gamma",1))),brightness=s.optDouble("brightness",100)/100,contrast=s.optDouble("contrast",100)/100,sepia=s.optDouble("warmth")*.0035;
    int[] lut=new int[256];for(int i=0;i<256;i++)lut[i]=refClamp((255*Math.pow(i/255.0,gamma)*brightness-127.5)*contrast+127.5);
    for(int i=0;i<pixels.length;i++){
      int p=pixels[i];double r=lut[(p>>16)&255],g=lut[(p>>8)&255],b=lut[p&255];
      double nr=r*(1-sepia)+(.393*r+.769*g+.189*b)*sepia,ng=g*(1-sepia)+(.349*r+.686*g+.168*b)*sepia,nb=b*(1-sepia)+(.272*r+.534*g+.131*b)*sepia;
      if(s.optBoolean("grayscale"))nr=ng=nb=.2126*nr+.7152*ng+.0722*nb;
      if(s.optBoolean("invert")){nr=255-nr;ng=255-ng;nb=255-nb;}
      pixels[i]=(p&0xff000000)|(refClamp(nr)<<16)|(refClamp(ng)<<8)|refClamp(nb);
    }
    return pixels;
  }

  @Test public void nativeImageAdjustmentsMatchReferenceAndHandleTinyBitmaps()throws Exception{
    org.json.JSONObject[] cases={
      new org.json.JSONObject().put("enabled",true).put("denoise",2).put("sharpen",0).put("brightness",100).put("contrast",100).put("gamma",1).put("warmth",0).put("grayscale",false).put("invert",false),
      new org.json.JSONObject().put("enabled",true).put("denoise",40).put("sharpen",40).put("brightness",100).put("contrast",100).put("gamma",1).put("warmth",0).put("grayscale",false).put("invert",false),
      new org.json.JSONObject().put("enabled",true).put("denoise",0).put("sharpen",0).put("brightness",115).put("contrast",120).put("gamma",1.2).put("warmth",0).put("grayscale",false).put("invert",false),
      new org.json.JSONObject().put("enabled",true).put("denoise",15).put("sharpen",20).put("brightness",92).put("contrast",112).put("gamma",0.85).put("warmth",25).put("grayscale",true).put("invert",true),
    };
    int[][] dims={{1,1},{2,3},{17,13}};
    for(int[] dim:dims){
      int w=dim[0],h=dim[1];
      int[] src=new int[w*h];
      Random rng=new Random(1234L+w*31L+h);
      for(int i=0;i<src.length;i++)src[i]=0xff000000|(rng.nextInt(256)<<16)|(rng.nextInt(256)<<8)|rng.nextInt(256);
      Bitmap input=Bitmap.createBitmap(src,w,h,Bitmap.Config.ARGB_8888);
      try{
        for(org.json.JSONObject fx:cases){
          int[] expected=refAdjust(src,w,h,fx);
          Bitmap out=NativeImageAdjustments.apply(input,fx);
          try{
            int[] actual=new int[w*h];
            out.getPixels(actual,0,w,0,0,w,h);
            int maxDiff=0;
            for(int i=0;i<actual.length;i++){
              assertEquals(actual[i]>>>24,expected[i]>>>24);
              for(int shift:new int[]{16,8,0}){
                maxDiff=Math.max(maxDiff,Math.abs(((actual[i]>>shift)&255)-((expected[i]>>shift)&255)));
              }
            }
            assertTrue("maxDiff="+maxDiff+" for "+w+"x"+h+" "+fx,maxDiff<=1);
          }finally{out.recycle();}
        }
      }finally{input.recycle();}
    }
  }

  private static void pumpMainUntil(CountDownLatch latch,long timeoutMs)throws Exception{
    long deadline=System.currentTimeMillis()+timeoutMs;
    while(latch.getCount()>0&&System.currentTimeMillis()<deadline){
      org.robolectric.shadows.ShadowLooper.idleMainLooper();
      latch.await(10,TimeUnit.MILLISECONDS);
    }
  }

  @Test public void foregroundPrepareWaitsForAdjustmentWhileSpeculativeDoesNotAndConfigureDrainsWaiters()throws Exception{
    try(org.robolectric.android.controller.ActivityController<android.app.Activity> controller=Robolectric.buildActivity(android.app.Activity.class).setup()){
      android.app.Activity activity=controller.get();
      android.widget.FrameLayout parent=new android.widget.FrameLayout(activity);
      activity.setContentView(parent);
      LocalLibrary library=new LocalLibrary(activity);
      NativeReaderSurface surface=new NativeReaderSurface(activity,library);
      parent.addView(surface);
      Bitmap bm=Bitmap.createBitmap(32,32,Bitmap.Config.ARGB_8888);
      bm.eraseColor(Color.rgb(120,140,160));
      CountDownLatch releaseBlock=new CountDownLatch(1);
      try{
        org.json.JSONObject fx=new org.json.JSONObject().put("enabled",true).put("denoise",2).put("sharpen",0).put("brightness",100).put("contrast",100).put("gamma",1).put("warmth",0).put("grayscale",false).put("invert",false);
        surface.configure(new org.json.JSONObject().put("session",1).put("active",true).put("reading",true).put("memoryMb",100).put("concurrency",2).put("effects",fx));
        String url="https://omi.local/media/adj-test?v=1";
        Class<?> rasterCls=Class.forName(NativeReaderSurface.class.getName()+"$Raster");
        Constructor<?> ctor=rasterCls.getDeclaredConstructor(String.class,Bitmap.class,int.class,int.class,int.class,int.class);
        ctor.setAccessible(true);
        Object raster=ctor.newInstance(url,bm,32,32,1,1);
        synchronized(field(surface,"cacheLock")){
          ((Map<String,Object>)field(surface,"cache")).put(url,raster);
        }
        Method displayReady=NativeReaderSurface.class.getDeclaredMethod("displayReady",rasterCls);
        displayReady.setAccessible(true);
        assertFalse((boolean)displayReady.invoke(surface,raster));

        // Block adjustWork so we can verify gating deterministically.
        ThreadPoolExecutor adjustWork=(ThreadPoolExecutor)field(surface,"adjustWork");
        CountDownLatch blockStarted=new CountDownLatch(adjustWork.getMaximumPoolSize());
        for(int i=0;i<adjustWork.getMaximumPoolSize();i++){
          adjustWork.execute(()->{blockStarted.countDown();try{releaseBlock.await(5,TimeUnit.SECONDS);}catch(InterruptedException ignored){}});
        }
        assertTrue(blockStarted.await(2,TimeUnit.SECONDS));

        CountDownLatch specDone=new CountDownLatch(1);
        java.util.concurrent.atomic.AtomicReference<Exception> specErr=new java.util.concurrent.atomic.AtomicReference<>();
        surface.prepare(new org.json.JSONObject().put("session",1).put("url",url).put("workKey","k1").put("prefetch",true).put("width",32).put("height",32),(v,e)->{specErr.set(e);specDone.countDown();});
        pumpMainUntil(specDone,2000);
        assertEquals("speculative prepare must not wait for adjustWork",0,specDone.getCount());
        assertNull(specErr.get());
        assertTrue("adjustWork must stay capped at 2 background threads",adjustWork.getMaximumPoolSize()<=2);

        Field panoramaBaseField=NativeReaderSurface.class.getDeclaredField("panoramaBase");
        panoramaBaseField.setAccessible(true);
        Class<?> frameCls=Class.forName(NativeReaderSurface.class.getName()+"$Frame");
        Constructor<?> frameCtor=frameCls.getDeclaredConstructor();
        frameCtor.setAccessible(true);
        panoramaBaseField.set(surface,frameCtor.newInstance());
        CountDownLatch panoMotionDone=new CountDownLatch(1);
        java.util.concurrent.atomic.AtomicReference<Exception> panoMotionErr=new java.util.concurrent.atomic.AtomicReference<>();
        surface.prepare(new org.json.JSONObject().put("session",1).put("url",url).put("workKey","k1").put("prefetch",false).put("fitAxis","width").put("width",32).put("height",32),(v,e)->{panoMotionErr.set(e);panoMotionDone.countDown();});
        pumpMainUntil(panoMotionDone,2000);
        assertEquals("panorama foreground prepare during active motion must not wait for adjustWork",0,panoMotionDone.getCount());
        assertNull(panoMotionErr.get());
        panoramaBaseField.set(surface,null);

        CountDownLatch panoEntryDone=new CountDownLatch(1);
        java.util.concurrent.atomic.AtomicBoolean panoReadyAtReply=new java.util.concurrent.atomic.AtomicBoolean();
        java.util.concurrent.atomic.AtomicReference<Exception> panoEntryErr=new java.util.concurrent.atomic.AtomicReference<>();
        surface.prepare(new org.json.JSONObject().put("session",1).put("url",url).put("workKey","k1").put("prefetch",false).put("fitAxis","width").put("width",32).put("height",32),(v,e)->{
          panoEntryErr.set(e);
          try{panoReadyAtReply.set((boolean)displayReady.invoke(surface,raster));}catch(Exception ex){throw new RuntimeException(ex);}
          panoEntryDone.countDown();
        });

        CountDownLatch fgDone=new CountDownLatch(1);
        java.util.concurrent.atomic.AtomicBoolean readyAtReply=new java.util.concurrent.atomic.AtomicBoolean();
        java.util.concurrent.atomic.AtomicReference<Exception> fgErr=new java.util.concurrent.atomic.AtomicReference<>();
        surface.prepare(new org.json.JSONObject().put("session",1).put("url",url).put("workKey","k1").put("prefetch",false).put("width",32).put("height",32),(v,e)->{
          fgErr.set(e);
          try{readyAtReply.set((boolean)displayReady.invoke(surface,raster));}catch(Exception ex){throw new RuntimeException(ex);}
          fgDone.countDown();
        });
        pumpMainUntil(fgDone,180);
        assertEquals("panorama entry foreground prepare must wait for adjustment completion",1,panoEntryDone.getCount());
        assertEquals("foreground prepare must wait for adjustment completion",1,fgDone.getCount());
        releaseBlock.countDown();
        pumpMainUntil(panoEntryDone,3000);
        pumpMainUntil(fgDone,3000);
        assertEquals(0,panoEntryDone.getCount());
        assertNull(panoEntryErr.get());
        assertTrue("displayReady must be true when panorama entry prepare replies",panoReadyAtReply.get());
        assertEquals(0,fgDone.getCount());
        assertNull(fgErr.get());
        assertTrue("displayReady must be true when foreground prepare replies",readyAtReply.get());

        // Verify configure() changing effects drains pending adjustWaiters without hanging.
        org.json.JSONObject fx2=new org.json.JSONObject().put("enabled",true).put("denoise",6).put("sharpen",0).put("brightness",100).put("contrast",100).put("gamma",1).put("warmth",0).put("grayscale",false).put("invert",false);
        CountDownLatch drained=new CountDownLatch(1);
        Map<String,List<Runnable>> waiters=(Map<String,List<Runnable>>)field(surface,"adjustWaiters");
        waiters.computeIfAbsent("synthetic\n"+fx.toString(),ignored->new ArrayList<>()).add(drained::countDown);
        surface.configure(new org.json.JSONObject().put("session",1).put("active",true).put("reading",true).put("memoryMb",100).put("concurrency",2).put("effects",fx2));
        assertTrue("configure changing effects must drain adjustWaiters",drained.await(1,TimeUnit.SECONDS));
      }finally{releaseBlock.countDown();surface.close();library.close();bm.recycle();}
    }
  }
}

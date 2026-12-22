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
}

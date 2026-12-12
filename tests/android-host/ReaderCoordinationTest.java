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
}

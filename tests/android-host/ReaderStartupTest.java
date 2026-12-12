package io.github.lorcinv.omicomic;

import android.content.Context;
import java.io.File;
import java.nio.file.Files;
import java.util.concurrent.*;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.*;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(manifest=Config.NONE,sdk=28,shadows=ReaderStartupTest.BlockSweep.class,instrumentedPackages="io.github.lorcinv.omicomic")
public class ReaderStartupTest {
  @Implements(value=DiskCache.class,isInAndroidSdk=false)
  public static class BlockSweep {
    @RealObject DiskCache cache;
    static CountDownLatch started,release;
    @Implementation protected void clear()throws Exception{
      synchronized(cache){
        started.countDown();
        assertTrue(release.await(15,TimeUnit.SECONDS));
      }
    }
  }

  @Test public void startupReadsSettingsWhilePageCacheIsLockedAndAppliesLatestLimit()throws Exception{
    Context context=RuntimeEnvironment.getApplication();
    File data=new File(context.getFilesDir(),"omicomic-data.json");
    BlockSweep.started=new CountDownLatch(1);
    BlockSweep.release=new CountDownLatch(1);
    ExecutorService pool=Executors.newFixedThreadPool(4);
    LocalLibrary library=new LocalLibrary(context);
    try{
      assertTrue(BlockSweep.started.await(5,TimeUnit.SECONDS));
      CountDownLatch entered=new CountDownLatch(2);
      Future<JSONObject> info=pool.submit(()->{entered.countDown();return (JSONObject)library.call("getAndroidCacheInfo",new JSONObject());});
      Future<?> image=pool.submit(()->{entered.countDown();return library.readerImage("https://omi.local/media/missing");});
      assertTrue(entered.await(3,TimeUnit.SECONDS));
      for(int mb:new int[]{96,320}){
        Files.writeString(data.toPath(),"{\"settings\":{\"androidReaderDiskCacheSizeMb\":"+mb+"}}");
        JSONObject loaded=pool.submit(()->(JSONObject)library.call("loadData",new JSONObject())).get(3,TimeUnit.SECONDS);
        assertEquals(mb,loaded.getJSONObject("settings").getInt("androidReaderDiskCacheSizeMb"));
      }
      assertFalse(info.isDone());
      assertFalse(image.isDone());
      BlockSweep.release.countDown();
      JSONObject cache=info.get(3,TimeUnit.SECONDS);
      assertEquals(320L<<20,cache.getLong("readerLimit"));
      assertEquals(128L<<20,cache.getLong("readerRasterLimit"));
      assertThrows(ExecutionException.class,()->image.get(3,TimeUnit.SECONDS));
      JSONObject settings=new JSONObject().put("androidReaderDiskCacheSizeMb",48);
      library.call("saveData",new JSONObject().put("data",new JSONObject().put("settings",settings)));
      assertEquals(48L<<20,((JSONObject)library.call("getAndroidCacheInfo",new JSONObject())).getLong("readerLimit"));
    }finally{
      BlockSweep.release.countDown();
      pool.shutdownNow();
      library.close();
    }
  }
}

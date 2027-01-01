package io.github.lorcinv.omicomic;

import android.content.Context;
import android.graphics.*;
import java.io.*;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.*;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(manifest=Config.NONE,sdk=28,instrumentedPackages="io.github.lorcinv.omicomic")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class UltraLargeImageTest {
  @Test public void pixelBoundsEnforceNormalUltraAndOverflowLimits() {
    assertTrue(LocalLibrary.isNormalPixelBounds(10000, 10000));
    assertFalse(LocalLibrary.isNormalPixelBounds(8742, 11656));
    assertTrue(LocalLibrary.isUltraLargePixelBounds(8742, 11656));
    assertTrue(LocalLibrary.isUltraLargePixelBounds(20000, 20000));
    assertFalse(LocalLibrary.isUltraLargePixelBounds(20001, 20000));
    assertTrue(LocalLibrary.isUltraLargePixelBounds(65536, 1));
    assertFalse(LocalLibrary.isUltraLargePixelBounds(65537, 1));
    assertFalse(LocalLibrary.isUltraLargePixelBounds(Integer.MAX_VALUE, Integer.MAX_VALUE));
    assertFalse(LocalLibrary.isUltraLargePixelBounds(0, 100));
    assertFalse(LocalLibrary.isUltraLargePixelBounds(-10, 100));
  }

  @Test public void animationInfoStillRejectsOver100Mp() {
    assertThrows(IOException.class, () -> new ImageAnimation.Info(10001, 10000, "image/gif", 1024));
    assertThrows(IOException.class, () -> new ImageAnimation.Info(8742, 11656, "image/png", 1024));
  }

  @Test public void zipCopyImageToStreamsVerifiesCrcAndEnforcesLimit() throws Exception {
    java.nio.file.Path tempDir = Files.createTempDirectory(Paths.get(System.getProperty("java.io.tmpdir")), "omi-ultra-zip-");
    try {
      java.nio.file.Path cbz = tempDir.resolve("sample.cbz");
      byte[] payload = "0123456789abcdef".repeat(4096).getBytes(StandardCharsets.UTF_8);
      try (ZipOutputStream out = new ZipOutputStream(Files.newOutputStream(cbz))) {
        ZipEntry entry = new ZipEntry("01.jpg");
        out.putNextEntry(entry);
        out.write(payload);
        out.closeEntry();
      }
      DiskCache index = new DiskCache(tempDir.resolve("idx").toFile(), 1024 * 1024);
      DiskCache pages = new DiskCache(tempDir.resolve("pages").toFile(), 1024 * 1024);
      File nested = tempDir.resolve("nested").toFile();
      try (NativeArchives archives = new NativeArchives(index, pages, true, nested);
           SeekableSource source = new SeekableSource(cbz.toFile())) {
        assertEquals(payload.length, archives.entrySize(source, "book", "01.jpg"));
        assertThrows(IOException.class, () -> archives.stageImage(source, "book", "01.jpg", payload.length - 1));
        File staged = archives.stageImage(source, "book", "01.jpg", payload.length);
        assertTrue(staged.isFile());
        assertArrayEquals(payload, Files.readAllBytes(staged.toPath()));
        archives.release();
        assertFalse(staged.exists());
      }
      // Tamper a byte inside compressed stream and verify CRC rejection
      byte[] zipBytes = Files.readAllBytes(cbz);
      zipBytes[zipBytes.length / 3] ^= 0x01;
      java.nio.file.Path badCbz = tempDir.resolve("bad.cbz");
      Files.write(badCbz, zipBytes);
      try (SeekableSource badSource = new SeekableSource(badCbz.toFile())) {
        ZipArchive zip = ZipArchive.open(badSource);
        assertNotNull(zip);
        ByteArrayOutputStream sink = new ByteArrayOutputStream();
        assertThrows(IOException.class, () -> zip.copyImageTo(badSource, "01.jpg", sink, payload.length));
      }
    } finally {
      try (java.util.stream.Stream<java.nio.file.Path> walk = Files.walk(tempDir)) {
        walk.sorted(Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
      }
    }
  }

  @Test public void realUserOversizedJpegsDecodeViaUltraLargeAdapter() throws Exception {
    File f1 = new File("E:\\DOWN   LOAD\\test\\01.jpg");
    File f2 = new File("E:\\DOWN   LOAD\\test\\02.jpg");
    Assume.assumeTrue("User sample files not present", f1.isFile() && f2.isFile());
    Context context = RuntimeEnvironment.getApplication();
    for (File file : new File[]{f1, f2}) {
      BitmapFactory.Options bounds = new BitmapFactory.Options();
      bounds.inJustDecodeBounds = true;
      try (InputStream in = new FileInputStream(file)) {
        BitmapFactory.decodeStream(in, null, bounds);
      }
      assertFalse(LocalLibrary.isNormalPixelBounds(bounds.outWidth, bounds.outHeight));
      assertTrue(LocalLibrary.isUltraLargePixelBounds(bounds.outWidth, bounds.outHeight));

      LocalLibrary.UltraLargeSource source = new LocalLibrary.UltraLargeSource(
          null, file, null, bounds.outWidth, bounds.outHeight, 1, file.length(), bounds.outMimeType);

      // 1. Body decode (conservative aspect-preserving screen size)
      double fit = Math.min(1080.0 / bounds.outWidth, 1440.0 / bounds.outHeight);
      int targetW = Math.max(1, (int) Math.round(bounds.outWidth * fit));
      int targetH = Math.max(1, (int) Math.round(bounds.outHeight * fit));
      ReaderBitmapDecoder.DecodedUltraLarge body = ReaderBitmapDecoder.decodeUltraLarge(
          source, context.getContentResolver(), targetW, targetH, 8, () -> {}, () -> {});
      assertNotNull(body.bitmap);
      assertTrue(body.bitmap.getWidth() > 0 && body.bitmap.getHeight() > 0);
      assertTrue(body.bitmap.getAllocationByteCount() <= 24L * 1024 * 1024);
      body.bitmap.recycle();

      // 2. Preview decode (<= 600px sampled)
      int sample = 1;
      while (Math.max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 480) sample *= 2;
      Bitmap preview = ReaderBitmapDecoder.decodeUltraLargePreview(source, context.getContentResolver(), sample, () -> {});
      assertNotNull(preview);
      assertTrue(preview.getWidth() > 0 && preview.getHeight() > 0);
      preview.recycle();

      // 3. NativeReaderSurface Raster.ultraLarge bypasses wholePagePlan
      NativeReaderSurface surface = new NativeReaderSurface(context, new LocalLibrary(context));
      try {
        Bitmap tiny = Bitmap.createBitmap(32, 42, Bitmap.Config.ARGB_8888);
        Class<?> rasterType = Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Raster");
        Constructor<?> rCtor = rasterType.getDeclaredConstructor(String.class, Bitmap.class, int.class, int.class, int.class, int.class);
        rCtor.setAccessible(true);
        Object raster = rCtor.newInstance("https://omi.local/media/ultra", tiny, bounds.outWidth, bounds.outHeight, 8, 1);
        Field ultraField = rasterType.getDeclaredField("ultraLarge");
        ultraField.setAccessible(true);
        ultraField.setBoolean(raster, true);

        Class<?> slotType = Class.forName("io.github.lorcinv.omicomic.NativeReaderSurface$Slot");
        Constructor<?> sCtor = slotType.getDeclaredConstructor();
        sCtor.setAccessible(true);
        Object slot = sCtor.newInstance();
        Field rf = slotType.getDeclaredField("raster");
        rf.setAccessible(true);
        rf.set(slot, raster);

        Method wholePlan = NativeReaderSurface.class.getDeclaredMethod("wholePagePlan", slotType, long.class);
        wholePlan.setAccessible(true);
        assertNull("ultraLarge must bypass wholePagePlan", wholePlan.invoke(surface, slot, 160L * 1024 * 1024));
        tiny.recycle();
      } finally {
        surface.close();
      }
    }
  }

  @Test public void seekableSourceRangeEnforcesLongBounds() throws Exception {
    java.nio.file.Path tempDir = Files.createTempDirectory(Paths.get(System.getProperty("java.io.tmpdir")), "omi-range-");
    try {
      java.nio.file.Path file = tempDir.resolve("data.bin");
      byte[] payload = "0123456789ABCDEF".getBytes(StandardCharsets.UTF_8);
      Files.write(file, payload);
      try (SeekableSource source = new SeekableSource(file.toFile())) {
        assertArrayEquals("4567".getBytes(StandardCharsets.UTF_8), source.range(4L, 8L));
        assertArrayEquals(new byte[0], source.range(0L, 0L));
        assertThrows(IOException.class, () -> source.range(-1L, 4L));
        assertThrows(IOException.class, () -> source.range(8L, 4L));
        assertThrows(IOException.class, () -> source.range(0L, payload.length + 1L));
        assertThrows(IOException.class, () -> source.range(0L, 1024L * 1024L + 1L));
        assertThrows(IOException.class, () -> source.range(3L * 1024L * 1024L * 1024L, 3L * 1024L * 1024L * 1024L + 4L));
      }
    } finally {
      try (java.util.stream.Stream<java.nio.file.Path> walk = Files.walk(tempDir)) {
        walk.sorted(Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
      }
    }
  }
}

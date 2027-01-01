package io.github.lorcinv.omicomic;

import android.content.ContentResolver;
import android.graphics.*;
import java.io.*;
import ar.com.hjg.pngj.*;
import ar.com.hjg.pngj.chunks.*;

/** Filter ordinary line art before sampling it; large pages use native sampled
 * decoding to avoid a whole-source Java scan. Canvas filtering alone cannot
 * remove aliasing already introduced by discarding intermediate PNG rows. */
final class ReaderBitmapDecoder {
  interface Check {void run() throws IOException;}
  static final long MAX_NORMAL_PIXELS=100_000_000L;
  static final long MAX_ULTRA_LARGE_PIXELS=400_000_000L;
  static final int MAX_ULTRA_LARGE_EDGE=65536;
  static final long MAX_ULTRA_LARGE_IMAGE=256L*1024*1024;
  static final java.util.concurrent.locks.ReentrantLock ULTRA_LARGE_DECODE_LOCK=new java.util.concurrent.locks.ReentrantLock(true);
  static boolean isNormalPixelBounds(int w,int h){return w>0&&h>0&&(long)w*h<=MAX_NORMAL_PIXELS;}
  static boolean isUltraLargePixelBounds(int w,int h){return w>0&&h>0&&Math.max(w,h)<=MAX_ULTRA_LARGE_EDGE&&(long)w*h<=MAX_ULTRA_LARGE_PIXELS;}
  static void lockUltraLarge(Check check)throws IOException{
    try{
      while(!ULTRA_LARGE_DECODE_LOCK.tryLock(50,java.util.concurrent.TimeUnit.MILLISECONDS))check.run();
    }catch(InterruptedException cancelled){
      Thread.currentThread().interrupt();
      throw new ReaderCancelledException(cancelled);
    }
  }
  static final class DecodedUltraLarge {
    final Bitmap bitmap;final int sample;final boolean oriented;
    DecodedUltraLarge(Bitmap bitmap,int sample,boolean oriented){this.bitmap=bitmap;this.sample=sample;this.oriented=oriented;}
  }
  /** Stream- or file-backed decode for static images above the normal 100 MP / 64 MiB fast path. */
  static DecodedUltraLarge decodeUltraLarge(LocalLibrary.UltraLargeSource source,ContentResolver resolver,int targetW,int targetH,int sample,Check check,Runnable onOomTrim)throws IOException {
    check.run();
    int streamSample=Math.max(1,sample);
    if(android.os.Build.VERSION.SDK_INT>=28&&targetW>0&&targetH>0){
      Bitmap bitmap=null;
      try{
        android.graphics.ImageDecoder.Source decoderSource=source.createImageDecoderSource(resolver);
        bitmap=android.graphics.ImageDecoder.decodeBitmap(decoderSource,(decoder,info,src)->{
          decoder.setAllocator(android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE);
          decoder.setTargetSize(targetW,targetH);
        });
        if(bitmap!=null){
          check.run();
          if(bitmap.getConfig()==Bitmap.Config.ARGB_8888
              &&Math.abs(bitmap.getWidth()-targetW)<=2
              &&Math.abs(bitmap.getHeight()-targetH)<=2){
            bitmap.setDensity(Bitmap.DENSITY_NONE);
            bitmap.setHasMipMap(true);
            return new DecodedUltraLarge(bitmap,streamSample,true);
          }
          bitmap.recycle();bitmap=null;
        }
      }catch(IOException|RuntimeException error){
        if(bitmap!=null){bitmap.recycle();bitmap=null;}
        if(error instanceof ReaderCancelledException||ReaderCancelledException.causedBy(error)){
          if(error instanceof IOException)throw (IOException)error;
          throw new IOException(error);
        }
      }catch(OutOfMemoryError oom){
        if(bitmap!=null){bitmap.recycle();bitmap=null;}
        if(onOomTrim!=null)onOomTrim.run();
        System.gc();
        streamSample=Math.max(2,streamSample*2);
      }
    }
    OutOfMemoryError lastOom=null;
    for(int attempt=0;attempt<2;attempt++){
      check.run();
      Bitmap bitmap=null;
      try(InputStream input=source.openStream(resolver)){
        BitmapFactory.Options options=new BitmapFactory.Options();
        options.inSampleSize=streamSample;
        options.inPreferredConfig=Bitmap.Config.ARGB_8888;
        bitmap=BitmapFactory.decodeStream(input,null,options);
        if(bitmap==null)throw new IOException("图片无法解码。");
        check.run();
        bitmap.setDensity(Bitmap.DENSITY_NONE);
        bitmap.setHasMipMap(true);
        return new DecodedUltraLarge(bitmap,streamSample,false);
      }catch(OutOfMemoryError oom){
        if(bitmap!=null)bitmap.recycle();
        lastOom=oom;
        if(attempt==0){
          if(onOomTrim!=null)onOomTrim.run();
          System.gc();
          streamSample=Math.max(2,streamSample*2);
          continue;
        }
      }catch(IOException|RuntimeException error){
        if(bitmap!=null)bitmap.recycle();
        throw error;
      }
    }
    throw new IOException("图片像素过高，当前设备内存不足以解码。",lastOom);
  }
  static Bitmap decodeUltraLargePreview(LocalLibrary.UltraLargeSource source,ContentResolver resolver,int sample,Check check)throws IOException {
    int attemptSample=Math.max(1,sample);
    OutOfMemoryError lastOom=null;
    for(int attempt=0;attempt<2;attempt++){
      check.run();
      Bitmap bitmap=null;
      try(InputStream input=source.openStream(resolver)){
        BitmapFactory.Options options=new BitmapFactory.Options();
        options.inSampleSize=attemptSample;
        options.inPreferredConfig=Bitmap.Config.ARGB_8888;
        bitmap=BitmapFactory.decodeStream(input,null,options);
        if(bitmap==null)throw new IOException("图片解码失败。");
        check.run();
        bitmap.setDensity(Bitmap.DENSITY_NONE);
        return bitmap;
      }catch(OutOfMemoryError oom){
        if(bitmap!=null)bitmap.recycle();
        lastOom=oom;
        if(attempt==0){
          System.gc();
          attemptSample=Math.max(2,attemptSample*2);
          continue;
        }
      }catch(IOException|RuntimeException error){
        if(bitmap!=null)bitmap.recycle();
        throw error;
      }
    }
    throw new IOException("图片像素过高，当前设备内存不足以解码。",lastOom);
  }
  /** Reader bodies keep native source pixels whenever the surface budget fits.
   * Sampling here is a memory bound, not a second presentation/filter pass. */
  /** Single-pass JPEG decode + scale on API 28+ (libjpeg fractional IDCT).
   * ImageDecoder already applies EXIF orientation; callers must not call orient() again. */
  static Bitmap decodeExact(byte[] data,int targetW,int targetH,Check check)throws IOException {
    if(android.os.Build.VERSION.SDK_INT<28||targetW<=0||targetH<=0
        ||data.length<4||data[0]!=(byte)0xFF||data[1]!=(byte)0xD8)return null;
    check.run();
    Bitmap bitmap=null;
    try{
      android.graphics.ImageDecoder.Source source=
          android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(data));
      bitmap=android.graphics.ImageDecoder.decodeBitmap(source,(decoder,info,src)->{
        decoder.setAllocator(android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE);
        decoder.setTargetSize(targetW,targetH);
      });
      if(bitmap==null)return null;
      check.run();
      if(bitmap.getConfig()!=Bitmap.Config.ARGB_8888
          ||Math.abs(bitmap.getWidth()-targetW)>1
          ||Math.abs(bitmap.getHeight()-targetH)>1){
        bitmap.recycle();
        return null;
      }
      bitmap.setDensity(Bitmap.DENSITY_NONE);
      bitmap.setHasMipMap(true);
      return bitmap;
    }catch(IOException|RuntimeException|OutOfMemoryError error){
      if(bitmap!=null)bitmap.recycle();
      if(error instanceof ReaderCancelledException||ReaderCancelledException.causedBy(error)){
        if(error instanceof IOException)throw (IOException)error;
        throw new IOException(error);
      }
      return null;
    }
  }
  static Bitmap decodeNative(byte[] data,int sample,Check check)throws IOException {
    check.run();Bitmap bitmap=null;
    try{
      BitmapFactory.Options options=new BitmapFactory.Options();options.inSampleSize=Math.max(1,sample);options.inPreferredConfig=Bitmap.Config.ARGB_8888;
      bitmap=BitmapFactory.decodeByteArray(data,0,data.length,options);
      if(bitmap==null)throw new IOException("图片无法解码。");
      check.run();bitmap.setDensity(Bitmap.DENSITY_NONE);bitmap.setHasMipMap(true);return bitmap;
    }catch(IOException|RuntimeException|OutOfMemoryError error){if(bitmap!=null)bitmap.recycle();throw error;}
  }
  // The sampled body is still privately owned here. Scale before EXIF
  // rotation, so even a rotated JPEG never needs two oversized bodies.
  static Bitmap fit(Bitmap raw,int width,int height,Check check)throws IOException{
    if(width>raw.getWidth()||height>raw.getHeight())return raw;
    Bitmap result=null;
    try{
      check.run();
      result=Bitmap.createScaledBitmap(raw,width,height,true);
      result.setDensity(Bitmap.DENSITY_NONE);
      return result;
    }finally{if(result!=raw)raw.recycle();}
  }
  // Encoded size alone misses highly compressed long pages. Native sampling
  // keeps the existing decode budget without scanning every pixel in Java.
  static boolean useNativeSampling(long encodedBytes,int width,int height){
    return encodedBytes>=5L*1024*1024||(long)width*height>16000000L||Math.max(width,height)>8192;
  }
  // One native full-resolution strip at a time, across body and zoom workers.
  // Native filtering is faster for colour-profile/Adam7 PNGs, but needs a
  // bounded source strip in addition to the small output bitmap.
  private static final java.util.concurrent.locks.ReentrantLock pngNative=new java.util.concurrent.locks.ReentrantLock();
  private static final long STRIP_BYTES=Math.max(8L*1024*1024,Math.min(32L*1024*1024,Runtime.getRuntime().maxMemory()/6));
  static Bitmap region(BitmapRegionDecoder decoder,Rect rect,int sample,boolean png)throws IOException{
    return region(decoder,rect,sample,png,()->{});
  }
  static Bitmap region(BitmapRegionDecoder decoder,Rect rect,int sample,boolean png,Check check)throws IOException{
    if(!png)return reducedRegion(decoder,rect,sample,false,check);
    try{while(!pngNative.tryLock(50,java.util.concurrent.TimeUnit.MILLISECONDS))check.run();}
    catch(InterruptedException cancelled){Thread.currentThread().interrupt();throw new IOException("PNG decoding interrupted",cancelled);}
    Bitmap result=null;
    try{
      check.run();int rows=Math.max(sample,(int)(STRIP_BYTES/Math.max(1,(long)rect.width()*4))/sample*sample);
      if(rect.height()<=rows)return reducedRegion(decoder,rect,sample,true,check);
      result=Bitmap.createBitmap((rect.width()+sample-1)/sample,(rect.height()+sample-1)/sample,Bitmap.Config.ARGB_8888);
      Canvas canvas=new Canvas(result);
      for(int y=rect.top;y<rect.bottom;y+=rows){
        int end=Math.min(rect.bottom,y+rows),halo=sample*4;
        Rect coverage=new Rect(rect.left,Math.max(rect.top,y-halo),rect.right,Math.min(rect.bottom,end+halo));
        check.run();Bitmap strip=reducedRegion(decoder,coverage,sample,true,check);
        if(strip==null)throw new IOException("PNG region unavailable");
        int first=(y-coverage.top)/sample,count=(end-y+sample-1)/sample;
        canvas.drawBitmap(strip,new Rect(0,first,strip.getWidth(),Math.min(strip.getHeight(),first+count)),new Rect(0,(y-rect.top)/sample,result.getWidth(),(y-rect.top)/sample+count),null);strip.recycle();
      }
      return result;
    }catch(IOException|RuntimeException|OutOfMemoryError error){if(result!=null)result.recycle();throw error;}
    finally{pngNative.unlock();}
  }
  private static Bitmap reducedRegion(BitmapRegionDecoder decoder,Rect rect,int sample,boolean png,Check check)throws IOException {
    check.run();
    BitmapFactory.Options options=new BitmapFactory.Options();options.inSampleSize=png?1:sample;options.inPreferredConfig=Bitmap.Config.ARGB_8888;
    Bitmap bitmap=decoder.decodeRegion(rect,options);
    try{
      check.run();
      if(png&&bitmap!=null&&sample>1){
        Bitmap next=DisplayResampler.reduce(bitmap,Math.max(1,(bitmap.getWidth()+sample-1)/sample),Math.max(1,(bitmap.getHeight()+sample-1)/sample),check);if(next!=null&&next!=bitmap){bitmap.recycle();bitmap=next;}
      }
      return bitmap;
    }catch(IOException|RuntimeException|OutOfMemoryError error){if(bitmap!=null)bitmap.recycle();throw error;}
  }
  static Bitmap decode(byte[] data,int sample,Check check)throws IOException {
    check.run();
    BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
    BitmapFactory.decodeByteArray(data,0,data.length,bounds);
    return decode(data,sample,check,bounds.outWidth,bounds.outHeight);
  }
  static Bitmap decode(byte[] data,int sample,Check check,int width,int height)throws IOException {
    check.run();
    Bitmap bitmap=null;
    try{
      if(sample>1&&!useNativeSampling(data.length,width,height)&&data.length>33&&data[0]==(byte)137&&data[1]==80&&data[2]==78&&data[3]==71){
        try{
          // Bound transient full pixels independently of the persistent cache.
          // Native PNG parsing and PNGJ share the same streaming Lanczos filter.
          // Small/flat pages benefit from the existing repeated-row cache.
          if((long)width*height<=1000000L)bitmap=png(data,sample,check);
          if(bitmap==null){
            if((long)width*height*4<=Math.min(64L*1024*1024,Runtime.getRuntime().maxMemory()/8))bitmap=nativePng(data,sample,check);
            else bitmap=png(data,sample,check);
          }
        }
        catch(IOException unsupported){check.run(); /* A current request may try Android's colour-aware decoder. */}
        if(bitmap==null)bitmap=pngRegions(data,sample,check);
      }
      if(bitmap==null){
        BitmapFactory.Options options=new BitmapFactory.Options();options.inSampleSize=sample;options.inPreferredConfig=Bitmap.Config.ARGB_8888;
        bitmap=BitmapFactory.decodeByteArray(data,0,data.length,options);
      }
      if(bitmap==null)throw new IOException("图片无法解码。");
      check.run();bitmap.setHasMipMap(true);return bitmap;
    }catch(IOException|RuntimeException|OutOfMemoryError error){if(bitmap!=null)bitmap.recycle();throw error;}
  }
  private static Bitmap nativePng(byte[] data,int sample,Check check)throws IOException {
    try{while(!pngNative.tryLock(25,java.util.concurrent.TimeUnit.MILLISECONDS))check.run();}
    catch(InterruptedException error){Thread.currentThread().interrupt();throw new IOException(error);}
    Bitmap bitmap=null;
    try{
      check.run();BitmapFactory.Options options=new BitmapFactory.Options();options.inPreferredConfig=Bitmap.Config.ARGB_8888;
      bitmap=BitmapFactory.decodeByteArray(data,0,data.length,options);if(bitmap==null)throw new IOException("PNG 图片无法读取。");
      int width=(bitmap.getWidth()+sample-1)/sample,height=(bitmap.getHeight()+sample-1)/sample;
      Bitmap next=DisplayResampler.reduce(bitmap,width,height,check);
      if(next==null)throw new IOException("PNG 图片无法缩放。");
      bitmap.recycle();bitmap=next;
      check.run();bitmap.setDensity(Bitmap.DENSITY_NONE);return bitmap;
    }catch(IOException|RuntimeException|OutOfMemoryError error){if(bitmap!=null)bitmap.recycle();throw error;}
    finally{pngNative.unlock();}
  }
  private static Bitmap pngRegions(byte[] data,int sample,Check check)throws IOException {
    BitmapRegionDecoder decoder=null;Bitmap result=null;
    try{
      decoder=BitmapRegionDecoder.newInstance(data,0,data.length,false);
      int width=decoder.getWidth(),height=decoder.getHeight();
      result=Bitmap.createBitmap((width+sample-1)/sample,(height+sample-1)/sample,Bitmap.Config.ARGB_8888);
      Canvas canvas=new Canvas(result);
      int rows=Math.max(sample,(int)(STRIP_BYTES/Math.max(1,(long)width*4))/sample*sample);
      for(int y=0;y<height;y+=rows){
        check.run();Bitmap strip=region(decoder,new Rect(0,y,width,Math.min(height,y+rows)),sample,true,check);
        if(strip==null)throw new IOException("PNG 区域无法读取。");
        canvas.drawBitmap(strip,0,y/sample,null);strip.recycle();
      }
      return result;
    }catch(IOException|RuntimeException error){if(result!=null)result.recycle();throw new IOException("PNG 图片无法缩放。",error);}
    catch(OutOfMemoryError error){if(result!=null)result.recycle();throw error;}
    finally{if(decoder!=null)decoder.recycle();}
  }
  private static Bitmap png(byte[] data,int sample,Check check)throws IOException {
    PngReaderInt reader=null;Bitmap result=null;
    try {
      reader=new PngReaderInt(new ByteArrayInputStream(data));
      ImageInfo info=reader.imgInfo;
      // Adam7 requires a full-frame buffer in PNGJ; keep that and colour-profile
      // conversion with Android rather than allocating a full giant image here.
      if(reader.isInterlaced())return null;
      reader.setMaxBytesMetadata(1024*1024);reader.setMaxTotalBytesRead(data.length+1L);
      if(reader.getChunksList().getById1("iCCP")!=null)return null;
      PngChunkPLTE palette=reader.getMetadata().getPLTE();PngChunkTRNS transparency=reader.getMetadata().getTRNS();
      int[] paletteAlpha=transparency!=null&&info.indexed?transparency.getPalletteAlpha():new int[0];
      int grayKey=transparency!=null&&info.greyscale?transparency.getGray():-1;
      int[] rgbKey=transparency!=null&&!info.indexed&&!info.greyscale?transparency.getRGB():null;
      int w=(info.cols+sample-1)/sample,h=(info.rows+sample-1)/sample,maximum=(1<<info.bitDepth)-1;
      if((long)w*h>4000000L)return null;
      DisplayResampler.Stream sampler=new DisplayResampler.Stream(info.cols,info.rows,w,h,info.alpha||transparency!=null);
      result=sampler.bitmap;int[] pixels=new int[info.cols];
      for(int y=0;y<info.rows;y++){
        if((y&31)==0)check.run();
        int[] row=reader.readRowInt().getScanline();
        boolean monochrome=true,opaque=true;
        if(info.bitDepth==8&&!info.indexed&&!info.greyscale&&transparency==null){
          for(int x=0,p=0;x<info.cols;x++){int r=row[p++],g=row[p++],b=row[p++],a=info.alpha?row[p++]:255;pixels[x]=(a<<24)|(r<<16)|(g<<8)|b;if(r!=g||r!=b)monochrome=false;if(a!=255)opaque=false;}
        }else for(int x=0,p=0;x<info.cols;x++){
          int r,g,b,a=255;
          if(info.indexed){int index=row[p++],rgb=palette.getEntry(index);r=rgb>>>16&255;g=rgb>>>8&255;b=rgb&255;if(index<paletteAlpha.length)a=paletteAlpha[index];}
          else if(info.greyscale){int raw=row[p++];r=g=b=raw*255/maximum;a=info.alpha?row[p++]*255/maximum:raw==grayKey?0:255;}
          else {int rr=row[p++],gg=row[p++],bb=row[p++];r=rr*255/maximum;g=gg*255/maximum;b=bb*255/maximum;a=info.alpha?row[p++]*255/maximum:rgbKey!=null&&rr==rgbKey[0]&&gg==rgbKey[1]&&bb==rgbKey[2]?0:255;}
          pixels[x]=(a<<24)|(r<<16)|(g<<8)|b;
          if(r!=g||r!=b)monochrome=false;if(a!=255)opaque=false;
        }
        sampler.row(y,pixels,monochrome,opaque);
      }
      reader.end();return sampler.finish();
    }catch(RuntimeException error){if(result!=null)result.recycle();throw new IOException("PNG 图片数据无法读取。",error);}
    catch(IOException error){if(result!=null)result.recycle();throw error;}
    catch(OutOfMemoryError error){if(result!=null)result.recycle();throw error;}
    finally{if(reader!=null)reader.close();}
  }
}

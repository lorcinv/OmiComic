package io.github.lorcinv.omicomic;

import java.io.*;
import java.nio.*;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;
import android.os.ParcelFileDescriptor;
import android.system.Os;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.*;
import org.robolectric.shadows.ShadowParcelFileDescriptor;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(manifest=Config.NONE,sdk=28,shadows={NativeArchivesTest.Descriptors.class,NativeArchivesTest.Reads.class})
public class NativeArchivesTest {
  @Rule public TemporaryFolder temp=new TemporaryFolder();
  private static File book;
  private static long bytesRead;

  // Robolectric's default dup copies the entire file. Reopen it read-only
  // instead, keeping the real SeekableSource range checks and slice offsets.
  @Implements(ParcelFileDescriptor.class)
  public static class Descriptors extends ShadowParcelFileDescriptor {
    @Implementation protected static ParcelFileDescriptor dup(FileDescriptor fd)throws IOException{
      return ParcelFileDescriptor.open(book,ParcelFileDescriptor.MODE_READ_ONLY);
    }
  }
  @Implements(Os.class)
  public static class Reads {
    @Implementation protected static int pread(FileDescriptor fd,byte[] out,int off,int count,long pos)throws IOException{
      bytesRead+=count;
      assertTrue("unexpected bulk read",bytesRead<2*1024*1024);
      return new FileInputStream(fd).getChannel().read(ByteBuffer.wrap(out,off,count),pos);
    }
  }

  private static byte[] stored(String name,byte[] data)throws IOException{
    ByteArrayOutputStream bytes=new ByteArrayOutputStream();
    try(ZipOutputStream zip=new ZipOutputStream(bytes)){
      CRC32 crc=new CRC32();crc.update(data);
      ZipEntry e=new ZipEntry(name);e.setMethod(ZipEntry.STORED);e.setSize(data.length);e.setCrc(crc.getValue());
      zip.putNextEntry(e);zip.write(data);
    }
    return bytes.toByteArray();
  }

  private void fixture(int outerMethod,int pageMethod)throws IOException{
    // Insert a sparse gap before the innermost directory. Only directory
    // offsets and container sizes change. The requested page retains its CRC.
    int gap=512*1024*1024;
    byte[] data=stored("book.cbz",stored("vol.zip",stored("1.jpg",new byte[]{42})));
    ByteBuffer b=ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
    int local=0,end=data.length-22,central=0;
    for(int depth=0;depth<3;depth++){
      central=local+b.getInt(end+16);
      b.putInt(end+16,central-local+gap);
      short method=(short)(depth==0?outerMethod:depth==2?pageMethod:0);
      b.putShort(local+8,method);b.putShort(central+10,method);
      if(depth==2)break;
      int size=b.getInt(local+22)+gap;
      b.putInt(local+22,size);b.putInt(central+24,size);
      if(method==0){b.putInt(local+18,size);b.putInt(central+20,size);}
      local+=30+b.getShort(local+26)+b.getShort(local+28);
      end=central-22;
    }
    book=new File(temp.getRoot(),"outer.zip");
    try(FileChannel out=FileChannel.open(book.toPath(),StandardOpenOption.CREATE_NEW,StandardOpenOption.SPARSE,StandardOpenOption.WRITE)){
      out.write(ByteBuffer.wrap(data,0,central));
      out.write(ByteBuffer.wrap(data,central,data.length-central),central+gap);
    }
    bytesRead=0;
  }

  private void nested(int outerMethod,int pageMethod)throws Exception{
    fixture(outerMethod,pageMethod);
    DiskCache cache=new DiskCache(temp.newFolder(),0);
    File staging=new File(temp.getRoot(),"staging");
    try(SeekableSource source=new SeekableSource(book);NativeArchives archives=new NativeArchives(cache,cache,false,staging)){
      if(outerMethod==0&&pageMethod==0){
        List<String> chain=Arrays.asList("book.cbz","vol.zip","1.jpg");
        String page=NativeArchives.coverIdentity(chain);
        assertArrayEquals(new byte[]{42},archives.readCover(source,"book",chain));
        assertEquals(Collections.singletonList(page),archives.images(source,"book"));
        assertArrayEquals(new byte[]{42},archives.read(source,"book",page));
        try(ImageInput stream=archives.stream(source,"book",page,1024)){
          assertArrayEquals(new byte[]{42},stream.readAllBytes());
        }
      }else{
        IOException error=assertThrows(IOException.class,()->archives.images(source,"book"));
        assertTrue(error.getMessage(),error.getMessage().contains("512 MiB"));
      }
      assertFalse("must not create a staging directory",staging.exists());
    }
  }
  @Test public void largeStoredSlicesReadRecursivelyWithoutStaging()throws Exception{nested(0,0);}
  @Test public void largeDeflatedChildFailsBeforeStaging()throws Exception{nested(8,0);}
  @Test public void unsupportedMethodInLargeSliceFailsBeforeFallback()throws Exception{nested(0,12);}

  @Test public void storedPagesBypassDiskAndDeflatedPagesPersist()throws Exception{
    for(boolean store:new boolean[]{true,false}){
      book=temp.newFile();bytesRead=0;
      byte[] data={42,43,44};
      if(store)Files.write(book.toPath(),stored("1.jpg",data));
      else try(ZipOutputStream zip=new ZipOutputStream(new FileOutputStream(book))){
        zip.putNextEntry(new ZipEntry("1.jpg"));zip.write(data);
      }
      DiskCache disk=new DiskCache(temp.newFolder(),1024);
      try(SeekableSource source=new SeekableSource(book);
          NativeArchives archives=new NativeArchives(new DiskCache(temp.newFolder(),0),disk,true,temp.newFolder())){
        assertArrayEquals(data,archives.read(source,"book","1.jpg"));
        String key="book\n1.jpg";
        if(store)assertFalse(disk.contains(key));
        else{
          long end=System.nanoTime()+2000000000L;
          while(!disk.contains(key)&&System.nanoTime()<end)Thread.sleep(5);
          assertArrayEquals(data,disk.get(key));
        }
      }
    }
  }
  @Test public void exactChunksAndEmptyEntry()throws Exception{
    byte[] source=new byte[2*65536+19];
    new Random(42).nextBytes(source);
    ByteArrayInputStream input=new ByteArrayInputStream(source);
    byte[] result=NativeArchives.readEntryBytes(source.length,source.length,buffer->{
      assertTrue(buffer.isDirect());
      assertEquals(0,buffer.position());
      buffer.put(input.readNBytes(buffer.remaining()));
    });
    assertArrayEquals(source,result);
    assertArrayEquals(new byte[0],NativeArchives.readEntryBytes(0,0,buffer->{}));
  }

  @Test public void invalidSizesFailBeforeReading(){
    for(long size:new long[]{-1,17,(long)Integer.MAX_VALUE+1})
      assertThrows(IOException.class,()->NativeArchives.readEntryBytes(size,size==17?16:Long.MAX_VALUE,buffer->fail()));
  }

  @Test public void rejectOverflowIncludingExtraChunkAfterExactSize(){
    assertThrows(IOException.class,()->NativeArchives.readEntryBytes(1,8,buffer->buffer.putShort((short)1)));
    assertThrows(IOException.class,()->NativeArchives.readEntryBytes(1,8,buffer->buffer.put((byte)1)));
    assertThrows(IOException.class,()->NativeArchives.readEntryBytes(0,8,buffer->buffer.put((byte)1)));
  }

  @Test public void rejectTruncationAndPropagateArchiveFailure(){
    assertThrows(EOFException.class,()->NativeArchives.readEntryBytes(7,8,buffer->{}));
    IOException corrupt=new IOException("bad CRC");
    assertSame(corrupt,assertThrows(IOException.class,()->NativeArchives.readEntryBytes(7,8,buffer->{throw corrupt;})));
  }
}

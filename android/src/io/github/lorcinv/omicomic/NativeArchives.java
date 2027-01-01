package io.github.lorcinv.omicomic;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;
import android.os.ParcelFileDescriptor;
import android.system.Os;
import android.system.OsConstants;
import me.zhanghai.android.libarchive.Archive;
import me.zhanghai.android.libarchive.ArchiveEntry;
import me.zhanghai.android.libarchive.ArchiveException;

/** ZIP/RAR4/RAR5/7z reader. Only requested pages are decoded; nothing is extracted to shared storage. */
final class NativeArchives implements Closeable {
  private static final long MAX_IMAGE=64L*1024*1024, MAX_TOTAL=ZipArchive.MAX_TOTAL;
  private static final int MAX_ENTRIES=30000, CACHE_BYTES=24*1024*1024;
  private static final long MAX_NESTED=512L*1024*1024;
  private static final String NESTED_PREFIX="__omi_nested_v1__/";
  /** Bound retained metadata too: entry count and decoded image bytes alone do not bound names. */
  static final class MetadataBudget {
    private int bytes;
    void add(String name)throws IOException {
      if(name==null)return;
      if(name.length()>4096)throw new IOException("压缩包文件路径过长。");
      int size=name.getBytes(StandardCharsets.UTF_8).length;
      if(size>8*1024*1024-bytes)throw new IOException("压缩包文件目录超过安全读取上限。");
      bytes+=size;
    }
  }
  private static final class PageEntry {
    final int ordinal; final Long modifiedAt; final long size;
    final String nestedArchive,childName;
    PageEntry(int ordinal,Long modifiedAt,long size){this(ordinal,modifiedAt,size,null,null);}
    PageEntry(int ordinal,Long modifiedAt,long size,String nestedArchive,String childName){this.ordinal=ordinal;this.modifiedAt=modifiedAt;this.size=size;this.nestedArchive=nestedArchive;this.childName=childName;}
  }
  private final Map<String,LinkedHashMap<String,PageEntry>> indexes=new LinkedHashMap<>(4,.75f,true);
  private final Map<String,Integer> indexNameBytes=new HashMap<>();
  private final Map<String,byte[]> pages=new LinkedHashMap<>(8,.75f,true);
  private final Map<String,ZipArchive> zipIndexes=new HashMap<>();
  private int cachedBytes;
  private String currentKey;
  private final DiskCache disk;
  private final DiskCache pageDisk;
  // Keep at most one queued buffer. Saturation drops optional writes, never
  // runs them on a reader thread. Idle workers expire between books.
  private final ThreadPoolExecutor zipWrites=new ThreadPoolExecutor(0,1,10,TimeUnit.SECONDS,
    new ArrayBlockingQueue<>(1),task->new Thread(()->{
      android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
      task.run();
    },"Omi-zip-cache"),new ThreadPoolExecutor.DiscardPolicy());
  private final boolean retainPages;
  private final File nestedDirectory;
  private final File ultraLargeDirectory;
  private final Map<String,File> nestedFiles=new LinkedHashMap<>(8,.75f,true);
  private final Map<String,File> stagedImages=new LinkedHashMap<>(4,.75f,true);
  private static final int MAX_STAGED_IMAGES=2;
  private static final long MAX_STAGED_IMAGE_BYTES=384L*1024*1024;
  private final java.util.concurrent.atomic.AtomicBoolean caching=new java.util.concurrent.atomic.AtomicBoolean(true);
  private final java.util.concurrent.atomic.AtomicLong cacheEpoch=new java.util.concurrent.atomic.AtomicLong();
  void setCaching(boolean enabled){if(caching.getAndSet(enabled)!=enabled)cacheEpoch.incrementAndGet();}
  private long indexBuilds,pageDecodes,pageDiskHits,zipRandomReads;

  NativeArchives(DiskCache cache,DiskCache pageDisk,boolean retainPages,File nestedDirectory){
    disk=cache;this.pageDisk=pageDisk;this.retainPages=retainPages;this.nestedDirectory=nestedDirectory;
    this.ultraLargeDirectory=new File(nestedDirectory,"ultra-images");
    File[] stale=nestedDirectory.listFiles();if(stale!=null)for(File file:stale)if(file.isFile()&&file.getName().startsWith("nested-"))file.delete();
    clearStagedImageFiles();
  }
  private void clearStagedImageFiles(){
    File[] stale=ultraLargeDirectory.listFiles();
    if(stale!=null)for(File file:stale)if(file.isFile()&&file.getName().startsWith("ultra-img-"))file.delete();
  }
  private Handle reader;
  private int nextOrdinal;

  private static final class Handle implements Closeable {
    final long archive;final ParcelFileDescriptor descriptor;
    Handle(long archive,ParcelFileDescriptor descriptor){this.archive=archive;this.descriptor=descriptor;}
    @Override public void close()throws IOException{try{Archive.free(archive);}finally{descriptor.close();}}
  }
  private static Handle open(SeekableSource source)throws IOException {
    ParcelFileDescriptor descriptor=source.duplicate();long archive=0;
    try {
      Os.lseek(descriptor.getFileDescriptor(),0,OsConstants.SEEK_SET);
      archive=Archive.readNew();
      Archive.setCharset(archive,"UTF-8".getBytes(StandardCharsets.UTF_8));
      Archive.readSupportFilterNone(archive);
      Archive.readSupportFormatZipSeekable(archive);
      Archive.readSupportFormatRar(archive);
      Archive.readSupportFormatRar5(archive);
      Archive.readSupportFormat7zip(archive);
      Archive.readOpenFd(archive,descriptor.getFd(),65536);
      return new Handle(archive,descriptor);
    }catch(Exception error){
      try{if(archive!=0)Archive.free(archive);}finally{descriptor.close();}
      throw friendly(error instanceof IOException?(IOException)error:new IOException(error));
    }
  }
  private static IOException friendly(IOException error) {
    if(!(error instanceof ArchiveException))return error;
    String message=String.valueOf(error.getMessage()).toLowerCase(Locale.ROOT);
    if(message.contains("encrypt")||message.contains("passphrase")||message.contains("password"))
      return new IOException("此压缩包已加密，暂不支持密码漫画。",error);
    return new IOException("压缩包读取失败，文件可能损坏或使用了不支持的压缩方式。",error);
  }
  private static String name(long entry) {
    String name=ArchiveEntry.pathnameUtf8(entry);
    if(name==null){byte[] raw=ArchiveEntry.pathname(entry);if(raw!=null)name=new String(raw,StandardCharsets.UTF_8);}
    return name;
  }
  static boolean image(String name) {
    if(name==null||name.startsWith("__MACOSX/")||name.indexOf('\0')>=0)return false;
    String path=name.replace('\\','/');
    if(path.startsWith("/")||path.matches("^[A-Za-z]:.*"))return false;
    for(String part:path.split("/"))if(part.equals(".."))return false;
    int dot=name.lastIndexOf('.');
    return dot>=0&&Arrays.asList("jpg","jpeg","png","apng","webp","gif","bmp").contains(name.substring(dot+1).toLowerCase(Locale.ROOT));
  }
  static boolean archive(String name){
    if(name==null||name.startsWith("__MACOSX/")||name.indexOf('\0')>=0)return false;
    String path=name.replace('\\','/');if(path.startsWith("/")||path.matches("^[A-Za-z]:.*"))return false;
    for(String part:path.split("/"))if(part.equals(".."))return false;
    int dot=name.lastIndexOf('.');return dot>=0&&Arrays.asList("zip","cbz","rar","cbr","7z","cb7").contains(name.substring(dot+1).toLowerCase(Locale.ROOT));
  }
  private static String encoded(String name){try{return java.net.URLEncoder.encode(name,"UTF-8").replace("+","%20").replace("%21","!").replace("%27","'").replace("%28","(").replace("%29",")").replace("%7E","~");}catch(UnsupportedEncodingException impossible){throw new AssertionError(impossible);}}
  private static String nestedName(String outer,String child){return NESTED_PREFIX+encoded(outer)+"/"+(child.startsWith(NESTED_PREFIX)?child.substring(NESTED_PREFIX.length()):encoded(child));}
  static String displayName(String name){
    if(!name.startsWith(NESTED_PREFIX))return name;
    try{String[] parts=name.substring(NESTED_PREFIX.length()).split("/");for(int i=0;i<parts.length;i++)parts[i]=java.net.URLDecoder.decode(parts[i].replace("+","%2B"),"UTF-8");return String.join(" / ",parts);}catch(Exception invalid){return name;}
  }
  private String childKey(String key,String name){return key+"\n@nested:"+name;}
  private ZipArchive zipIndex(SeekableSource source,String key)throws IOException{
    ZipArchive zip=zipIndexes.get(key);
    if(zip==null)zip=ZipArchive.restore(disk.get("zip4\n"+key),source.size());
    if(zip==null){zip=ZipArchive.open(source);if(zip!=null){indexBuilds++;disk.put("zip4\n"+key,zip.serialize());}}
    if(zip!=null){
      zipIndexes.put(key,zip);
      while(zipIndexes.size()>32)zipIndexes.remove(zipIndexes.keySet().iterator().next());
    }
    return zip;
  }
  private synchronized SeekableSource nestedSource(SeekableSource source,String key,String name)throws IOException{
    ZipArchive parent=zipIndex(source,key);
    String lower=name.toLowerCase(Locale.ROOT);
    if(parent!=null&&(lower.endsWith(".zip")||lower.endsWith(".cbz"))){
      SeekableSource slice=parent.storedArchive(source,name,ZipArchive.MAX_TOTAL);
      if(slice!=null){
        boolean usable=false;
        try{
          usable=zipIndex(slice,childKey(key,name))!=null;
          if(usable)return slice;
        }finally{if(!usable)slice.close();}
      }
    }
    return new SeekableSource(stage(source,key,name,parent));
  }
  private synchronized File stage(SeekableSource source,String key,String name,ZipArchive zip)throws IOException{
    // Unsupported methods inside a stored ZIP also require a staged file for libarchive.
    if(zip!=null)zip.checkCopySize(name,MAX_NESTED);
    String id=childKey(key,name);File cached=nestedFiles.get(id);if(cached!=null&&cached.isFile())return cached;
    if(!nestedDirectory.isDirectory()&&!nestedDirectory.mkdirs())throw new IOException("无法创建内层压缩包缓存。");
    String suffix=name.substring(name.lastIndexOf('.'));File file=File.createTempFile("nested-",suffix,nestedDirectory);
    try(OutputStream output=new BufferedOutputStream(new FileOutputStream(file))){
      if(zip!=null)zip.copyTo(source,name,output,MAX_NESTED);
      else try(Handle handle=open(source)){
        long entry;int count=0;boolean found=false;
        while((entry=Archive.readNextHeader(handle.archive))!=0){
          if(++count>MAX_ENTRIES)throw new IOException("压缩包条目过多。");
          if(!name.equals(name(entry)))continue;checkEncryption(entry);long size=ArchiveEntry.size(entry);
          if(size<0||size>MAX_NESTED)throw new IOException("内层压缩包超过 512 MiB，请先解压后打开。");
          ByteBuffer buffer=ByteBuffer.allocateDirect(65536);byte[] bytes=new byte[65536];long done=0;
          while(true){buffer.clear();Archive.readData(handle.archive,buffer);int n=buffer.position();if(n==0)break;if(n>size-done)throw new IOException("内层压缩包展开长度不符。");buffer.flip();buffer.get(bytes,0,n);output.write(bytes,0,n);done+=n;}
          if(done!=size)throw new IOException("内层压缩包内容不完整。");found=true;break;
        }
        if(!found)throw new FileNotFoundException("内层压缩包已不存在。");
      }
    }catch(IOException|RuntimeException error){file.delete();throw error;}
    nestedFiles.put(id,file);long bytes=0;for(File item:nestedFiles.values())bytes+=item.length();
    Iterator<Map.Entry<String,File>> it=nestedFiles.entrySet().iterator();
    while(nestedFiles.size()>1&&(bytes>512L*1024*1024||nestedFiles.size()>12)){Map.Entry<String,File> oldest=it.next();long size=oldest.getValue().length();if(oldest.getValue().delete())bytes-=size;it.remove();}
    return file;
  }
  private LinkedHashMap<String,PageEntry> rawIndex(SeekableSource source,String key)throws IOException{
    ZipArchive zip=zipIndex(source,key);
    if(zip!=null){
      LinkedHashMap<String,PageEntry> index=new LinkedHashMap<>();
      int ordinal=0;
      for(ZipArchive.Entry entry:zip.entries.values())index.put(entry.name,new PageEntry(ordinal++,entry.modified,entry.size));
      return index;
    }
    LinkedHashMap<String,PageEntry> saved=loadIndex(key);
    if(saved!=null)return saved;

    closeReader();
    indexBuilds++;
    LinkedHashMap<String,PageEntry> index=new LinkedHashMap<>();
    long total=0;MetadataBudget names=new MetadataBudget();
    try(Handle handle=open(source)){
      long entry;int ordinal=0;
      while((entry=Archive.readNextHeader(handle.archive))!=0){
        if(ordinal>=MAX_ENTRIES)throw new IOException("压缩包条目过多。");
        checkEncryption(entry);
        long size=ArchiveEntry.size(entry);
        if(size<0||size>MAX_TOTAL-total)throw new IOException("压缩包展开内容超过手机端读取上限。");
        total+=size;
        String name=name(entry);
        names.add(name);
        if(ArchiveEntry.filetype(entry)==ArchiveEntry.AE_IFREG&&(image(name)||archive(name))){
          Long modifiedAt=null;
          if(ArchiveEntry.mtimeIsSet(entry)){
            try{modifiedAt=Math.addExact(Math.multiplyExact(ArchiveEntry.mtime(entry),1000),ArchiveEntry.mtimeNsec(entry)/1000000);}
            catch(ArithmeticException invalidTime){/* Invalid timestamps remain absent. */}
          }
          if(index.put(name,new PageEntry(ordinal,modifiedAt,size))!=null)throw new IOException("压缩包中存在重复的图片路径。");
        }
        ordinal++;
      }
    }catch(IOException error){throw friendly(error);}
    saveIndex(key,index);
    return index;
  }
  private static void checkEncryption(long entry)throws IOException {
    if(ArchiveEntry.isEncrypted(entry))throw new IOException("此压缩包已加密，暂不支持密码漫画。");
  }
  synchronized List<String> images(SeekableSource source,String key)throws IOException {
    return images(source,key,0);
  }
  private synchronized List<String> images(SeekableSource source,String key,int depth)throws IOException {
    try {
    LinkedHashMap<String,PageEntry> index=indexes.get(key);
    if(index==null)index=rawIndex(source,key);
    // Raw indexes retain containers; public page indexes flatten their images.
    if(!indexes.containsKey(key)){
      LinkedHashMap<String,PageEntry> flattened=new LinkedHashMap<>();MetadataBudget names=new MetadataBudget();
      for(Map.Entry<String,PageEntry> row:index.entrySet()){
        if(image(row.getKey())){names.add(row.getKey());flattened.put(row.getKey(),row.getValue());continue;}
        if(!archive(row.getKey()))continue;
        if(depth>=3)throw new IOException("压缩包嵌套超过 3 层，请解压一层后打开。");
        String nestedKey=childKey(key,row.getKey());
        try(SeekableSource nested=nestedSource(source,key,row.getKey())){
          for(String page:images(nested,nestedKey,depth+1)){
            if(flattened.size()>=MAX_ENTRIES)throw new IOException("压缩包条目过多。");
            String virtual=nestedName(row.getKey(),page);names.add(virtual);
            PageEntry child=indexes.get(nestedKey).get(page);
            if(flattened.put(virtual,new PageEntry(-1,child.modifiedAt,child.size,row.getKey(),page))!=null)throw new IOException("内层压缩包图片路径重复。");
          }
        }
      }
      // Count leaf images once, including those from previously cached child indexes.
      long total=0;
      for(PageEntry page:flattened.values()){
        if(page.size>MAX_TOTAL-total)throw new IOException("压缩包展开内容超过手机端读取上限。");
        total+=page.size;
      }
      index=flattened;
    }
    indexes.put(key,index);
    if(!indexNameBytes.containsKey(key)){int size=0;for(String name:index.keySet())size+=name.getBytes(StandardCharsets.UTF_8).length;indexNameBytes.put(key,size);}
    int entries=0;for(Map<String,PageEntry> value:indexes.values())entries+=value.size();
    int names=0;for(int size:indexNameBytes.values())names+=size;
    while(indexes.size()>1&&(indexes.size()>32||entries>60000||names>16*1024*1024)){String oldest=indexes.keySet().iterator().next();entries-=indexes.remove(oldest).size();names-=indexNameBytes.remove(oldest);zipIndexes.remove(oldest);}
    List<String> result=new ArrayList<>(index.keySet());result.sort(LocalLibrary::natural);return result;
    }catch(IOException|RuntimeException error){indexes.remove(key);indexNameBytes.remove(key);zipIndexes.remove(key);throw error;}
  }
  synchronized Long modifiedAt(String key,String name) {
    Map<String,PageEntry> index=indexes.get(key);
    PageEntry entry=index==null?null:index.get(name);
    return entry==null?null:entry.modifiedAt;
  }
  synchronized long entrySize(SeekableSource source,String identity,String name)throws IOException {
    if(!indexes.containsKey(identity))images(source,identity);
    PageEntry metadata=indexes.get(identity).get(name);
    if(metadata==null)return -1;
    if(metadata.nestedArchive!=null){
      try(SeekableSource nested=nestedSource(source,identity,metadata.nestedArchive)){
        return entrySize(nested,childKey(identity,metadata.nestedArchive),metadata.childName);
      }
    }
    return metadata.size;
  }
  synchronized long coverSize(SeekableSource source,String key,List<String> chain)throws IOException {
    if(chain.isEmpty())return -1;
    String image=chain.get(chain.size()-1);
    return readCoverLevel(source,key,chain.subList(0,chain.size()-1),0,(level,id)->{
      PageEntry entry=rawIndex(level,id).get(image);
      return entry==null?-1L:entry.size;
    });
  }
  private void copyArchiveEntryToFile(SeekableSource source,String name,ZipArchive zip,int ordinal,long limit,File destination)throws IOException {
    try(OutputStream output=new BufferedOutputStream(new FileOutputStream(destination))){
      if(zip!=null){
        zip.copyImageTo(source,name,output,limit);
      }else{
        try(Handle handle=open(source)){
          long entry=0;
          for(int index=0;index<=ordinal;index++){
            entry=Archive.readNextHeader(handle.archive);
            if(entry==0)throw new FileNotFoundException("压缩包图片已不存在。");
          }
          checkEncryption(entry);
          if(!name.equals(name(entry)))throw new IOException("压缩包内容已改变，请重新打开漫画。");
          long size=ArchiveEntry.size(entry);
          if(size<0||size>limit)throw new IOException("当前图片超过 "+(limit/(1024*1024))+" MiB 读取上限，请缩小后打开。");
          ByteBuffer buffer=ByteBuffer.allocateDirect(65536);
          byte[] bytes=new byte[65536];
          long done=0;
          while(true){
            if(Thread.currentThread().isInterrupted())throw new ReaderCancelledException();
            buffer.clear();
            Archive.readData(handle.archive,buffer);
            int n=buffer.position();
            if(n==0)break;
            if(n>size-done||n>limit-done)throw new IOException("压缩包图片数据超出声明大小。");
            buffer.flip();buffer.get(bytes,0,n);output.write(bytes,0,n);done+=n;
          }
          if(done!=size)throw new EOFException("压缩包图片数据不完整。");
        }
      }
    }catch(IOException|RuntimeException error){destination.delete();throw error;}
  }
  private void rememberStagedImage(String cacheKey,File file){
    File old=stagedImages.put(cacheKey,file);
    if(old!=null&&!old.equals(file))old.delete();
    long total=0;for(File item:stagedImages.values())total+=item.length();
    Iterator<Map.Entry<String,File>> it=stagedImages.entrySet().iterator();
    while(stagedImages.size()>1&&(stagedImages.size()>MAX_STAGED_IMAGES||total>MAX_STAGED_IMAGE_BYTES)){
      Map.Entry<String,File> oldest=it.next();
      if(oldest.getKey().equals(cacheKey))continue;
      long length=oldest.getValue().length();
      if(oldest.getValue().delete())total-=length;
      it.remove();
    }
  }
  File stageImage(SeekableSource source,String identity,String name,long limit)throws IOException {
    String cacheKey=identity+"\n"+name;
    ZipArchive zip;PageEntry metadata;
    synchronized(this){
      File cached=stagedImages.get(cacheKey);
      if(cached!=null&&cached.isFile())return cached;
      if(!indexes.containsKey(identity))images(source,identity);
      metadata=indexes.get(identity).get(name);
      if(metadata==null)throw new IOException("压缩包图片已不存在或超出读取上限。");
      zip=zipIndex(source,identity);
    }
    if(metadata.nestedArchive!=null){
      try(SeekableSource nested=nestedSource(source,identity,metadata.nestedArchive)){
        return stageImage(nested,childKey(identity,metadata.nestedArchive),metadata.childName,limit);
      }
    }
    if(metadata.size<0||metadata.size>limit)throw new IOException("当前图片超过 "+(limit/(1024*1024))+" MiB 读取上限，请缩小后打开。");
    if(!ultraLargeDirectory.isDirectory()&&!ultraLargeDirectory.mkdirs())throw new IOException("无法创建超大图片缓存。");
    File file=File.createTempFile("ultra-img-",".bin",ultraLargeDirectory);
    copyArchiveEntryToFile(source,name,zip,metadata.ordinal,limit,file);
    synchronized(this){rememberStagedImage(cacheKey,file);}
    return file;
  }
  synchronized File stageCover(SeekableSource source,String key,List<String> chain,long limit)throws IOException {
    if(chain.isEmpty())throw new IOException("压缩包封面路径无效。");
    String image=chain.get(chain.size()-1);
    String cacheKey=key+"\n@cover:"+coverIdentity(chain);
    File cached=stagedImages.get(cacheKey);
    if(cached!=null&&cached.isFile())return cached;
    return readCoverLevel(source,key,chain.subList(0,chain.size()-1),0,(level,id)->{
      PageEntry entry=rawIndex(level,id).get(image);
      if(entry==null)throw new FileNotFoundException("压缩包图片已不存在。");
      if(entry.size<0||entry.size>limit)throw new IOException("当前图片超过 "+(limit/(1024*1024))+" MiB 读取上限，请缩小后打开。");
      if(!ultraLargeDirectory.isDirectory()&&!ultraLargeDirectory.mkdirs())throw new IOException("无法创建超大图片缓存。");
      ZipArchive zip=zipIndex(level,id);
      File file=File.createTempFile("ultra-img-",".bin",ultraLargeDirectory);
      copyArchiveEntryToFile(level,image,zip,entry.ordinal,limit,file);
      rememberStagedImage(cacheKey,file);
      return file;
    });
  }
  byte[] read(SeekableSource source,String identity,String name)throws IOException {
    long epoch=cacheEpoch.get();
    String key=identity+"\n"+name;
    synchronized(this){byte[] cached=pages.get(key);if(cached!=null)return cached;}
    ZipArchive zip;PageEntry metadata;
    synchronized(this){
      if(!indexes.containsKey(identity))images(source,identity);
      metadata=indexes.get(identity).get(name);zip=zipIndex(source,identity);
      if(metadata==null)throw new IOException("压缩包图片已不存在或超出读取上限。");
    }
    if(metadata.nestedArchive!=null){
      try(SeekableSource nested=nestedSource(source,identity,metadata.nestedArchive)){return read(nested,childKey(identity,metadata.nestedArchive),metadata.childName);}
    }
    boolean stored=zip!=null&&zip.isStored(name);
    if(!stored){
      byte[] cached=pageDisk.get(key);
      if(cached!=null){synchronized(this){pageDiskHits++;rememberPage(key,cached,epoch);}return cached;}
    }
    if(zip!=null){
      // pread has an independent cursor. A background ZIP page must not hold
      // the stateful RAR/7z decoder lock while the user requests another page.
      byte[] data=zip.read(source,name,MAX_IMAGE);synchronized(this){pageDecodes++;zipRandomReads++;rememberPage(key,data,epoch);}
      if(!stored&&retainPages&&caching.get()&&epoch==cacheEpoch.get()){
        long diskEpoch=pageDisk.epoch();
        zipWrites.execute(()->{
          synchronized(pageDisk){
            if(caching.get()&&epoch==cacheEpoch.get()&&diskEpoch==pageDisk.epoch())pageDisk.put(key,data);
          }
        });
      }
      return data;
    }
    int ordinal=metadata.ordinal;
    synchronized(this){
    byte[] cached=pages.get(key);if(cached!=null)return cached;
    try {
      if(reader==null||!identity.equals(currentKey)||ordinal<nextOrdinal) {
        closeReader();reader=open(source);currentKey=identity;nextOrdinal=0;
      }
      long entry=0;
      while(nextOrdinal<=ordinal) {
        entry=Archive.readNextHeader(reader.archive);
        if(entry==0)throw new IOException("压缩包图片已不存在。");
        nextOrdinal++;
      }
      checkEncryption(entry);
      if(!name.equals(name(entry)))throw new IOException("压缩包内容已改变，请重新打开漫画。");
      byte[] data=readEntry(reader.archive,entry);
        pageDecodes++;
        rememberPage(key,data,epoch);
        if(retainPages&&caching.get()&&epoch==cacheEpoch.get())pageDisk.put(key,data);
        return data;
    } catch(IOException error) { closeReader();throw friendly(error); }
    }
  }
  /** Optional headers must never restart a sequential RAR/7z reader. */
  ImageInput headerStream(SeekableSource source,String identity,String name,long limit)throws IOException{
    String key=identity+"\n"+name;
    byte[] cached;
    synchronized(this){cached=pages.get(key);}
    if(cached==null)cached=pageDisk.get(key);
    if(cached!=null)return new ImageInput(new ByteArrayInputStream(cached),cached.length,limit,null);
    PageEntry metadata;
    synchronized(this){
      if(zipIndex(source,identity)==null)return null;
      if(!indexes.containsKey(identity))images(source,identity);
      metadata=indexes.get(identity).get(name);
    }
    if(metadata!=null&&metadata.nestedArchive!=null){
      SeekableSource nested=nestedSource(source,identity,metadata.nestedArchive);
      try{
        ImageInput input=headerStream(nested,childKey(identity,metadata.nestedArchive),metadata.childName,limit);
        if(input!=null)return input.own(nested);
        nested.close();return null;
      }catch(IOException|RuntimeException error){nested.close();throw error;}
    }
    return stream(source,identity,name,limit);
  }
  /** Independent stream lifetime: WebView can close it on page changes. */
  ImageInput stream(SeekableSource source,String identity,String name,long limit)throws IOException{
    ZipArchive zip;PageEntry metadata;
    synchronized(this){if(!indexes.containsKey(identity))images(source,identity);metadata=indexes.get(identity).get(name);zip=zipIndex(source,identity);}
    if(metadata==null)throw new FileNotFoundException("压缩包图片已不存在。");
    if(metadata.nestedArchive!=null){
      SeekableSource nested=nestedSource(source,identity,metadata.nestedArchive);
      try{return stream(nested,childKey(identity,metadata.nestedArchive),metadata.childName,limit).own(nested);}catch(IOException|RuntimeException error){nested.close();throw error;}
    }
    if(zip!=null)return zip.stream(source,name,limit);
    Handle handle=open(source);
    try{
      long entry=0;for(int ordinal=0;ordinal<=metadata.ordinal;ordinal++){entry=Archive.readNextHeader(handle.archive);if(entry==0)throw new FileNotFoundException("压缩包图片已不存在。");}
      checkEncryption(entry);if(!name.equals(name(entry)))throw new IOException("压缩包内容已改变，请重新打开漫画。");
      long length=ArchiveEntry.size(entry);if(length<0||length>limit)throw new IOException("动图超过 256 MiB 读取上限，请缩小后打开。");
      InputStream input=new InputStream(){
        final ByteBuffer buffer=ByteBuffer.allocateDirect(65536);
        @Override public int read()throws IOException{byte[] one=new byte[1];return read(one,0,1)<0?-1:one[0]&255;}
        @Override public int read(byte[] bytes,int offset,int size)throws IOException{
          if(size==0)return 0;if(Thread.currentThread().isInterrupted())throw new IOException("图片读取已取消。");
          buffer.clear();buffer.limit(Math.min(size,buffer.capacity()));Archive.readData(handle.archive,buffer);int n=buffer.position();
          if(n==0)return -1;buffer.flip();buffer.get(bytes,offset,n);return n;
        }
        @Override public void close()throws IOException{handle.close();}
      };
      return new ImageInput(input,length,limit,null);
    }catch(IOException|RuntimeException error){handle.close();throw error;}
  }
  private void rememberPage(String key,byte[] data,long epoch) {
    if(!caching.get()||epoch!=cacheEpoch.get())return;
    if(data.length>CACHE_BYTES/2)return;
    byte[] old=pages.put(key,data);cachedBytes+=data.length-(old==null?0:old.length);
    while(cachedBytes>CACHE_BYTES||pages.size()>12){String first=pages.keySet().iterator().next();cachedBytes-=pages.remove(first).length;}
  }
  private LinkedHashMap<String,PageEntry> loadIndex(String key) {
    byte[] cached=disk.get("raw4\n"+key);if(cached==null)return null;
    try {
      JSONArray rows=new JSONArray(new String(cached,StandardCharsets.UTF_8));
      if(rows.length()>MAX_ENTRIES)return null;
      LinkedHashMap<String,PageEntry> result=new LinkedHashMap<>();
      MetadataBudget names=new MetadataBudget();
      for(int i=0;i<rows.length();i++){
        JSONArray row=rows.getJSONArray(i);String name=row.getString(0);int ordinal=row.getInt(1);
        // Rebuild older indexes without sizes before enforcing the flattened limit.
        if(row.length()!=4)return null;
        long size=row.getLong(3);if(size<0||size>MAX_TOTAL)return null;
        Long modifiedAt=row.isNull(2)?null:row.getLong(2);
        names.add(name);
        if((!image(name)&&!archive(name))||ordinal<0||ordinal>=MAX_ENTRIES||result.put(name,new PageEntry(ordinal,modifiedAt,size))!=null)return null;
      }
      return result;
    }catch(Exception invalid){return null;}
  }
  private void saveIndex(String key,Map<String,PageEntry> index) {
    JSONArray rows=new JSONArray();for(Map.Entry<String,PageEntry> entry:index.entrySet())rows.put(new JSONArray().put(entry.getKey()).put(entry.getValue().ordinal).put(entry.getValue().modifiedAt==null?JSONObject.NULL:entry.getValue().modifiedAt).put(entry.getValue().size));
    disk.put("raw4\n"+key,rows.toString().getBytes(StandardCharsets.UTF_8));
  }
  private interface CoverRead<T>{T read(SeekableSource source,String key)throws IOException;}
  private <T> T readCoverLevel(SeekableSource source,String key,List<String> containers,int depth,CoverRead<T> read)throws IOException{
    if(depth==containers.size())return read.read(source,key);
    if(depth>=3)throw new IOException("压缩包嵌套超过 3 层，请解压一层后打开。");
    String child=containers.get(depth);
    if(!archive(child)||!rawIndex(source,key).containsKey(child))throw new FileNotFoundException("内层压缩包已不存在。");
    try(SeekableSource nested=nestedSource(source,key,child)){
      return readCoverLevel(nested,childKey(key,child),containers,depth+1,read);
    }
  }
  synchronized List<String> coverEntries(SeekableSource source,String key,List<String> containers)throws IOException{
    return readCoverLevel(source,key,containers,0,(level,id)->new ArrayList<>(rawIndex(level,id).keySet()));
  }
  synchronized byte[] readCover(SeekableSource source,String key,List<String> chain)throws IOException{
    String image=chain.get(chain.size()-1);
    return readCoverLevel(source,key,chain.subList(0,chain.size()-1),0,(level,id)->{
      ZipArchive zip=zipIndex(level,id);
      return zip==null?entry(level,image,MAX_IMAGE):zip.read(level,image,MAX_IMAGE);
    });
  }
  static String coverIdentity(List<String> chain){
    if(chain.size()==1)return chain.get(0);
    List<String> encoded=new ArrayList<>();
    for(String name:chain)encoded.add(encoded(name));
    return NESTED_PREFIX+String.join("/",encoded);
  }
  static byte[] entry(SeekableSource source,String name,long limit)throws IOException {
    try(Handle handle=open(source)){
      long entry;int count=0;
      while((entry=Archive.readNextHeader(handle.archive))!=0){
        if(++count>MAX_ENTRIES)throw new IOException("压缩包条目过多。");
        if(!name.equals(name(entry)))continue;
        checkEncryption(entry);
        if(ArchiveEntry.size(entry)>limit)throw new IOException("电子书章节或图片过大。");
        return readEntry(handle.archive,entry,limit);
      }
      throw new IOException("电子书章节或图片不存在。");
    }
  }
  private static byte[] readEntry(long handle,long entry)throws IOException {
    return readEntry(handle,entry,MAX_IMAGE);
  }
  private static byte[] readEntry(long handle,long entry,long limit)throws IOException {
    return readEntryBytes(ArchiveEntry.size(entry),limit,target->Archive.readData(handle,target));
  }
  interface ChunkReader { void read(ByteBuffer target)throws IOException; }
  static byte[] readEntryBytes(long expected,long limit,ChunkReader reader)throws IOException {
    if(expected<0||expected>limit||expected>Integer.MAX_VALUE)throw new IOException("文件内容超过手机端读取上限。");
    byte[] data=new byte[(int)expected];
    ByteBuffer target=ByteBuffer.allocateDirect(65536);
    int offset=0;
    while(true){
      target.clear();reader.read(target);
      int count=target.position();
      if(count==0)break;
      if(count>data.length-offset)throw new IOException("压缩包图片数据超出声明大小。");
      target.flip();target.get(data,offset,count);offset+=count;
    }
    if(offset!=data.length)throw new EOFException("压缩包图片数据不完整。");
    return data;
  }
  synchronized void forget(String path) {
    if(currentKey!=null&&matches(currentKey,path))closeReader();
    indexes.keySet().removeIf(key->matches(key,path));
    indexNameBytes.keySet().retainAll(indexes.keySet());
    zipIndexes.keySet().retainAll(indexes.keySet());
    Iterator<Map.Entry<String,byte[]>> it=pages.entrySet().iterator();
    while(it.hasNext()){Map.Entry<String,byte[]> entry=it.next();if(matches(entry.getKey(),path)){cachedBytes-=entry.getValue().length;it.remove();}}
    Iterator<Map.Entry<String,File>> stagedIt=stagedImages.entrySet().iterator();
    while(stagedIt.hasNext()){Map.Entry<String,File> entry=stagedIt.next();if(matches(entry.getKey(),path)){entry.getValue().delete();stagedIt.remove();}}
  }
  private boolean matches(String key,String path){return key.startsWith(path+"\n")||key.startsWith(path+"/");}
  synchronized void release(){closeReader();pages.clear();cachedBytes=0;for(File file:nestedFiles.values())file.delete();nestedFiles.clear();for(File file:stagedImages.values())file.delete();stagedImages.clear();clearStagedImageFiles();}
  private void closeReader() {
    if(reader!=null){try{reader.close();}catch(IOException ignored){}reader=null;}
    currentKey=null;nextOrdinal=0;
  }
  @Override public synchronized void close(){cacheEpoch.incrementAndGet();zipWrites.shutdownNow();closeReader();indexes.clear();indexNameBytes.clear();zipIndexes.clear();pages.clear();cachedBytes=0;for(File file:nestedFiles.values())file.delete();nestedFiles.clear();for(File file:stagedImages.values())file.delete();stagedImages.clear();clearStagedImageFiles();}
}

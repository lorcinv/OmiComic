package io.github.lorcinv.omicomic;

import android.content.*;
import android.database.Cursor;
import android.graphics.*;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.AtomicFile;
import android.util.Base64;
import android.webkit.WebResourceResponse;
import org.json.*;
import org.xmlpull.v1.XmlPullParser;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;

final class LocalLibrary {
  interface ReaderPreviewSource {byte[] preview(String url)throws Exception;}
  static final class ReaderPreview {
    final byte[] bytes;final boolean oriented;
    ReaderPreview(byte[] bytes,boolean oriented){this.bytes=bytes;this.oriented=oriented;}
  }
  private volatile ReaderPreviewSource readerPreviewSource;
  // Only admission of cold previews waits. Body workers never wait for the
  // preview lock, and a warm bitmap or disk hit bypasses this gate entirely.
  static final class BodyPriority {
    private int active;
    synchronized Closeable enter(){
      active++;
      return ()->{synchronized(this){if(--active==0)notifyAll();}};
    }
    synchronized boolean busy(){return active!=0;}
    synchronized void wake(){notifyAll();}
    synchronized void awaitIdle()throws InterruptedException{while(active!=0)wait();}
    synchronized boolean awaitIdle(java.util.function.BooleanSupplier cancelled)throws InterruptedException{
      while(active!=0){if(cancelled.getAsBoolean())return false;wait(50);}
      return !cancelled.getAsBoolean();
    }
  }
  private final BodyPriority bodies=new BodyPriority();
  private final java.util.concurrent.atomic.AtomicLong previewGeneration=new java.util.concurrent.atomic.AtomicLong();
  private final java.util.concurrent.atomic.AtomicLong previewRequestSeq=new java.util.concurrent.atomic.AtomicLong();
  private final java.util.concurrent.ConcurrentHashMap<String,Long> cancelledPreviewAt=new java.util.concurrent.ConcurrentHashMap<>();
  Closeable foregroundBody(){return bodies.enter();}
  void awaitPreviewTurn()throws InterruptedException{bodies.awaitIdle();}
  boolean awaitPreviewTurn(java.util.function.BooleanSupplier cancelled)throws InterruptedException{
    return bodies.awaitIdle(cancelled);
  }
  void cancelPendingPreviews(){previewGeneration.incrementAndGet();cancelledPreviewAt.clear();bodies.wake();}
  void cancelPreview(String url){
    if(url==null||url.isEmpty())return;
    Uri uri=Uri.parse(url);
    String path=uri.getPath();
    if(path==null||!path.startsWith("/media/"))return;
    String key=uri.getLastPathSegment();
    if(key==null||key.isEmpty())return;
    long seq=previewRequestSeq.get();
    cancelledPreviewAt.put(key,seq);
    if(cancelledPreviewAt.size()>256){
      long cutoff=seq-128;
      cancelledPreviewAt.entrySet().removeIf(entry->entry.getValue()<cutoff);
    }
    bodies.wake();
  }
  private boolean isPreviewCancelled(String key,long previewGen,long reqSeq){
    if(closed||previewGen!=previewGeneration.get())return true;
    Long cancelledAt=cancelledPreviewAt.get(key);
    return cancelledAt!=null&&cancelledAt>=reqSeq;
  }

  // Share only authorized, signature-matched pages. FutureTask runs on the
  // existing caller's worker; no executor, queue or extra byte budget.
  static final class ArchivePages {
    private final Map<List<String>,FutureTask<byte[]>> reads=new HashMap<>();
    private final Map<List<String>,FutureTask<ImageAnimation.Info>> probes=new LinkedHashMap<>(32,.75f,true);
    private final Map<List<String>,java.lang.ref.WeakReference<byte[]>> handoff=new LinkedHashMap<>();
    private static <T> T join(FutureTask<T> task)throws Exception{
      try{return task.get();}
      catch(ExecutionException failed){
        Throwable cause=failed.getCause();
        if(cause instanceof Error)throw (Error)cause;
        if(cause instanceof Exception)throw (Exception)cause;
        throw new IOException(cause);
      }
    }
    byte[] read(List<String> key,Callable<byte[]> load)throws Exception{
      FutureTask<byte[]> task;
      synchronized(this){
        java.lang.ref.WeakReference<byte[]> ref=handoff.remove(key);
        byte[] ready=ref==null?null:ref.get();if(ready!=null)return ready;
        task=reads.computeIfAbsent(key,k->new FutureTask<>(load));
      }
      try{task.run();return join(task);}
      finally{if(task.isDone())synchronized(this){reads.remove(key,task);}}
    }
    ImageAnimation.Info probe(List<String> key,Callable<ImageAnimation.Info> inspect)throws Exception{
      FutureTask<ImageAnimation.Info> task;
      synchronized(this){task=probes.computeIfAbsent(key,k->new FutureTask<>(inspect));}
      try{task.run();return join(task);}
      catch(Exception|Error failure){if(task.isDone())synchronized(this){probes.remove(key,task);}throw failure;}
      finally{
        synchronized(this){
          Iterator<FutureTask<ImageAnimation.Info>> it=probes.values().iterator();
          while(probes.size()>512&&it.hasNext())if(it.next().isDone())it.remove();
        }
      }
    }
    ImageAnimation.Info inspectJpeg(List<String> key,Callable<byte[]> load)throws Exception{
      return inspectImage(key,load);
    }
    ImageAnimation.Info inspectImage(List<String> key,Callable<byte[]> load)throws Exception{
      byte[] bytes=read(key,load);
      // The extension is a hint only. Inspect the actual container, including
      // mislabeled GIF/APNG/WebP, before passing any bitmap to the surface.
      try(ImageInput input=new ImageInput(new ByteArrayInputStream(bytes),bytes.length,MAX_IMAGE,null)){
        ImageAnimation.Info info=ImageAnimation.inspect(input);
        if(info==null)synchronized(this){
          handoff.put(key,new java.lang.ref.WeakReference<>(bytes));
          while(handoff.size()>12)handoff.remove(handoff.keySet().iterator().next());
        }
        return info;
      }
    }
    synchronized void clear(){handoff.clear();probes.clear();}
  }
  private final ArchivePages archivePages=new ArchivePages();
  private List<String> archiveKey(Media m,Entry entry)throws IOException{
    if(!identity(entry).equals(m.identity))throw new IOException("文件已改变，请刷新目录。");
    return Arrays.asList(m.path,m.inner,m.identity,Long.toString(mediaEpoch));
  }
  private final Context context;
  private final ContentResolver resolver;
  private final SharedPreferences grants;
  private final AtomicFile dataFile;
  private final AtomicFile viewMemoryFile;
  private final Object dataLock=new Object();
  private final DirectoryIndex directoryIndex;
  private final java.util.concurrent.ExecutorService indexWrites=java.util.concurrent.Executors.newSingleThreadExecutor();
  private final File cache;
  private final Object metadataLock=new Object(), copyLock=new Object(), previewLock=new Object();
  private final Map<String,Entry> entries=new LinkedHashMap<String,Entry>(64,.75f,true);
  private final Map<String,List<Entry>> directories=new LinkedHashMap<String,List<Entry>>(8,.75f,true);
  private final Map<String,Long> directoryTimes=new HashMap<>();
  private final Map<String,Integer> pageCounts=Collections.synchronizedMap(new LinkedHashMap<>());
  private final java.util.concurrent.locks.ReentrantReadWriteLock fileAccess=new java.util.concurrent.locks.ReentrantReadWriteLock(true);
  private final DiskCache thumbnails;
  private final DiskCache readerPages;
  private final DiskCache readerRasters;
  private final java.util.concurrent.ScheduledExecutorService readerCleanup=java.util.concurrent.Executors.newSingleThreadScheduledExecutor();
  private final java.util.concurrent.Future<?> readerStartupCleanup;
  // Guarded by dataLock. The startup sweep never holds it during disk I/O.
  private long readerPageLimit=384L*1024*1024;
  private boolean readerPagesReady;
  private final java.util.concurrent.atomic.AtomicLong readerSessionEpoch=new java.util.concurrent.atomic.AtomicLong();
  private final java.util.concurrent.atomic.AtomicBoolean readerSessionActive=new java.util.concurrent.atomic.AtomicBoolean();
  private final DiskCache folderCovers;
  private final Object coverLock=new Object();
  private final Map<String,CoverScan> coverScans=new LinkedHashMap<String,CoverScan>(16,.75f,true);
  private volatile long metadataGeneration;
  private long folderCoverHits,folderCoverSteps,pdfCoverHits,pdfCoverRenders;
  private volatile boolean closed;
  private volatile String cacheSession=UUID.randomUUID().toString();
  private volatile long mediaEpoch;
  private long directoryQueries,copiedBytes,directoryIndexHits,uriIndexHits;
  private long scannerQueries,scannerIndexHits,scannerBatches,scannerBytes,scannerLockWaitNanos,scannerLockNanos,resolveQueries;
  private volatile boolean catalogPaused;
  private volatile long foregroundUntil;
  private final java.util.concurrent.atomic.AtomicInteger foregroundTasks=new java.util.concurrent.atomic.AtomicInteger();
  private final java.util.concurrent.atomic.AtomicInteger navigationTasks=new java.util.concurrent.atomic.AtomicInteger();
  private volatile android.os.CancellationSignal catalogQuery;
  void pauseCatalog(boolean paused){catalogPaused=paused;if(paused){android.os.CancellationSignal query=catalogQuery;if(query!=null)query.cancel();}}
  private void foregroundActivity(){foregroundUntil=System.currentTimeMillis()+220;android.os.CancellationSignal query=catalogQuery;if(query!=null)query.cancel();}
  private final Map<String,Doc> documents=new java.util.concurrent.ConcurrentHashMap<>();
  private final Map<String,Media> media=new LinkedHashMap<>();
  private final NativeArchives nativeArchives,previewArchives;
  private static final long MAX_FILE=1024L*1024*1024,MAX_IMAGE=64L*1024*1024;
  static final long MAX_NORMAL_PIXELS=ReaderBitmapDecoder.MAX_NORMAL_PIXELS;
  static final long MAX_ULTRA_LARGE_PIXELS=ReaderBitmapDecoder.MAX_ULTRA_LARGE_PIXELS;
  static final int MAX_ULTRA_LARGE_EDGE=ReaderBitmapDecoder.MAX_ULTRA_LARGE_EDGE;
  static final long MAX_ULTRA_LARGE_IMAGE=ReaderBitmapDecoder.MAX_ULTRA_LARGE_IMAGE;
  static final long ULTRA_LARGE_PROBE_BYTES=32L*1024*1024;
  static final java.util.concurrent.locks.ReentrantLock ULTRA_LARGE_DECODE_LOCK=ReaderBitmapDecoder.ULTRA_LARGE_DECODE_LOCK;
  static boolean isNormalPixelBounds(int w,int h){return ReaderBitmapDecoder.isNormalPixelBounds(w,h);}
  static boolean isUltraLargePixelBounds(int w,int h){return ReaderBitmapDecoder.isUltraLargePixelBounds(w,h);}
  static void lockUltraLarge(ReaderBitmapDecoder.Check check)throws IOException{ReaderBitmapDecoder.lockUltraLarge(check);}
  static final class UltraLargeSource {
    final Uri uri;final File file;final byte[] bytes;
    final int width,height,orientation;final long byteSize;final String mime;
    UltraLargeSource(Uri uri,File file,byte[] bytes,int width,int height,int orientation,long byteSize,String mime){
      this.uri=uri;this.file=file;this.bytes=bytes;
      this.width=width;this.height=height;this.orientation=orientation;
      this.byteSize=byteSize;this.mime=mime;
    }
    InputStream openStream(ContentResolver resolver)throws IOException{
      if(file!=null)return new FileInputStream(file);
      if(bytes!=null)return new ByteArrayInputStream(bytes);
      if(uri==null)throw new FileNotFoundException("图片来源不可用。");
      InputStream stream=resolver.openInputStream(uri);
      if(stream==null)throw new FileNotFoundException("图片读取失败。");
      return stream;
    }
    BitmapRegionDecoder openRegionDecoder(ContentResolver resolver)throws IOException{
      if(file!=null)return BitmapRegionDecoder.newInstance(file.getAbsolutePath(),false);
      if(bytes!=null)return BitmapRegionDecoder.newInstance(bytes,0,bytes.length,false);
      try(InputStream stream=openStream(resolver)){
        return BitmapRegionDecoder.newInstance(stream,false);
      }
    }
    android.graphics.ImageDecoder.Source createImageDecoderSource(ContentResolver resolver){
      if(file!=null)return android.graphics.ImageDecoder.createSource(file);
      if(bytes!=null)return android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(bytes));
      return android.graphics.ImageDecoder.createSource(resolver,uri);
    }
  }
  ContentResolver contentResolver(){return resolver;}
  private static final int COVER_MIN_EDGE=480, COVER_MAX_EDGE=600, COVER_JPEG_QUALITY=82;
  private static final int PREVIEW_MAX_EDGE=480, PREVIEW_JPEG_QUALITY=82;
  private final java.util.concurrent.Semaphore filmstripPreviewPermits=new java.util.concurrent.Semaphore(3,true);
  private static String previewCacheKey(String key,boolean cover){return cover?key:key+":p2";}
  private static final String[] COLUMNS={DocumentsContract.Document.COLUMN_DOCUMENT_ID,DocumentsContract.Document.COLUMN_DISPLAY_NAME,DocumentsContract.Document.COLUMN_MIME_TYPE,DocumentsContract.Document.COLUMN_SIZE,DocumentsContract.Document.COLUMN_LAST_MODIFIED};
  private static final class Entry {String name,path,mime;Uri uri;long size,modified,cachedAt;boolean directory;}
  private static final class Media {Doc pdfDoc;int pdfPage;String fitAxis;File encodedFile;String encodedKey,bodyUrl;android.graphics.Rect region;int targetWidth;String path,inner,identity;boolean preview,cover;List<String> archiveCover;Media(String p,String i,boolean t,String id){path=p;inner=i;preview=t;identity=id;}}
  private static final class Doc {String path;SeekableSource source;ZipArchive epubZip;PdfRenderer pdf;PdfRenderer.Page detailPage;int detailPageIndex=-1;long detailPageUse;int pdfPageCount;final Map<Integer,int[]> pdfSizes=new java.util.concurrent.ConcurrentHashMap<>();boolean closed;File imageDirectory;List<String> chapters=new ArrayList<>();final Map<String,String> epubNavigation=new LinkedHashMap<>();}
  private static final class ScanStep {
    static final int STAGE_ENTER=0, STAGE_FALLBACK=1, STAGE_BOOKS=2;
    final Entry entry; final int stage;
    ScanStep(Entry entry, int stage){this.entry=entry;this.stage=stage;}
  }
  private static final class CoverScan {
    final Deque<ScanStep> remaining=new ArrayDeque<>();
    final Set<String> visited=new HashSet<>();
    final String version;final JSONObject customCovers;final long started=System.currentTimeMillis();Integer count;long byteSize;boolean failed;
    Entry candidateFolder;
    boolean candidateImages;
    String selection;
    CoverScan(Entry root,String version,JSONObject customCovers){remaining.add(new ScanStep(root,ScanStep.STAGE_ENTER));this.version=version;this.customCovers=customCovers;}
  }

  LocalLibrary(Context context){
    this.context=context;resolver=context.getContentResolver();grants=context.getSharedPreferences("omi-grants",0);
    dataFile=new AtomicFile(new File(context.getFilesDir(),"omicomic-data.json"));
    viewMemoryFile=new AtomicFile(new File(context.getFilesDir(),"omicomic-view-memory-v2.json"));
    directoryIndex=new DirectoryIndex(context);
    cache=new File(context.getCacheDir(),"reader");cache.mkdirs();
    mediaEpoch=context.getSharedPreferences("omi-cache",0).getLong("mediaEpoch",0);
    // Keep derived caches across restarts, keyed by granted URI + size + modification time.
    thumbnails=new DiskCache(new File(context.getCacheDir(),"covers"),128L*1024*1024);
    readerPages=new DiskCache(new File(context.getCacheDir(),"reader-pages"),readerPageLimit,64*1024*1024);
    readerRasters=new DiskCache(new File(context.getCacheDir(),"reader-rasters"),128L*1024*1024,24*1024*1024);
    // Raw pages and non-seekable copies are session scratch, including leftovers
    // from a killed process or the old mixed raw/raster cache.
    folderCovers=new DiskCache(new File(context.getCacheDir(),"folder-covers"),2*1024*1024);
    DiskCache indexCache=new DiskCache(new File(context.getCacheDir(),"archive-indexes"),16*1024*1024);
    nativeArchives=new NativeArchives(indexCache,readerPages,true,new File(context.getCacheDir(),"nested-reader"));previewArchives=new NativeArchives(indexCache,readerPages,false,new File(context.getCacheDir(),"nested-preview"));
    readerStartupCleanup=readerCleanup.submit(()->{
      readerPages.clear();clearSourceCopies();
      synchronized(dataLock){
        readerPages.setLimit(readerPageLimit);
        readerPagesReady=true;
      }
    });
  }
  private void awaitReaderCleanup()throws Exception{readerStartupCleanup.get();}
  private void configureCaches(JSONObject settings){
    if(settings==null)return;
    thumbnails.setLimit(Math.max(64,Math.min(512,settings.optInt("androidThumbnailCacheSizeMb",128)))*1024L*1024);
    long total=Math.max(0,Math.min(2048,settings.optInt("androidReaderDiskCacheSizeMb",512)))*1024L*1024;
    long persistent=Math.min(128L*1024*1024,total/2);
    readerRasters.setLimit(persistent);
    readerPageLimit=total-persistent;
    if(readerPagesReady)readerPages.setLimit(readerPageLimit);
  }
  private JSONObject cacheInfo()throws Exception{return new JSONObject().put("thumbnailBytes",thumbnails.size()).put("thumbnailLimit",thumbnails.limit()).put("readerBytes",readerPages.size()+readerRasters.size()).put("readerLimit",readerPages.limit()+readerRasters.limit()).put("readerTemporaryBytes",readerPages.size()).put("readerRasterBytes",readerRasters.size()).put("readerRasterLimit",readerRasters.limit());}
  void beginReaderSession(){
    foregroundActivity();
    if(!readerSessionActive.getAndSet(true))readerSessionEpoch.incrementAndGet();
    nativeArchives.setCaching(true);previewArchives.setCaching(true);
  }
  void endReaderSession(){
    readerSessionActive.set(false);long epoch=readerSessionEpoch.incrementAndGet();
    cancelPendingPreviews();
    nativeArchives.setCaching(false);previewArchives.setCaching(false);
    readerCleanup.execute(()->{
      fileAccess.writeLock().lock();try{
        if(readerSessionActive.get()||epoch!=readerSessionEpoch.get())return;
        for(Doc doc:documents.values())synchronized(doc){closeDetailPage(doc);}
        archivePages.clear();nativeArchives.release();previewArchives.release();clearSourceCopies();
      }finally{fileAccess.writeLock().unlock();}
      if(!readerSessionActive.get()&&epoch==readerSessionEpoch.get()){
        readerPages.clear(()->readerSessionActive.get()||epoch!=readerSessionEpoch.get());
      }
    });
  }
  private void clearSourceCopies(){File[] files=cache.listFiles();if(files!=null)for(File file:files)if(file.isFile())file.delete();}
  String openExternalFile(Uri uri,String mime,int flags)throws Exception{
    if(uri==null)throw new IOException("没有收到可打开的文件。");
    // A foreign file:// URI must never expose the app's own private files.
    if("file".equals(uri.getScheme())){
      String source=new File(uri.getPath()).getCanonicalPath();
      String storage=android.os.Environment.getExternalStorageDirectory().getCanonicalPath()+File.separator;
      if(!source.startsWith(storage))throw new SecurityException("请通过文件管理器分享此文件。");
    }
    Entry entry=stat(uri,"/");
    String name=ExternalFiles.name(entry.name,ExternalFiles.extension(entry.mime).isEmpty()?mime:entry.mime);
    if(entry.directory||!ExternalFiles.supported(name))throw new IOException("不支持此文件格式。请选择图片、漫画压缩包、PDF、EPUB、MOBI 或 AZW3。");
    if("content".equals(uri.getScheme())){
      boolean persistent=false;
      for(android.content.UriPermission permission:resolver.getPersistedUriPermissions())if(permission.getUri().equals(uri)&&permission.isReadPermission()){persistent=true;break;}
      if(!persistent&&(flags&Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)!=0){
        try{resolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);persistent=true;}catch(SecurityException ignored){}
      }
      if(persistent&&ExternalFiles.supported(entry.name))return addGrant(uri,false);
    }
    // FileProvider grants expire. Keep a durable private copy for recent reading.
    if(entry.size>MAX_FILE)throw new IOException("临时共享文件超过 1 GB，请在 Omi 中通过系统文件选择器打开。");
    File directory=new File(context.getFilesDir(),"external-open/"+hash(uri.toString()).substring(0,32));
    if(!directory.isDirectory()&&!directory.mkdirs())throw new IOException("无法保存共享文件。");
    File target=new File(directory,name);AtomicFile atomic=new AtomicFile(target);FileOutputStream output=null;
    try(InputStream input=resolver.openInputStream(uri)){
      output=atomic.startWrite();copy(input,output,MAX_FILE);atomic.finishWrite(output);output=null;
    }catch(Exception error){if(output!=null)atomic.failWrite(output);throw error;}
    String path=addGrant(Uri.fromFile(target),false);refreshMetadata(path);return path;
  }
  synchronized String addGrant(Uri uri,boolean tree)throws Exception{
    String key=hash(uri.toString()).substring(0,16);
    Uri document=tree?DocumentsContract.buildDocumentUriUsingTree(uri,DocumentsContract.getTreeDocumentId(uri)):uri;
    Entry root=stat(document,"/");
    String path="/local/"+key+"/"+root.name.replace('/','_');
    if(!grants.edit().putString(path,new JSONObject().put("uri",uri.toString()).put("tree",tree).toString()).commit())throw new IOException("目录授权保存失败。");
    return path;
  }
  private String root(String path)throws Exception{
    for(String key:grants.getAll().keySet())if(path.equals(key)||path.startsWith(key+"/"))return key;
    throw new SecurityException("No grant");
  }
  private Entry resolve(String path)throws Exception{
    if(path==null||path.contains("/../")||path.endsWith("/..")||path.contains("\\"))throw new SecurityException("Invalid path");
    String root=root(path); // Check grant membership even for cached entries.
    Entry cached;
    synchronized(metadataLock){
      cached=entries.get(path);
      if(cached!=null&&System.currentTimeMillis()-cached.cachedAt<30000)return cached;
    }
    if(cached!=null){
      try{Entry fresh=stat(cached.uri,path);synchronized(metadataLock){remember(fresh);}return fresh;}
      catch(FileNotFoundException missing){synchronized(metadataLock){entries.remove(path);}}
    }
    // The persisted URI removes per-level provider queries after a process restart.
    // Check the current grant above and stat the document before trusting its identity.
    String indexedUri=directoryIndex.uri(path);
    if(indexedUri!=null){
      try{Entry fresh=stat(Uri.parse(indexedUri),path);if(!fresh.name.equals(path.substring(path.lastIndexOf('/')+1)))throw new FileNotFoundException();uriIndexHits++;synchronized(metadataLock){remember(fresh);}return fresh;}
      catch(FileNotFoundException missing){/* Parent listing resolves a moved/replaced child. */}
    }
    JSONObject grant=new JSONObject(grants.getString(root,"{}"));Uri uri=Uri.parse(grant.getString("uri"));
    boolean tree=grant.getBoolean("tree");if(tree)uri=DocumentsContract.buildDocumentUriUsingTree(uri,DocumentsContract.getTreeDocumentId(uri));
    String current=root;
    if(!path.equals(root)){
      if(!tree)throw new SecurityException("Only this file is authorized");
      for(String part:path.substring(root.length()+1).split("/")){
        if(part.isEmpty()||part.equals(".")||part.equals(".."))throw new SecurityException("Invalid child");
        Entry found=null;
        for(Entry child:children(uri,current))if(child.name.equals(part)){found=child;break;}
        if(found==null)throw new FileNotFoundException(path);uri=found.uri;current=found.path;
      }
    }
    Entry result=stat(uri,path);synchronized(metadataLock){remember(result);}return result;
  }
  private void remember(Entry entry){
    entries.put(entry.path,entry);
    while(entries.size()>32000)entries.remove(entries.keySet().iterator().next());
  }
  private void refreshMetadata(String path){
    directoryIndex.invalidateCatalog(parent(path));directoryIndex.invalidateCatalog(path);
    synchronized(metadataLock){
      metadataGeneration++;
      entries.keySet().removeIf(key->key.equals(path)||key.startsWith(path+"/"));
      directories.keySet().removeIf(key->key.equals(parent(path))||key.equals(path)||key.startsWith(path+"/"));
      directoryTimes.keySet().retainAll(directories.keySet());
    }
  }
  private Entry stat(Uri uri,String path)throws Exception{
    resolveQueries++;
    if("file".equals(uri.getScheme())){
      File file=new File(uri.getPath());if(!file.isFile())throw new FileNotFoundException();
      Entry e=new Entry();e.uri=uri;e.path=path;e.name=file.getName();e.mime="application/octet-stream";e.size=file.length();e.modified=file.lastModified();e.cachedAt=System.currentTimeMillis();return e;
    }
    if(DocumentsContract.isDocumentUri(context,uri)){
      try(Cursor c=resolver.query(uri,COLUMNS,null,null,null)){if(c==null||!c.moveToFirst())throw new FileNotFoundException();return entry(c,uri,path);}
    }
    Entry e=new Entry();e.uri=uri;e.path=path;e.name=uri.getLastPathSegment();e.mime=resolver.getType(uri);e.cachedAt=System.currentTimeMillis();
    // Ordinary FileProviders expose OpenableColumns, not DocumentsContract IDs.
    Cursor metadata;
    try{metadata=resolver.query(uri,COLUMNS,null,null,null);}catch(IllegalArgumentException unsupportedColumns){metadata=resolver.query(uri,null,null,null,null);}
    try(Cursor c=metadata){
      if(c!=null&&c.moveToFirst()){
        int name=c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME),size=c.getColumnIndex(android.provider.OpenableColumns.SIZE),modified=c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
        if(name>=0&&!c.isNull(name))e.name=c.getString(name);if(size>=0&&!c.isNull(size))e.size=c.getLong(size);if(modified>=0&&!c.isNull(modified))e.modified=c.getLong(modified);
      }
    }
    e.name=ExternalFiles.name(e.name,e.mime);e.directory=DocumentsContract.Document.MIME_TYPE_DIR.equals(e.mime);return e;
  }
  private Entry entry(Cursor c,Uri uri,String path){
    Entry e=new Entry();e.uri=uri;e.path=path;e.name=c.getString(1);e.mime=c.getString(2);e.size=c.getLong(3);e.modified=c.getLong(4);e.directory=DocumentsContract.Document.MIME_TYPE_DIR.equals(e.mime);e.cachedAt=System.currentTimeMillis();return e;
  }
  private List<Entry> children(Uri uri,String path)throws Exception{
    long generation;
    synchronized(metadataLock){
      List<Entry> old=directories.get(path);
      if(old!=null&&System.currentTimeMillis()-directoryTimes.get(path)<30000)return old;
      generation=metadataGeneration;
    }
    Entry directory=stat(uri,path);
    String version=directoryVersion(directory);
    JSONArray saved=directory.modified>0?directoryIndex.children(path,version):null;
    if(saved!=null){
      List<Entry> restored=new ArrayList<>();
      try{for(int i=0;i<saved.length();i++){JSONObject row=saved.getJSONObject(i);Entry e=new Entry();e.path=row.getString("path");e.uri=Uri.parse(row.getString("uri"));e.name=row.getString("name");e.mime=row.getString("mime");e.size=row.getLong("size");e.modified=row.getLong("modified");e.directory=row.getBoolean("directory");e.cachedAt=0;if(!e.path.equals(path+"/"+e.name)||e.name.contains("/"))throw new IOException();if(!type(e).equals("unknown"))restored.add(e);}
        restored.sort((a,b)->natural(a.name,b.name));
        synchronized(metadataLock){if(generation==metadataGeneration){for(Entry e:restored)remember(e);directories.put(path,restored);directoryTimes.put(path,System.currentTimeMillis());directoryIndexHits++;return restored;}}
      }catch(Exception invalid){/* Rebuild an invalid derived index. */}
    }
    synchronized(metadataLock){directoryQueries++;}
    // Provider I/O never holds the reader's metadata lock.
    List<Entry> entries=new ArrayList<>();Uri child=DocumentsContract.buildChildDocumentsUriUsingTree(uri,DocumentsContract.getDocumentId(uri));
    try(Cursor c=resolver.query(child,COLUMNS,null,null,null)){
      if(c==null)throw new IOException("目录读取失败。");
      while(c.moveToNext()){
        if(entries.size()>=30000)throw new IOException("目录内容过多，请选择较小的子目录。");
        String name=c.getString(1);if(name==null||name.contains("/")||name.equals(".")||name.equals(".."))continue;
        Entry found=entry(c,DocumentsContract.buildDocumentUriUsingTree(uri,c.getString(0)),path+"/"+name);if(!type(found).equals("unknown"))entries.add(found);
      }
    }
    entries.sort((a,b)->natural(a.name,b.name));
    JSONArray snapshot=snapshot(entries);JSONObject folder=snapshotEntry(directory).put("containsImages",entries.stream().anyMatch(e->image(e.name)&&!e.directory));
    indexWrites.execute(()->{if(!closed&&generation==metadataGeneration){directoryIndex.save(path,version,snapshot);directoryIndex.saveCatalog(path,version,folder,snapshot);}});
    synchronized(metadataLock){
    if(generation!=metadataGeneration)return entries;
    for(Entry item:entries)remember(item);
    directories.put(path,entries);directoryTimes.put(path,System.currentTimeMillis());
    int retained=0;for(List<Entry> items:directories.values())retained+=items.size();
    while(directories.size()>1&&(directories.size()>64||retained>32000)){String oldest=directories.keySet().iterator().next();retained-=directories.remove(oldest).size();directoryTimes.remove(oldest);}
    return entries;
    }

  }
  // Shared by directory listings and NativeArchives. Keep ordinary scans
  // allocation-free and defer locale data until distinct non-ASCII units occur.
  private static final String PUNCTUATION=" !\"#$%&()*,./:;?@[\\]^_`{|}~+<=>'-";
  private static int digit(int c){
    return c>=48&&c<=57?c-48:c>=0xff10&&c<=0xff19?c-0xff10:-1;
  }
  private static int rank(int c){
    if(c<128)return (c>=65&&c<=90)||(c>=97&&c<=122)?2:0;
    if((c>=0x3041&&c<=0x30ff)||(c>=0x31f0&&c<=0x31ff)||(c>=0xff66&&c<=0xff9f))return 3;
    if((c>=0x4e00&&c<=0x9fff)||(c>=0x3400&&c<=0x4dbf)||(c>=0xf900&&c<=0xfaff))return 5;
    Character.UnicodeScript script=Character.UnicodeScript.of(c);
    if(script==Character.UnicodeScript.HAN)return 5;
    if(script==Character.UnicodeScript.LATIN)return 2;
    return Character.isLetter(c)?4:0;
  }
  private static final class NameCollation {
    static ThreadLocal<java.text.Collator> forLocale(Locale locale){
      return ThreadLocal.withInitial(()->{
        java.text.Collator c=java.text.Collator.getInstance(locale);
        c.setStrength(java.text.Collator.PRIMARY);
        return c;
      });
    }
    static final ThreadLocal<java.text.Collator> en=forLocale(Locale.ENGLISH),ja=forLocale(Locale.JAPANESE),zh=forLocale(Locale.CHINA);
  }
  static int natural(String a,String b){
    if(a==b)return 0;
    int i=0,j=0,tie=0;
    while(true){
      int start=i,other=j;
      while(i<a.length()&&(a.charAt(i)=='-'||a.charAt(i)==39))i++;
      while(j<b.length()&&(b.charAt(j)=='-'||b.charAt(j)==39))j++;
      if(tie==0&&(start!=i||other!=j)){
        tie=i-start-(j-other);
        for(int k=0;tie==0&&k<i-start;k++)tie=a.charAt(start+k)-b.charAt(other+k);
      }
      if(i==a.length()||j==b.length())return i<a.length()?1:j<b.length()?-1:tie;
      int x=a.codePointAt(i),y=b.codePointAt(j);
      int dx=digit(x),dy=digit(y);
      if(dx>=0&&dy>=0){
        start=i;other=j;
        while(i<a.length()&&digit(a.charAt(i))==0)i++;
        while(j<b.length()&&digit(b.charAt(j))==0)j++;
        int ia=i,jb=j;
        while(i<a.length()&&digit(a.charAt(i))>=0)i++;
        while(j<b.length()&&digit(b.charAt(j))>=0)j++;
        int c=Integer.compare(i-ia,j-jb);if(c!=0)return c;
        for(int k=0;k<i-ia;k++){
          c=digit(a.charAt(ia+k))-digit(b.charAt(jb+k));
          if(c!=0)return c;
        }
        if(i-start!=j-other)return (j-other)-(i-start);
        continue;
      }
      int next=i+Character.charCount(x),after=j+Character.charCount(y);
      if(x!=y){
        int r=dx>=0?1:rank(x),s=dy>=0?1:rank(y);
        if(r!=s)return r-s;
        if(r==0&&(x<128||y<128)){
          if(x>=128||y>=128)return x-y;
          int order=PUNCTUATION.indexOf(x)-PUNCTUATION.indexOf(y);
          return order!=0?order:x-y;
        }
        int c=r==2&&x<128&&y<128?Character.toLowerCase(x)-Character.toLowerCase(y)
          :(r==5?NameCollation.zh:r==3?NameCollation.ja:NameCollation.en).get().compare(a.substring(i,next),b.substring(j,after));
        if(c!=0)return c;
      }
      i=next;j=after;
    }
  }
  private String extension(String name){int i=name.lastIndexOf('.');return i<0?"":name.substring(i+1).toLowerCase(Locale.ROOT);}
  private boolean image(String name){return Arrays.asList("jpg","jpeg","png","apng","webp","gif","bmp").contains(extension(name));}
  private String type(Entry e){if(e.directory)return "folder";String ext=extension(e.name);if(image(e.name))return "image";if(ext.equals("azw3"))return "mobi";if(ext.equals("pdf")||ext.equals("epub")||ext.equals("mobi"))return ext;if(Arrays.asList("zip","cbz","rar","cbr","7z","cb7").contains(ext))return "archive";return "unknown";}
  private JSONObject item(Entry e)throws Exception{return new JSONObject().put("id",e.path).put("path",e.path).put("name",e.name).put("type",type(e)).put("extension",extension(e.name)).put("size",e.size).put("modifiedAt",e.modified);}
  private JSONObject directory(String path)throws Exception{
    Entry e=resolve(path);if(!e.directory)throw new IOException("这不是一个目录。");JSONArray items=new JSONArray();
    for(Entry child:children(e.uri,path))if(!type(child).equals("unknown"))items.put(item(child));
    return new JSONObject().put("path",path).put("parentPath",path.equals(root(path))?JSONObject.NULL:parent(path)).put("items",items).put("total",items.length());
  }
  private final java.util.concurrent.atomic.AtomicLong catalogEpoch=new java.util.concurrent.atomic.AtomicLong();
  private final Object catalogLock=new Object();
  private static final class CatalogJob {
    final Entry folder;final boolean verify;
    CatalogJob(Entry folder,boolean verify){this.folder=folder;this.verify=verify;}
  }
  private static final class CatalogSession {
    final Deque<CatalogJob> queue=new ArrayDeque<>();
    final Set<String> visited=new HashSet<>(),hidden=new HashSet<>();
    JSONArray pending=new JSONArray(),removed=new JSONArray();int offset,directories,skipped;
  }
  private final Map<String,CatalogSession> catalogs=new LinkedHashMap<String,CatalogSession>(8,.75f,true);
  void cancelCatalog(){catalogEpoch.incrementAndGet();android.os.CancellationSignal query=catalogQuery;if(query!=null)query.cancel();}
  long catalogGeneration(){return catalogEpoch.get();}
  private String directoryVersion(Entry entry){return entry.uri+"\n"+entry.modified+"\n"+entry.size+"\n"+mediaEpoch;}
  private JSONObject snapshotEntry(Entry entry)throws Exception{return new JSONObject().put("path",entry.path).put("uri",entry.uri.toString()).put("name",entry.name).put("mime",entry.mime).put("size",entry.size).put("modified",entry.modified).put("directory",entry.directory);}
  private JSONArray snapshot(List<Entry> entries)throws Exception{JSONArray rows=new JSONArray();for(Entry entry:entries)if(!type(entry).equals("unknown"))rows.put(snapshotEntry(entry));return rows;}
  private Entry restoreEntry(JSONObject row)throws Exception{
    Entry entry=new Entry();entry.path=row.getString("path");entry.uri=Uri.parse(row.getString("uri"));entry.name=row.getString("name");entry.mime=row.getString("mime");entry.size=row.getLong("size");entry.modified=row.getLong("modified");entry.directory=row.getBoolean("directory");entry.cachedAt=0;return entry;
  }
  private List<Entry> restoreChildren(JSONArray rows,String path)throws Exception{
    List<Entry> result=new ArrayList<>();for(int i=0;i<rows.length();i++){Entry entry=restoreEntry(rows.getJSONObject(i));
      if(!entry.path.equals(path+"/"+entry.name)||entry.name.contains("/")||entry.name.equals(".")||entry.name.equals(".."))throw new IOException("Invalid derived index");if(!type(entry).equals("unknown"))result.add(entry);
    }
    result.sort((a,b)->natural(a.name,b.name));
    return result;
  }
  private boolean catalogHidden(String path,Set<String> hidden){
    for(String current=path;;current=parent(current)){if(hidden.contains(current))return true;if(current.lastIndexOf('/')<=0)return false;}
  }
  private List<Entry> catalogChildren(Entry folder,boolean refresh)throws Exception{
    List<Entry> result;
    synchronized(metadataLock){if(!refresh&&directories.containsKey(folder.path)&&System.currentTimeMillis()-directoryTimes.get(folder.path)<30000)return directories.get(folder.path);}
    JSONArray saved=!refresh&&folder.modified>0?directoryIndex.children(folder.path,directoryVersion(folder)):null;
    if(saved!=null){try{result=restoreChildren(saved,folder.path);scannerIndexHits++;return result;}catch(Exception invalid){/* Rebuild only this directory. */}}
    result=new ArrayList<>();Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(folder.uri,DocumentsContract.getDocumentId(folder.uri));
    android.os.CancellationSignal signal=new android.os.CancellationSignal();catalogQuery=signal;
    try{
      if(catalogPaused||foregroundTasks.get()>0||System.currentTimeMillis()<foregroundUntil)throw new android.os.OperationCanceledException();
      scannerQueries++;directoryQueries++;
      try(Cursor cursor=resolver.query(children,COLUMNS,null,null,null,signal)){
        if(cursor==null)throw new IOException("目录读取失败。");
        while(cursor.moveToNext()){
          signal.throwIfCanceled();
          String name=cursor.getString(1);if(name==null||name.contains("/")||name.equals(".")||name.equals(".."))continue;
          Entry found=entry(cursor,DocumentsContract.buildDocumentUriUsingTree(folder.uri,cursor.getString(0)),folder.path+"/"+name);if(!type(found).equals("unknown"))result.add(found);
          if(result.size()>30000)throw new IOException("目录内容过多。");
        }
      }
      result.sort((a,b)->natural(a.name,b.name));
      return result;
    }finally{if(catalogQuery==signal)catalogQuery=null;}
  }
  private JSONObject catalogBatch(JSONObject input)throws Exception{
    String path=input.getString("path");root(path); // Grants remain the authority, including SQLite hits.
    synchronized(catalogLock){
      CatalogSession session=catalogs.get(path);
      if(session==null||input.optBoolean("restart")){
        session=new CatalogSession();session.queue.add(new CatalogJob(resolve(path),false));catalogs.put(path,session);
        while(catalogs.size()>6)catalogs.remove(catalogs.keySet().iterator().next());
        JSONArray hidden=input.optJSONArray("excludedPaths");if(hidden!=null)for(int i=0;i<hidden.length();i++)session.hidden.add(hidden.getString(i));
      }
      JSONArray invalid=input.optJSONArray("invalidatePaths");if(invalid!=null)for(int i=0;i<invalid.length();i++){
        String directory=invalid.getString(i);if(!directory.equals(path)&&!directory.startsWith(path+"/"))continue;
        directoryIndex.invalidateCatalog(directory);
        try{session.queue.addFirst(new CatalogJob(resolve(directory),true));}catch(Exception missing){/* A successful parent refresh removes a missing child. */}
      }
      JSONArray hidden=input.optJSONArray("excludedPaths");if(hidden!=null){session.hidden.clear();for(int i=0;i<hidden.length();i++)session.hidden.add(hidden.getString(i));}
      boolean yielded=false;
      if(session.offset>=session.pending.length()){session.pending=new JSONArray();session.offset=0;}
      int processed=0;long batchStarted=System.currentTimeMillis();
      while(session.pending.length()<128&&!session.queue.isEmpty()&&++processed<=4&&System.currentTimeMillis()-batchStarted<24){
        if(catalogPaused||foregroundTasks.get()>0||System.currentTimeMillis()<foregroundUntil)yielded=true;
        else{
          long waiting=System.nanoTime();
          if(!fileAccess.readLock().tryLock())yielded=true;
          else{
            long held=System.nanoTime();scannerLockWaitNanos+=held-waiting;
            CatalogJob job=session.queue.removeFirst();Entry folder=job.folder;
            try{
              if(closed)throw new IOException("文件服务已关闭。");
              if(catalogHidden(folder.path,session.hidden)||!job.verify&&session.visited.contains(folder.path)){yielded=true;}
              else{
                session.visited.add(folder.path);
                JSONObject saved=directoryIndex.catalog(folder.path);
                List<Entry> children;boolean hasImages=false;JSONArray records;String version=directoryVersion(folder);
                if(saved!=null&&!job.verify&&!input.optBoolean("refresh")){
                  children=restoreChildren(saved.getJSONArray("items"),folder.path);hasImages=saved.getJSONObject("folder").optBoolean("containsImages");
                  scannerIndexHits++;
                  if(System.currentTimeMillis()-saved.optLong("saved")>300000)session.queue.addLast(new CatalogJob(folder,true));
                }else{
                  children=catalogChildren(folder,input.optBoolean("refresh"));for(Entry child:children)if(image(child.name)&&!child.directory)hasImages=true;
                  records=snapshot(children);JSONObject folderRecord=snapshotEntry(folder).put("containsImages",hasImages);
                  // Only complete reads replace persisted children. The same URI
                  // records are available to covers and opens immediately.
                  directoryIndex.saveCatalog(folder.path,version,folderRecord,records);
                  final String dir=folder.path,ver=version;final JSONArray snapshot=records;final long generation=metadataGeneration;
                  indexWrites.execute(()->{if(!closed&&generation==metadataGeneration)directoryIndex.save(dir,ver,snapshot);});
                  if(saved!=null){Set<String> live=new HashSet<>();for(Entry child:children)live.add(child.path);
                    JSONArray old=saved.getJSONArray("items");for(int i=0;i<old.length();i++){String oldPath=old.getJSONObject(i).getString("path");if(!live.contains(oldPath))session.removed.put(oldPath);}
                  }
                }
                session.directories++;
                session.pending.put(item(folder).put("containsImages",hasImages));
                for(Entry child:children){
                  if(catalogHidden(child.path,session.hidden))continue;
                  String kind=type(child);
                  if(child.directory&&!session.visited.contains(child.path))session.queue.addLast(new CatalogJob(child,false));
                  if(kind.equals("image")||kind.equals("unknown"))continue;
                  session.pending.put(item(child));
                }
              }
            }catch(android.os.OperationCanceledException cancelled){if(!job.verify)session.visited.remove(folder.path);session.queue.addFirst(job);yielded=true;}
            catch(InterruptedIOException cancelled){session.queue.addFirst(job);throw cancelled;}
            catch(Exception failed){session.skipped++;directoryIndex.failCatalog(folder.path,snapshotEntry(folder));if(folder.path.equals(path)&&session.directories==0)throw failed;}
            finally{scannerLockNanos+=System.nanoTime()-held;fileAccess.readLock().unlock();}
          }
        }
        if(yielded)break;
      }
      JSONArray items=new JSONArray();int stop=Math.min(session.pending.length(),session.offset+128);
      while(session.offset<stop)items.put(session.pending.get(session.offset++));
      JSONObject result=new JSONObject().put("items",items).put("directories",session.directories).put("skipped",session.skipped)
        .put("scannedAt",System.currentTimeMillis()).put("complete",session.queue.isEmpty()&&session.offset>=session.pending.length()).put("yielded",yielded).put("removedPaths",session.removed);
      session.removed=new JSONArray();if(result.getBoolean("complete")){session.pending=new JSONArray();session.offset=0;}scannerBatches++;scannerBytes+=result.toString().getBytes(StandardCharsets.UTF_8).length;return result;
    }
  }
  private JSONObject scanLibrary(JSONObject input)throws Exception{
    if(input.optBoolean("incremental"))return catalogBatch(input);
    JSONObject request=new JSONObject(input.toString()).put("incremental",true).put("restart",true),batch;
    LinkedHashMap<String,JSONObject> items=new LinkedHashMap<>();long epoch=catalogEpoch.get();
    do{
      if(epoch!=catalogEpoch.get())throw new InterruptedIOException("资源库扫描已取消。");
      batch=catalogBatch(request);request.put("restart",false);
      if(epoch!=catalogEpoch.get())throw new InterruptedIOException("资源库扫描已取消。");
      JSONArray rows=batch.getJSONArray("items");for(int i=0;i<rows.length();i++){JSONObject item=rows.getJSONObject(i);if(!item.getString("path").equals(input.getString("path"))||item.optBoolean("containsImages"))items.put(item.getString("path"),item);}
      if(batch.optBoolean("yielded"))Thread.sleep(25);
    }while(!batch.getBoolean("complete"));
    JSONArray all=new JSONArray();for(JSONObject item:items.values())if(!input.optBoolean("booksOnly")||!item.optString("type").equals("folder")||item.optBoolean("containsImages"))all.put(item);
    return batch.put("items",all);
  }
  JSONObject catalogStats()throws Exception{return new JSONObject().put("scannerQueries",scannerQueries).put("directoryQueries",directoryQueries).put("scannerIndexHits",scannerIndexHits).put("directoryIndexHits",directoryIndexHits).put("uriIndexHits",uriIndexHits).put("resolveQueries",resolveQueries).put("scannerBatches",scannerBatches).put("scannerBytes",scannerBytes).put("scannerLockWaitNanos",scannerLockWaitNanos).put("scannerLockNanos",scannerLockNanos).put("javaUsedBytes",Runtime.getRuntime().totalMemory()-Runtime.getRuntime().freeMemory()).put("nativeBytes",android.os.Debug.getNativeHeapAllocatedSize());}
  private String parent(String path){return path.substring(0,path.lastIndexOf('/'));}
  private String identity(Entry entry){return entry.path+"\n"+entry.uri+"\n"+entry.size+"\n"+entry.modified+(entry.modified>0?"":"\n"+cacheSession);}
  private SeekableSource source(Entry entry,boolean allowCopy)throws Exception{
    SeekableSource direct=SeekableSource.open(resolver,entry.uri);
    if(direct!=null)return direct;
    synchronized(copyLock){
      File target=new File(cache,hash(identity(entry)));
      if(target.isFile()){target.setLastModified(System.currentTimeMillis());return new SeekableSource(target);}
      // A background cover must never download/copy a whole streaming document.
      if(!allowCopy)throw new IOException("此文件提供程序需要先打开漫画才能生成封面。");
      if(entry.size>MAX_FILE)throw new IOException("流式文件提供程序的单本缓存上限为 1 GB，请移至手机本地目录后打开。");
      File partial=new File(cache,target.getName()+".part");
      try(InputStream in=resolver.openInputStream(entry.uri);OutputStream out=new FileOutputStream(partial)){copy(in,out,MAX_FILE);}
      catch(Exception ex){partial.delete();throw ex;}
      if(!partial.renameTo(target))throw new IOException("本地读取缓存保存失败。");
      copiedBytes+=target.length();
      File[] files=cache.listFiles();
      if(files!=null){
        Arrays.sort(files,Comparator.comparingLong(File::lastModified));long total=0;for(File f:files)total+=f.length();
        for(File f:files){if(total<=1536L*1024*1024)break;if(f.equals(target))continue;long length=f.length();if(f.delete())total-=length;}
      }
      return new SeekableSource(target);
    }
  }
  static void copy(InputStream in,OutputStream out,long limit)throws IOException{
    if(in==null)throw new FileNotFoundException();byte[] buffer=new byte[65536];long total=0;int n;
    while((n=in.read(buffer))!=-1){total+=n;if(total>limit)throw new IOException("文件内容超过手机端读取上限。");out.write(buffer,0,n);}
  }
  private byte[] bytes(InputStream in,long limit)throws IOException{try(InputStream stream=in;ByteArrayOutputStream out=new ByteArrayOutputStream()){copy(stream,out,limit);return out.toByteArray();}}
  private List<String> archiveImages(String path)throws Exception{
    Entry entry=resolve(path);
    try(SeekableSource source=source(entry,true)){return nativeArchives.images(source,identity(entry));}
  }
  private JSONObject pages(String path)throws Exception{
    Entry e=stat(resolve(path).uri,path);synchronized(metadataLock){remember(e);}String type=type(e),source=path,title=e.name;JSONArray pages=new JSONArray();String key;
    if(type.equals("folder")||type.equals("image")){
      List<Entry> entries;
      if(type.equals("image")&&path.equals(root(path)))entries=Collections.singletonList(e);
      else{String dir=type.equals("folder")?path:parent(path);Entry d=resolve(dir);entries=children(d.uri,dir);title=d.name;}
      for(Entry page:entries)if(image(page.name)&&!page.directory)pages.put(new JSONObject().put("index",pages.length()).put("name",page.name).put("sourcePath",page.path).put("type","folder-image").put("modifiedAt",page.modified>0?page.modified:null));
      key="folder:"+(type.equals("folder")?path:parent(path));
    }else if(type.equals("archive")){
      for(String name:archiveImages(path))pages.put(new JSONObject().put("index",pages.length()).put("name",NativeArchives.displayName(name)).put("sourcePath",path).put("archiveInnerPath",name).put("type","archive-image").put("modifiedAt",nativeArchives.modifiedAt(identity(e),name)));key="archive:"+path;
    }else if(type.equals("pdf")||type.equals("epub")||type.equals("mobi"))key=type+":"+path;
    else throw new IOException("不支持此文件格式。");
    if(pages.length()==0&&!type.equals("pdf")&&!type.equals("epub")&&!type.equals("mobi"))throw new IOException("NO_IMAGES:未在该文件夹中找到可阅读图片。");
    synchronized(pageCounts){pageCounts.put(identity(e),pages.length());while(pageCounts.size()>256)pageCounts.remove(pageCounts.keySet().iterator().next());}
    return new JSONObject().put("key",key).put("resourceKey",key).put("title",title).put("sourcePath",source).put("sourceType",type).put("pages",pages).put("total",pages.length());
  }
  private String registerMedia(String path,String inner,boolean preview)throws Exception{
    return registerMedia(resolve(path),inner,preview);
  }
  private String registerMedia(Entry entry,String inner,boolean preview)throws Exception{
    return registerMedia(entry,inner,preview,null,false);
  }
  private String registerMedia(Entry entry,String inner,boolean preview,List<String> archiveCover,boolean cover)throws Exception{
    String path=entry.path,identity=identity(entry),key=hash(identity+"\n"+inner+"\n"+preview+(archiveCover==null?"":"\nordered-cover")+(cover?"\ncover-v2":""));
    Media item=new Media(path,inner,preview,identity);item.archiveCover=archiveCover;item.cover=cover;
    synchronized(media){media.put(key,item);while(media.size()>4000)media.remove(media.keySet().iterator().next());}
    return "https://omi.local/media/"+key+"?v="+mediaEpoch;
  }
  void setReaderPreviewSource(ReaderPreviewSource source){readerPreviewSource=source;}
  private byte[] decodedReaderPreview(Media item)throws Exception{
    ReaderPreviewSource source=readerPreviewSource;if(source==null)return null;
    String key=hash(item.identity+"\n"+item.inner+"\nfalse");
    try{return source.preview(item.bodyUrl!=null?item.bodyUrl:"https://omi.local/media/"+key+"?v="+mediaEpoch);}
    catch(Exception|OutOfMemoryError unavailable){return null;/* A derived fast path must not make the actual page unreadable. */}
  }
  WebResourceResponse media(String key)throws Exception{
    foregroundTasks.incrementAndGet();foregroundActivity();
    try{return foregroundMedia(key);}finally{foregroundTasks.decrementAndGet();foregroundActivity();}
  }
  private WebResourceResponse foregroundMedia(String key)throws Exception{
    Media m;synchronized(media){m=media.get(key);}if(m==null)throw new FileNotFoundException();
    // Persisted covers are independent of raw reader scratch cleanup. They must
    // remain paintable while a closed book releases its archives/temporary data.
    if(m.preview){
      if(closed)throw new IOException("文件服务已关闭。");
      byte[] saved=m.cover?null:thumbnails.get(key+":native");if(saved==null)saved=thumbnails.get(previewCacheKey(key,m.cover));
      if(saved!=null)return mediaResponse("image/jpeg",saved);
    }
    awaitReaderCleanup();
    if(m.preview){
      // A reader filmstrip preview can be smaller than a library cover.
      if(m.cover){synchronized(previewLock){awaitPreviewTurn();return mediaResponse(key,m);}}
      // A warm preview must not wait behind a cold solid-archive decoder.
      fileAccess.readLock().lock();try{
        if(closed)throw new IOException("文件服务已关闭。");byte[] saved=thumbnails.get(key+":native");
        if(saved==null)saved=thumbnails.get(previewCacheKey(key,false));if(saved!=null)return mediaResponse("image/jpeg",saved);
        // The visible reader already owns these decoded pixels. Reusing them
        // avoids waiting behind unrelated/solid-archive thumbnail extraction.
        saved=decodedReaderPreview(m);
        if(saved!=null){thumbnails.put(key+":native",saved);return mediaResponse("image/jpeg",saved);}
      }finally{fileAccess.readLock().unlock();}
      // Filmstrip previews always decode crisp 480px thumbnails instead of tiny
      // EXIF stubs, using bounded background permits that yield to foreground bodies.
      final long previewGen=previewGeneration.get();
      final long reqSeq=previewRequestSeq.incrementAndGet();
      final java.util.function.BooleanSupplier cancelled=()->isPreviewCancelled(key,previewGen,reqSeq);
      boolean acquired=false;
      while(!acquired){
        if(cancelled.getAsBoolean())return cancelledPreviewResponse();
        acquired=filmstripPreviewPermits.tryAcquire(50,java.util.concurrent.TimeUnit.MILLISECONDS);
      }
      try{
        if(!bodies.awaitIdle(cancelled))return cancelledPreviewResponse();
        // The body may have completed while this neighbour waited for another
        // preview. Recheck before repeating extraction and decode.
        byte[] shared=decodedReaderPreview(m);
        if(shared!=null){thumbnails.put(key+":native",shared);return mediaResponse("image/jpeg",shared);}
        return mediaResponse(key,m,cancelled);
      }finally{filmstripPreviewPermits.release();}
    }
    return mediaResponse(key,m,null);
  }
  private static WebResourceResponse cancelledPreviewResponse(){
    return MainActivity.response("text/plain",new ByteArrayInputStream(new byte[0]),404,"Cancelled");
  }
  byte[] readerImage(String url)throws Exception{
    awaitReaderCleanup();
    Uri uri=Uri.parse(url);if(!MainActivity.isApp(uri)||!uri.getPath().startsWith("/media/"))throw new SecurityException("Invalid image URL");
    Media item;synchronized(media){item=media.get(uri.getLastPathSegment());}if(item==null||item.preview)throw new FileNotFoundException();
    fileAccess.readLock().lock();try{if(closed)throw new IOException("文件服务已关闭。");return imageBytes(item);}finally{fileAccess.readLock().unlock();}
  }
  ImageAnimation.Info readerAnimation(String url)throws Exception{
    return readerAnimation(url,false);
  }
  ImageAnimation.Info readerAnimation(String url,boolean bodyFollows)throws Exception{
    awaitReaderCleanup();Uri uri=Uri.parse(url);
    if(!MainActivity.isApp(uri)||!uri.getPath().startsWith("/media/"))throw new SecurityException("Invalid image URL");
    Media item;synchronized(media){item=media.get(uri.getLastPathSegment());}if(item==null||item.preview)throw new FileNotFoundException();
    fileAccess.readLock().lock();try{
      if(closed)throw new IOException("文件服务已关闭。");
      // Only the raster caller immediately inspects the complete body bytes.
      // pageImage must still return animation metadata to the web renderer.
      if(bodyFollows&&item.inner==null&&item.encodedFile==null&&item.pdfDoc==null&&item.region==null){
        String name=item.path.toLowerCase(Locale.ROOT);
        if(name.endsWith(".png")||name.endsWith(".webp")){
          Entry entry=resolve(item.path);
          if(!entry.directory&&entry.size>0&&entry.size<=MAX_IMAGE)return null;
        }
      }
      return animationInfo(item);
    }finally{fileAccess.readLock().unlock();}
  }
  static final class JpegHeader {
    final int width,height;
    final byte[] thumbnail;
    JpegHeader(int w,int h,byte[] bytes){width=w;height=h;thumbnail=bytes;}
  }
  // Only inspect a bounded prefix. Never trust an extension, thumbnail size
  // or embedded orientation as the geometry of the source image.
  static JpegHeader jpegHeader(InputStream input)throws IOException{return jpegHeader(input,true);}
  private static JpegHeader jpegHeader(InputStream input,boolean thumbnail)throws IOException{
    byte[] header=new byte[96*1024];
    int length=0;
    while(length<header.length){
      int count=input.read(header,length,header.length-length);
      if(count<=0)break;
      length+=count;
    }
    if(length<4||header[0]!=(byte)255||header[1]!=(byte)216)return null;
    BitmapFactory.Options size=new BitmapFactory.Options();size.inJustDecodeBounds=true;
    BitmapFactory.decodeByteArray(header,0,length,size);
    int w=size.outWidth,h=size.outHeight;
    if(!isUltraLargePixelBounds(w,h))return null;
    android.media.ExifInterface exif=new android.media.ExifInterface(new ByteArrayInputStream(header,0,length));
    int orientation=exif.getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION,1);
    if(orientation!=0&&orientation!=1)return null;
    if(!thumbnail)return new JpegHeader(w,h,null);
    byte[] thumb=embeddedJpeg(header,length);
    if(thumb!=null){
      BitmapFactory.decodeByteArray(thumb,0,thumb.length,size);
      if(!"image/jpeg".equals(size.outMimeType)||Math.min(size.outWidth,size.outHeight)<64
          ||Math.max(size.outWidth,size.outHeight)>512||Math.abs(size.outWidth*(double)h/(size.outHeight*(double)w)-1)>.05)thumb=null;
    }
    return new JpegHeader(w,h,thumb);
  }
  // Stream-backed platform EXIF readers do not consistently expose IFD1.
  // Follow only the standard JPEG offset and length inside a single APP1.
  private static byte[] embeddedJpeg(byte[] data,int length){
    int pos=2;
    while(pos+4<=length&&data[pos]==(byte)255){
      int marker=data[pos+1]&255;
      if(marker==0xda||marker==0xd9)return null;
      int size=((data[pos+2]&255)<<8)|(data[pos+3]&255);
      if(size<2||pos+2+size>length)return null;
      int start=pos+4;
      pos+=2+size;
      if(marker!=0xe1||size<22||data[start]!='E'||data[start+1]!='x'||data[start+2]!='i'||data[start+3]!='f'
          ||data[start+4]!=0||data[start+5]!=0)continue;
      java.nio.ByteBuffer tiff=java.nio.ByteBuffer.wrap(data,start+6,size-8).slice();
      int order=tiff.getShort(0)&65535;
      if(order==0x4949)tiff.order(java.nio.ByteOrder.LITTLE_ENDIAN);
      else if(order!=0x4d4d)return null;
      if(tiff.getShort(2)!=42)return null;
      int first=tiff.getInt(4),limit=tiff.limit();
      if(first<8||first>limit-6)return null;
      int next=first+2+12*(tiff.getShort(first)&65535);
      if(next>limit-4)return null;
      int directory=tiff.getInt(next);
      if(directory<8||directory>limit-2)return null;
      int count=tiff.getShort(directory)&65535,offset=0,bytes=0;
      if(count>(limit-directory-2)/12)return null;
      for(int i=0;i<count;i++){
        int entry=directory+2+12*i;
        if(tiff.getShort(entry+2)!=4||tiff.getInt(entry+4)!=1)continue;
        if(tiff.getShort(entry)==0x201)offset=tiff.getInt(entry+8);
        if(tiff.getShort(entry)==0x202)bytes=tiff.getInt(entry+8);
      }
      if(offset<8||bytes<4||offset>limit-bytes||tiff.get(offset)!=(byte)255||tiff.get(offset+1)!=(byte)216)return null;
      return Arrays.copyOfRange(data,start+6+offset,start+6+offset+bytes);
    }
    return null;
  }
  private JpegHeader pageHeader(Media item,boolean thumbnail){
    if(item==null||item.inner==null||item.cover||!item.inner.toLowerCase(Locale.ROOT).matches(".*[.]jpe?g"))return null;
    fileAccess.readLock().lock();
    try{
      if(closed)return null;
      try(ImageInput input=imageStream(item)){return jpegHeader(input,thumbnail);}
    }catch(Exception unavailable){return null;}
    finally{fileAccess.readLock().unlock();}
  }
  JpegHeader panoramaHeader(String url){
    Media item;synchronized(media){item=media.get(Uri.parse(url).getLastPathSegment());}
    if(item==null||item.cover||item.pdfDoc!=null||item.region!=null)return null;
    String name=(item.inner!=null?item.inner:item.path);
    if(name==null||!name.toLowerCase(Locale.ROOT).matches(".*\\.(jpe?g|png|webp|bmp|avif)"))return null;
    fileAccess.readLock().lock();
    try{
      if(closed)return null;
      try(ImageInput input=panoramaHeaderStream(item)){
        if(input==null)return null;
        if(item.inner!=null&&name.toLowerCase(Locale.ROOT).matches(".*[.]jpe?g"))return jpegHeader(input,false);
        byte[] header=new byte[64*1024];
        int length=0;
        while(length<header.length){
          int count=input.read(header,length,header.length-length);
          if(count<=0)break;
          length+=count;
        }
        if(length<=0)return null;
        BitmapFactory.Options size=new BitmapFactory.Options();size.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(header,0,length,size);
        int w=size.outWidth,h=size.outHeight;
        if(!isUltraLargePixelBounds(w,h))return null;
        if(length>=4&&header[0]==(byte)255&&header[1]==(byte)216){
          int orientation=1;
          try{orientation=new android.media.ExifInterface(new ByteArrayInputStream(header,0,length)).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION,1);}catch(IOException ignored){}
          if(orientation>=5&&orientation<=8){int tmp=w;w=h;h=tmp;}
        }
        return new JpegHeader(w,h,null);
      }
    }catch(Exception unavailable){return null;}
    finally{fileAccess.readLock().unlock();}
  }
  private ImageInput panoramaHeaderStream(Media item)throws Exception{
    if(item.inner==null||item.encodedFile!=null||item.archiveCover!=null)return imageStream(item);
    Entry entry=resolve(item.path);
    if(!identity(entry).equals(item.identity))throw new IOException("文件已改变，请刷新目录。");
    SeekableSource source=source(entry,!item.preview);
    try{
      ImageInput input=(item.preview?previewArchives:nativeArchives).headerStream(source,item.identity,item.inner,ImageInput.MAX_ANIMATION);
      if(input!=null)return input.own(source);
      source.close();return null;
    }catch(Exception error){source.close();throw error;}
  }
  private ImageInput imageStream(Media m)throws Exception{
    if(m.encodedFile!=null)return new ImageInput(new FileInputStream(m.encodedFile),m.encodedFile.length(),ImageInput.MAX_ANIMATION,null);
    Entry entry=resolve(m.path);if(!identity(entry).equals(m.identity))throw new IOException("文件已改变，请刷新目录。");
    if(entry.directory){Entry first=null;for(Entry child:children(entry.uri,entry.path))if(image(child.name)&&!child.directory){first=child;break;}if(first==null)throw new FileNotFoundException();entry=first;}
    String type=type(entry);
    if(m.inner!=null||type.equals("archive")||type.equals("epub")){
      SeekableSource source=source(entry,!m.preview);
      try{
        NativeArchives archives=m.preview?previewArchives:nativeArchives;
        String name=m.inner;
        if(name==null){if(type.equals("epub"))name=epubCover(source);else{List<String> names=archives.images(source,m.identity);if(names.isEmpty())throw new FileNotFoundException();name=names.get(0);}}
        return archives.stream(source,m.identity,name,ImageInput.MAX_ANIMATION).own(source);
      }catch(Exception error){source.close();throw error;}
    }
    if(!image(entry.name))throw new SecurityException();
    return new ImageInput(resolver.openInputStream(entry.uri),entry.size>0?entry.size:-1,ImageInput.MAX_ANIMATION,null);
  }
  private ImageAnimation.Info animationInfo(Media m)throws Exception{
    if(m.pdfDoc!=null||m.region!=null)return null;
    String name=(m.inner!=null?m.inner:m.path).toLowerCase(Locale.ROOT);
    if(m.inner!=null&&m.encodedFile==null&&m.archiveCover==null){
      Entry entry=resolve(m.path);
      List<String> key=archiveKey(m,entry);
      return archivePages.probe(key,()->{
        if(name.endsWith(".jpg")||name.endsWith(".jpeg")||name.endsWith(".png")||name.endsWith(".webp")){
          long archiveEntrySize=-1;
          try(SeekableSource source=source(entry,!m.preview)){
            archiveEntrySize=(m.preview?previewArchives:nativeArchives).entrySize(source,m.identity,m.inner);
          }catch(IOException ignored){}
          if(archiveEntrySize>MAX_IMAGE){
            try(ImageInput input=imageStream(m)){return ImageAnimation.inspect(input);}
          }
          try{return archivePages.inspectImage(key,()->readArchiveEntry(m,entry));}
          catch(IOException tooLargeOrInvalid){
            // The bounded body reader accepts up to 64 MiB. A renamed
            // animation can still be streamed up to the animation limit.
            try(ImageInput input=imageStream(m)){
              ImageAnimation.Info info=ImageAnimation.inspect(input);
              if(info!=null)return info;
            }
            throw tooLargeOrInvalid;
          }
        }
        try(ImageInput input=imageStream(m)){return ImageAnimation.inspect(input);}
      });
    }
    // JPEG/BMP and document rasters keep their existing decode path.
    if(m.encodedFile==null&&!(name.endsWith(".gif")||name.endsWith(".webp")||name.endsWith(".png")||name.endsWith(".apng")||type(resolve(m.path)).equals("archive")||type(resolve(m.path)).equals("epub")||resolve(m.path).directory))return null;
    try(ImageInput input=imageStream(m)){return ImageAnimation.inspect(input);}
  }
  private WebResourceResponse animationResponse(String key,Media m,ImageAnimation.Info info)throws Exception{
    if(!m.preview){
      ImageInput input=imageStream(m);WebResourceResponse result=MainActivity.response(info.mime,input,200,"OK");
      Map<String,String> headers=new HashMap<>(result.getResponseHeaders());headers.put("Cache-Control","private, max-age=86400, immutable");
      if(input.length>=0)headers.put("Content-Length",Long.toString(input.length));result.setResponseHeaders(headers);return result;
    }
    BitmapFactory.Options options=new BitmapFactory.Options();options.inSampleSize=1;
    if(m.cover)options.inSampleSize=coverSampleSize(info.width,info.height);
    else while(Math.max(info.width,info.height)/(options.inSampleSize*2)>=PREVIEW_MAX_EDGE)options.inSampleSize*=2;
    byte[] first;try(ImageInput input=imageStream(m)){first=AnimationPreview.firstFrame(input,info.mime);}
    Bitmap bitmap=BitmapFactory.decodeByteArray(first,0,first.length,options);
    if(bitmap==null)throw new IOException("动图封面无法解码。");
    try{byte[] bytes=encodePreview(bitmap,m.cover);thumbnails.put(previewCacheKey(key,m.cover),bytes);return mediaResponse("image/jpeg",bytes);}finally{bitmap.recycle();}
  }
  static final class DocumentRaster {
    final Bitmap bitmap;final int width,height,sample;final boolean exactFit;
    DocumentRaster(Bitmap bitmap,int width,int height,int sample){this(bitmap,width,height,sample,false);}
    DocumentRaster(Bitmap bitmap,int width,int height,int sample,boolean exactFit){this.bitmap=bitmap;this.width=width;this.height=height;this.sample=sample;this.exactFit=exactFit;}
  }
  private Media documentMedia(String url){
    Uri uri=Uri.parse(url);if(!MainActivity.isApp(uri)||!uri.getPath().startsWith("/media/"))return null;
    synchronized(media){Media item=media.get(uri.getLastPathSegment());return item!=null&&(item.pdfDoc!=null||item.region!=null)&&!item.preview?item:null;}
  }
  boolean isDocumentPage(String url){return documentMedia(url)!=null;}
  boolean isPdfPage(String url){Media item=documentMedia(url);return item!=null&&item.pdfDoc!=null;}
  /** Keep PDF pixels native from render to Canvas. URLs identify pages, not PNGs. */
  DocumentRaster readerDocument(String url,int targetW,int targetH,android.graphics.Rect region,int regionSample)throws Exception{
    return readerDocument(url,targetW,targetH,region,regionSample,false);
  }
  DocumentRaster readerDocument(String url,int targetW,int targetH,android.graphics.Rect region,int regionSample,boolean fitWindow)throws Exception{
    return readerDocument(url,targetW,targetH,region,regionSample,fitWindow,0);
  }
  DocumentRaster readerDocument(String url,int targetW,int targetH,android.graphics.Rect region,int regionSample,boolean fitWindow,float regionDensity)throws Exception{
    Media item=documentMedia(url);if(item==null)return null;
    awaitReaderCleanup();
    fileAccess.readLock().lock();
    try{
      if(closed)throw new IOException("文件服务已关闭。");
      if(item.region!=null){
        Media original=new Media(item.path,item.inner,false,item.identity);original.encodedFile=item.encodedFile;
        byte[] data=imageBytes(original);BitmapRegionDecoder decoder=BitmapRegionDecoder.newInstance(data,0,data.length,false);
        try{
          int width=item.region.width(),height=item.region.height(),sample=1;
          if(region==null){double ratio=Math.max(width/(double)Math.max(1,targetW),height/(double)Math.max(1,targetH));while(sample*2<=ratio)sample*=2;while((long)((width+sample-1)/sample)*((height+sample-1)/sample)>4_000_000L)sample*=2;}else sample=Math.max(1,regionSample);
          android.graphics.Rect area=region==null?new android.graphics.Rect(0,0,width,height):new android.graphics.Rect(region);
          if(!area.intersect(0,0,width,height))throw new IOException("图片区域无效。");
          if((long)((area.width()+sample-1)/sample)*((area.height()+sample-1)/sample)>6_000_000L)throw new IOException("图片区域尺寸超出上限。");
          area.offset(item.region.left,item.region.top);
          return new DocumentRaster(ReaderBitmapDecoder.region(decoder,area,sample,false),width,height,sample);
        }finally{decoder.recycle();}
      }
      Doc doc=item.pdfDoc;
      synchronized(doc){
        if(doc.closed||doc.pdf==null)throw new IOException("文档已关闭。");
        if(doc.detailPage!=null&&doc.detailPageIndex!=item.pdfPage)closeDetailPage(doc);
        if(doc.detailPage==null){doc.detailPage=doc.pdf.openPage(item.pdfPage);doc.detailPageIndex=item.pdfPage;}
        PdfRenderer.Page page=doc.detailPage;
        try{
          // A stable eight-pixels-per-point space supports sharp zoom tiles;
          // only the viewport-sized level is allocated for the first paint.
          int width=Math.multiplyExact(page.getWidth(),8),height=Math.multiplyExact(page.getHeight(),8),sample=Math.max(1,regionSample);
          doc.pdfSizes.put(item.pdfPage,new int[]{page.getWidth(),page.getHeight()});
          android.graphics.Rect area=region==null?new android.graphics.Rect(0,0,width,height):new android.graphics.Rect(region);
          if(!area.intersect(0,0,width,height))throw new IOException("PDF 区域无效。");
          int bitmapW=Math.max(1,(area.width()+sample-1)/sample),bitmapH=Math.max(1,(area.height()+sample-1)/sample);
          // PDF has continuous resolution. Render sharp regions at a level
          // covering physical display pixels instead of rounding up to the
          // next power-of-two bitmap, which can allocate almost four times
          // the necessary pixels. Archive image sampling remains unchanged.
          if(region!=null&&regionDensity>0){bitmapW=Math.max(1,(int)Math.ceil(area.width()*regionDensity));bitmapH=Math.max(1,(int)Math.ceil(area.height()*regionDensity));}
          if(region==null){
            // PDF can render directly at the display size. Power-of-two image
            // sampling otherwise overshoots the budget, then drops below fit
            // resolution and starts a second region render during a drag.
            if(fitWindow){
              // Warm against the whole app window, so hiding its system bars
              // does not immediately require another PDF region. Tiny preview
              // requests keep their own size and never take this body path.
              android.util.DisplayMetrics metrics=context.getResources().getDisplayMetrics();
              targetW=Math.max(targetW,metrics.widthPixels);targetH=Math.max(targetH,metrics.heightPixels);
              if(android.os.Build.VERSION.SDK_INT>=30){try{android.graphics.Rect bounds=((android.view.WindowManager)context.getSystemService(Context.WINDOW_SERVICE)).getCurrentWindowMetrics().getBounds();targetW=Math.max(targetW,bounds.width());targetH=Math.max(targetH,bounds.height());}catch(RuntimeException unavailable){/* Retain the display-metrics fallback. */}}
              else targetH+=Math.round(24*metrics.density);
            }
            // Panorama fills one axis. An ordinary fit-window body is too
            // small and would request another region for each scrolling page.
            double widthScale=Math.max(1,targetW)/(double)width,heightScale=Math.max(1,targetH)/(double)height;
            double scale=Math.min(1d,"width".equals(item.fitAxis)?widthScale:"height".equals(item.fitAxis)?heightScale:Math.min(widthScale,heightScale));
            scale=Math.min(scale,Math.sqrt(6_000_000d/((double)width*height)));
            bitmapW=Math.max(1,(int)Math.round(width*scale));bitmapH=Math.max(1,(int)Math.round(height*scale));
            if((long)bitmapW*bitmapH>6_000_000L){
              bitmapW=Math.max(1,(int)Math.floor(width*scale));bitmapH=Math.max(1,(int)Math.floor(height*scale));
            }
            sample=Math.max(1,(int)Math.ceil(1d/scale));
          }
          if((long)bitmapW*bitmapH>6_000_000L)throw new IOException("PDF 区域尺寸超出上限。");
          Bitmap bitmap=Bitmap.createBitmap(bitmapW,bitmapH,Bitmap.Config.ARGB_8888);
          try{
            bitmap.eraseColor(Color.WHITE);android.graphics.Matrix matrix=new android.graphics.Matrix();
            if(region==null)matrix.setScale(8f*bitmapW/width,8f*bitmapH/height);
            else{float density=regionDensity>0?regionDensity:1f/sample;matrix.setScale(8f*density,8f*density);matrix.postTranslate(-area.left*density,-area.top*density);}
            page.render(bitmap,null,matrix,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
            return new DocumentRaster(bitmap,width,height,sample,region==null);
          }catch(Throwable error){bitmap.recycle();throw error;}
        }finally{
          if(region==null)closeDetailPage(doc);
          else{
            // A pan repeatedly renders the same PDF page. Keep its parsed
            // page briefly, without another renderer or another bitmap cache.
            // Navigation, document close and one second of inactivity release it.
            final long use=++doc.detailPageUse;
            readerCleanup.schedule(()->{synchronized(doc){if(doc.detailPageUse==use)closeDetailPage(doc);}},1,java.util.concurrent.TimeUnit.SECONDS);
          }
        }
      }
    }finally{fileAccess.readLock().unlock();}
  }
  ReaderPreview readerPreview(String url)throws Exception{
    Media item;synchronized(media){item=media.get(Uri.parse(url).getLastPathSegment());}
    // Only an exact page identity is eligible; an archive's unrelated cover is
    // never used for a requested inner page.
    if(item==null)return null;
    String key=hash(item.identity+"\n"+item.inner+"\ntrue");byte[] saved=thumbnails.get(key+":native");
    if(saved!=null)return new ReaderPreview(saved,true);
    saved=thumbnails.get(previewCacheKey(key,false));return saved==null?null:new ReaderPreview(saved,false);
  }
  // v5 excludes the soft Gaussian body rasters produced by 1.1.58. Metadata,
  // reading progress, bookmarks and source files remain valid.
  boolean hasReaderRasters(){return readerRasters.size()>0;}
  private String readerRasterKey(String url,int sample){return "native-source-raster-v6:"+Uri.parse(url).getLastPathSegment()+":"+sample;}
  byte[] readerRaster(String url,int sample){return readerRasters.get(readerRasterKey(url,sample));}
  boolean hasReaderRaster(String url,int sample){return readerRasters.contains(readerRasterKey(url,sample));}
  void saveReaderRaster(String url,int sample,byte[] data){readerRasters.put(readerRasterKey(url,sample),data);}
  long readerRasterEpoch(){return readerRasters.epoch();}
  void persistReaderRaster(String url,int sample,byte[] data,int width,int height,int orientation,long epoch){
    synchronized(readerRasters){
      if(closed||epoch!=readerRasters.epoch())return;
      saveReaderRaster(url,sample,data);saveReaderRasterInfo(url,width,height,orientation);
    }
  }
  JSONObject readerRasterInfo(String url){
    try{
      Media item;synchronized(media){item=media.get(Uri.parse(url).getLastPathSegment());}
      // PDF bases depend on the current viewport, unlike sampled image files.
      // Older releases may have saved a generic PNG level for this same URL.
      if(item==null||item.pdfDoc!=null||!identity(resolve(item.path)).equals(item.identity))return null;
      byte[] saved=readerRasters.get("adaptive-raster-info-v4:"+Uri.parse(url).getLastPathSegment());
      return saved==null?null:new JSONObject(new String(saved,java.nio.charset.StandardCharsets.UTF_8));
    }catch(Exception invalid){return null;}
  }
  void saveReaderRasterInfo(String url,int width,int height,int orientation){
    try{readerRasters.put("adaptive-raster-info-v4:"+Uri.parse(url).getLastPathSegment(),new JSONObject().put("width",width).put("height",height).put("orientation",orientation).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));}catch(JSONException ignored){}
  }
  private WebResourceResponse mediaResponse(String mime,byte[] bytes){
    WebResourceResponse result=MainActivity.response(mime,new ByteArrayInputStream(bytes),200,"OK");
    // URLs include file identity and a refresh generation; WebView can reuse them.
    Map<String,String> headers=new HashMap<>(result.getResponseHeaders());
    headers.put("Cache-Control","private, max-age=86400, immutable");result.setResponseHeaders(headers);return result;
  }
  private byte[] readArchiveEntry(Media m,Entry entry)throws Exception{
    try(SeekableSource source=source(entry,!m.preview)){
      return (m.preview?previewArchives:nativeArchives).read(source,m.identity,m.inner);
    }
  }
  private byte[] imageBytes(Media m)throws Exception{
      if(m.region!=null)return imageRegionBytes(m);
      if(m.encodedFile!=null)return bytes(new FileInputStream(m.encodedFile),8L*1024*1024);
      if(m.pdfDoc!=null)return pdfPageBytes(m);
      Entry entry=resolve(m.path);
      if(m.inner!=null&&m.archiveCover==null){
        Entry archive=entry;
        return archivePages.read(archiveKey(m,archive),()->readArchiveEntry(m,archive));
      }
      if(!identity(entry).equals(m.identity))throw new IOException("文件已改变，请刷新目录。");
      byte[] bytes;
      if(m.inner!=null||type(entry).equals("archive")||type(entry).equals("epub")){
        try(SeekableSource source=source(entry,!m.preview)){
          if(type(entry).equals("epub"))bytes=(m.preview?previewArchives:nativeArchives).read(source,m.identity,m.inner==null?epubCover(source):m.inner);
          else if(m.archiveCover!=null)bytes=previewArchives.readCover(source,m.identity,m.archiveCover);
          else throw new FileNotFoundException("缺少压缩包页码。");
        }
      }else {
        if(entry.directory){
          Entry first=null;for(Entry child:children(entry.uri,entry.path))if(image(child.name)&&!child.directory){first=child;break;}
          if(first==null)throw new IOException("目录中没有图片。");entry=first;
        }
        if(!image(entry.name))throw new SecurityException();
        if(entry.size>0&&entry.size<=MAX_IMAGE){
          bytes=new byte[(int)entry.size];try(InputStream input=resolver.openInputStream(entry.uri)){if(input==null)throw new FileNotFoundException();int done=0;while(done<bytes.length){int count=input.read(bytes,done,bytes.length-done);if(count<0)throw new EOFException("图片数据不完整。");done+=count;}if(input.read()!=-1)throw new IOException("文件已改变，请刷新目录。");}
        }else bytes=bytes(resolver.openInputStream(entry.uri),MAX_IMAGE);
      }
      return bytes;
  }
  private WebResourceResponse mediaResponse(String key,Media m)throws Exception{
    return mediaResponse(key,m,null);
  }
  private static int readStreamOrientation(InputStream input){
    try{
      byte[] prefix=new byte[96*1024];int length=0;
      while(length<prefix.length){int count=input.read(prefix,length,prefix.length-length);if(count<=0)break;length+=count;}
      if(length<4||prefix[0]!=(byte)255||prefix[1]!=(byte)216)return 1;
      int orientation=new android.media.ExifInterface(new ByteArrayInputStream(prefix,0,length)).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION,1);
      return orientation>=1&&orientation<=8?orientation:1;
    }catch(IOException ignored){return 1;}
  }
  private static Bitmap orientPreviewBitmap(Bitmap source,int orientation){
    if(orientation==1)return source;
    Matrix matrix=new Matrix();
    switch(orientation){
      case 2:matrix.setScale(-1,1);break;case 3:matrix.setRotate(180);break;case 4:matrix.setScale(1,-1);break;
      case 5:matrix.setRotate(90);matrix.postScale(-1,1);break;case 6:matrix.setRotate(90);break;
      case 7:matrix.setRotate(-90);matrix.postScale(-1,1);break;case 8:matrix.setRotate(-90);break;
      default:return source;
    }
    Bitmap rotated=Bitmap.createBitmap(source,0,0,source.getWidth(),source.getHeight(),matrix,true);
    if(rotated!=source)source.recycle();
    return rotated;
  }
  private long mediaByteSize(Media m)throws Exception{
    if(m==null||m.pdfDoc!=null||m.region!=null||m.encodedFile!=null)return -1;
    Entry entry=resolve(m.path);
    if(!identity(entry).equals(m.identity))throw new IOException("文件已改变，请刷新目录。");
    if(m.archiveCover!=null){
      try(SeekableSource source=source(entry,false)){return previewArchives.coverSize(source,m.identity,m.archiveCover);}
      catch(IOException unavailable){if(m.preview)return -1;throw unavailable;}
    }
    if(m.inner!=null){
      try(SeekableSource source=source(entry,!m.preview)){return (m.preview?previewArchives:nativeArchives).entrySize(source,m.identity,m.inner);}
      catch(IOException unavailable){if(m.preview)return -1;throw unavailable;}
    }
    if(type(entry).equals("archive")||type(entry).equals("epub"))return -1;
    if(entry.directory){
      Entry first=null;for(Entry child:children(entry.uri,entry.path))if(image(child.name)&&!child.directory){first=child;break;}
      return first==null?-1:first.size;
    }
    return entry.size;
  }
  UltraLargeSource openOversizedReaderImage(String url)throws Exception{
    awaitReaderCleanup();
    Uri uri=Uri.parse(url);if(!MainActivity.isApp(uri)||!uri.getPath().startsWith("/media/"))throw new SecurityException("Invalid image URL");
    Media item;synchronized(media){item=media.get(uri.getLastPathSegment());}
    if(item==null||item.preview||item.pdfDoc!=null||item.region!=null||item.encodedFile!=null)return null;
    fileAccess.readLock().lock();
    try{
      if(closed)throw new IOException("文件服务已关闭。");
      Entry entry=resolve(item.path);
      if(!identity(entry).equals(item.identity))throw new IOException("文件已改变，请刷新目录。");
      long size;
      if(item.inner!=null){
        try(SeekableSource source=source(entry,true)){size=nativeArchives.entrySize(source,item.identity,item.inner);}
      }else{
        if(entry.directory){
          Entry first=null;for(Entry child:children(entry.uri,entry.path))if(image(child.name)&&!child.directory){first=child;break;}
          if(first==null)throw new IOException("目录中没有图片。");entry=first;
        }
        size=entry.size;
      }
      if(size>=0&&size<=ULTRA_LARGE_PROBE_BYTES)return null;
      if(size>MAX_ULTRA_LARGE_IMAGE)throw new IOException("当前图片超过 256 MiB 读取上限，请缩小后打开。");
      if(item.inner!=null){
        File staged;
        try(SeekableSource source=source(entry,true)){staged=nativeArchives.stageImage(source,item.identity,item.inner,MAX_ULTRA_LARGE_IMAGE);}
        try(ImageInput input=new ImageInput(new FileInputStream(staged),staged.length(),ImageInput.MAX_ANIMATION,null)){
          if(ImageAnimation.inspect(input)!=null)return null;
        }
        BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
        try(InputStream input=new FileInputStream(staged)){BitmapFactory.decodeStream(input,null,bounds);}
        int orientation=1;
        try(InputStream input=new FileInputStream(staged)){orientation=readStreamOrientation(input);}
        if(size>=0&&size<=MAX_IMAGE&&isNormalPixelBounds(bounds.outWidth,bounds.outHeight))return null;
        if(!isUltraLargePixelBounds(bounds.outWidth,bounds.outHeight))throw new IOException("图片尺寸超出上限。");
        return new UltraLargeSource(null,staged,null,bounds.outWidth,bounds.outHeight,orientation,staged.length(),bounds.outMimeType);
      }
      try(ImageInput input=imageStream(item)){
        if(ImageAnimation.inspect(input)!=null)return null;
      }
      BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
      try(ImageInput input=imageStream(item)){BitmapFactory.decodeStream(input,null,bounds);}
      int orientation=1;
      try(ImageInput input=imageStream(item)){orientation=readStreamOrientation(input);}
      if(size>=0&&size<=MAX_IMAGE&&isNormalPixelBounds(bounds.outWidth,bounds.outHeight))return null;
      if(!isUltraLargePixelBounds(bounds.outWidth,bounds.outHeight))throw new IOException("图片尺寸超出上限。");
      return new UltraLargeSource(entry.uri,null,null,bounds.outWidth,bounds.outHeight,orientation,entry.size,bounds.outMimeType);
    }finally{fileAccess.readLock().unlock();}
  }
  BitmapRegionDecoder openUltraLargeRegionDecoder(String url)throws Exception{
    awaitReaderCleanup();
    Uri uri=Uri.parse(url);if(!MainActivity.isApp(uri)||!uri.getPath().startsWith("/media/"))throw new SecurityException("Invalid image URL");
    Media item;synchronized(media){item=media.get(uri.getLastPathSegment());}
    if(item==null||item.preview||item.pdfDoc!=null||item.region!=null)throw new FileNotFoundException();
    fileAccess.readLock().lock();
    try{
      if(closed)throw new IOException("文件服务已关闭。");
      Entry entry=resolve(item.path);
      if(!identity(entry).equals(item.identity))throw new IOException("文件已改变，请刷新目录。");
      if(item.inner!=null){
        File staged;
        try(SeekableSource source=source(entry,true)){staged=nativeArchives.stageImage(source,item.identity,item.inner,MAX_ULTRA_LARGE_IMAGE);}
        return BitmapRegionDecoder.newInstance(staged.getAbsolutePath(),false);
      }
      if(entry.directory){
        Entry first=null;for(Entry child:children(entry.uri,entry.path))if(image(child.name)&&!child.directory){first=child;break;}
        if(first==null)throw new IOException("目录中没有图片。");entry=first;
      }
      try(InputStream stream=resolver.openInputStream(entry.uri)){
        if(stream==null)throw new FileNotFoundException();
        return BitmapRegionDecoder.newInstance(stream,false);
      }
    }finally{fileAccess.readLock().unlock();}
  }
  private UltraLargeSource resolveUltraLargeMediaSource(Media m,byte[] existingBytes)throws Exception{
    if(existingBytes!=null){
      BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
      BitmapFactory.decodeByteArray(existingBytes,0,existingBytes.length,bounds);
      int orientation=readStreamOrientation(new ByteArrayInputStream(existingBytes));
      if(!isUltraLargePixelBounds(bounds.outWidth,bounds.outHeight))throw new IOException("图片尺寸超出上限。");
      return new UltraLargeSource(null,null,existingBytes,bounds.outWidth,bounds.outHeight,orientation,existingBytes.length,bounds.outMimeType);
    }
    Entry entry=resolve(m.path);
    if(!identity(entry).equals(m.identity))throw new IOException("文件已改变，请刷新目录。");
    if(m.archiveCover!=null){
      File staged;
      try(SeekableSource source=source(entry,false)){staged=previewArchives.stageCover(source,m.identity,m.archiveCover,MAX_ULTRA_LARGE_IMAGE);}
      try(ImageInput input=new ImageInput(new FileInputStream(staged),staged.length(),ImageInput.MAX_ANIMATION,null)){
        if(ImageAnimation.inspect(input)!=null)throw new IOException("图片尺寸超出上限。");
      }
      BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
      try(InputStream in=new FileInputStream(staged)){BitmapFactory.decodeStream(in,null,bounds);}
      int orientation=1;try(InputStream in=new FileInputStream(staged)){orientation=readStreamOrientation(in);}
      if(!isUltraLargePixelBounds(bounds.outWidth,bounds.outHeight))throw new IOException("图片尺寸超出上限。");
      return new UltraLargeSource(null,staged,null,bounds.outWidth,bounds.outHeight,orientation,staged.length(),bounds.outMimeType);
    }
    if(m.inner!=null){
      File staged;
      try(SeekableSource source=source(entry,!m.preview)){staged=(m.preview?previewArchives:nativeArchives).stageImage(source,m.identity,m.inner,MAX_ULTRA_LARGE_IMAGE);}
      try(ImageInput input=new ImageInput(new FileInputStream(staged),staged.length(),ImageInput.MAX_ANIMATION,null)){
        if(ImageAnimation.inspect(input)!=null)throw new IOException("图片尺寸超出上限。");
      }
      BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
      try(InputStream in=new FileInputStream(staged)){BitmapFactory.decodeStream(in,null,bounds);}
      int orientation=1;try(InputStream in=new FileInputStream(staged)){orientation=readStreamOrientation(in);}
      if(!isUltraLargePixelBounds(bounds.outWidth,bounds.outHeight))throw new IOException("图片尺寸超出上限。");
      return new UltraLargeSource(null,staged,null,bounds.outWidth,bounds.outHeight,orientation,staged.length(),bounds.outMimeType);
    }
    try(ImageInput input=imageStream(m)){
      if(ImageAnimation.inspect(input)!=null)throw new IOException("图片尺寸超出上限。");
    }
    BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
    try(ImageInput input=imageStream(m)){BitmapFactory.decodeStream(input,null,bounds);}
    int orientation=1;try(ImageInput input=imageStream(m)){orientation=readStreamOrientation(input);}
    if(!isUltraLargePixelBounds(bounds.outWidth,bounds.outHeight))throw new IOException("图片尺寸超出上限。");
    if(entry.directory){
      Entry first=null;for(Entry child:children(entry.uri,entry.path))if(image(child.name)&&!child.directory){first=child;break;}
      if(first==null)throw new IOException("目录中没有图片。");entry=first;
    }
    return new UltraLargeSource(entry.uri,null,null,bounds.outWidth,bounds.outHeight,orientation,entry.size,bounds.outMimeType);
  }
  private WebResourceResponse ultraLargeMediaResponse(String key,Media m,java.util.function.BooleanSupplier cancelled,byte[] existingBytes)throws Exception{
    if(cancelled!=null&&cancelled.getAsBoolean())return cancelledPreviewResponse();
    if(!m.preview){
      if(existingBytes==null){
        try(ImageInput check=imageStream(m)){if(ImageAnimation.inspect(check)!=null)throw new IOException("图片尺寸超出上限。");}
      }
      BitmapFactory.Options size=new BitmapFactory.Options();size.inJustDecodeBounds=true;
      if(existingBytes!=null)BitmapFactory.decodeByteArray(existingBytes,0,existingBytes.length,size);
      else try(ImageInput check=imageStream(m)){BitmapFactory.decodeStream(check,null,size);}
      if(!isUltraLargePixelBounds(size.outWidth,size.outHeight))throw new IOException("图片尺寸超出上限。");
      String safeMime=size.outMimeType!=null&&!size.outMimeType.isEmpty()?size.outMimeType:"application/octet-stream";
      if(existingBytes!=null)return mediaResponse(safeMime,existingBytes);
      ImageInput input=imageStream(m);
      WebResourceResponse result=MainActivity.response(safeMime,input,200,"OK");
      Map<String,String> headers=new HashMap<>(result.getResponseHeaders());
      headers.put("Cache-Control","private, max-age=86400, immutable");
      if(input.length>=0)headers.put("Content-Length",Long.toString(input.length));
      result.setResponseHeaders(headers);return result;
    }
    if(!yieldColdPreview(m,cancelled))return cancelledPreviewResponse();
    if(!m.cover){
      byte[] shared=decodedReaderPreview(m);
      if(shared!=null){thumbnails.put(key+":native",shared);return mediaResponse("image/jpeg",shared);}
    }
    UltraLargeSource source=resolveUltraLargeMediaSource(m,existingBytes);
    int sample=1;
    if(m.cover)sample=coverSampleSize(source.width,source.height);
    else while(Math.max(source.width,source.height)/(sample*2)>=PREVIEW_MAX_EDGE)sample*=2;
    final int decodeSample=sample;
    final ReaderBitmapDecoder.Check check=()->{if(cancelled!=null&&cancelled.getAsBoolean())throw new ReaderCancelledException();};
    Bitmap bitmap=null;
    boolean locked=false;
    fileAccess.readLock().unlock();
    try{
      lockUltraLarge(check);
      locked=true;
      if(source.file!=null&&!source.file.isFile()){
        fileAccess.readLock().lock();
        try{
          if(closed)throw new IOException("文件服务已关闭。");
          source=resolveUltraLargeMediaSource(m,existingBytes);
        }finally{fileAccess.readLock().unlock();}
      }
      bitmap=ReaderBitmapDecoder.decodeUltraLargePreview(source,resolver,decodeSample,check);
    }finally{
      if(locked)ULTRA_LARGE_DECODE_LOCK.unlock();
      fileAccess.readLock().lock();
    }
    try{
      if(closed)throw new IOException("文件服务已关闭。");
      if(cancelled!=null&&cancelled.getAsBoolean())return cancelledPreviewResponse();
      bitmap=orientPreviewBitmap(bitmap,source.orientation);
      byte[] jpeg=encodePreview(bitmap,m.cover);
      thumbnails.put(previewCacheKey(key,m.cover),jpeg);
      return mediaResponse("image/jpeg",jpeg);
    }finally{if(bitmap!=null&&!bitmap.isRecycled())bitmap.recycle();}
  }
  private WebResourceResponse mediaResponse(String key,Media m,java.util.function.BooleanSupplier cancelled)throws Exception{
    fileAccess.readLock().lock();
    try {
      if(cancelled!=null&&cancelled.getAsBoolean())return cancelledPreviewResponse();
      if(m.preview){byte[] cached=thumbnails.get(previewCacheKey(key,m.cover));if(cached!=null)return mediaResponse("image/jpeg",cached);}
      ImageAnimation.Info animation=animationInfo(m);
      if(cancelled!=null&&cancelled.getAsBoolean())return cancelledPreviewResponse();
      if(animation!=null){
        if(m.preview&&!yieldColdPreview(m,cancelled))return cancelledPreviewResponse();
        return animationResponse(key,m,animation);
      }
      long candidateSize=mediaByteSize(m);
      if(candidateSize>MAX_ULTRA_LARGE_IMAGE)throw new IOException("当前图片超过 256 MiB 读取上限，请缩小后打开。");
      if(candidateSize>MAX_IMAGE)return ultraLargeMediaResponse(key,m,cancelled,null);
      byte[] bytes=imageBytes(m);
      if(cancelled!=null&&cancelled.getAsBoolean())return cancelledPreviewResponse();
      BitmapFactory.Options size=new BitmapFactory.Options();size.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(bytes,0,bytes.length,size);
      if(size.outWidth<=0||size.outHeight<=0)throw new IOException("图片尺寸超出上限。");
      if(!isNormalPixelBounds(size.outWidth,size.outHeight)){
        if(!isUltraLargePixelBounds(size.outWidth,size.outHeight)||ImageAnimation.animated(bytes))throw new IOException("图片尺寸超出上限。");
        return ultraLargeMediaResponse(key,m,cancelled,bytes);
      }
      String mime=size.outMimeType;
      if(m.preview){
        // A foreground request may have started while the archive was read.
        // Check again immediately before the expensive progressive decode.
        if(!yieldColdPreview(m,cancelled))return cancelledPreviewResponse();
        if(!m.cover){
          byte[] shared=decodedReaderPreview(m);
          if(shared!=null){thumbnails.put(key+":native",shared);return mediaResponse("image/jpeg",shared);}
        }
        BitmapFactory.Options opts=new BitmapFactory.Options();opts.inSampleSize=1;
        if(m.cover)opts.inSampleSize=coverSampleSize(size.outWidth,size.outHeight);
        else while(Math.max(size.outWidth,size.outHeight)/(opts.inSampleSize*2)>=PREVIEW_MAX_EDGE)opts.inSampleSize*=2;
        Bitmap bitmap=BitmapFactory.decodeByteArray(bytes,0,bytes.length,opts);if(bitmap==null)throw new IOException("图片解码失败。");
        try{bytes=encodePreview(bitmap,m.cover);}finally{bitmap.recycle();}
        mime="image/jpeg";
        thumbnails.put(previewCacheKey(key,m.cover),bytes);
      }
      return mediaResponse(mime,bytes);
    }finally{fileAccess.readLock().unlock();}
  }
  private boolean yieldColdPreview(Media m,java.util.function.BooleanSupplier cancelled)throws Exception{
    if(cancelled!=null&&cancelled.getAsBoolean())return false;
    if(!bodies.busy())return true;
    // Do not hold a read lock while waiting: a queued writer can otherwise
    // prevent the body reader from acquiring its own read lock.
    fileAccess.readLock().unlock();
    boolean ready;
    try{
      if(cancelled!=null)ready=bodies.awaitIdle(cancelled);
      else{awaitPreviewTurn();ready=true;}
    }finally{fileAccess.readLock().lock();}
    if(!ready)return false;
    if(closed||m.encodedFile==null&&m.pdfDoc==null&&!identity(resolve(m.path)).equals(m.identity))
      throw new IOException("文件已改变，请刷新目录。");
    return true;
  }
  String registerReaderPage(JSONObject input) throws Exception {
    fileAccess.readLock().lock();
    try {
      if (closed) throw new IOException("文件服务已关闭。");
      return registerMedia(input.getString("sourcePath"), input.optString("archiveInnerPath", null), false);
    } finally {
      fileAccess.readLock().unlock();
    }
  }

  private JSONObject pageImage(JSONObject input)throws Exception{
    String url=registerMedia(input.getString("sourcePath"),input.optString("archiveInnerPath",null),input.optBoolean("preview"));
    JSONObject result=new JSONObject().put("url",url);
    if(!input.optBoolean("preview")){ImageAnimation.Info info=readerAnimation(url);if(info!=null)result.put("animated",true).put("width",info.width).put("height",info.height).put("encodedBytes",Math.max(0,info.bytes));}
    return result;
  }
  private JSONObject thumbnail(JSONObject input)throws Exception{
    Entry root=resolve(input.getString("path"));
    if(input.has("archiveCoverChain"))return archiveCover(root,input);
    if(!root.directory)return coverResult(root,null).put("byteSize",root.size);
    synchronized(coverLock){
      // Folder hints remain valid across process restarts, including providers
      // without folder timestamps. The referenced cover is validated below.
      String coverSig=input.optString("folderCoversSig","");
      String version="folder-cover-v4\n"+directoryVersion(root)+"\n"+coverSig;
      byte[] saved=folderCovers.get(root.path);
      if(saved!=null)try{
        JSONObject hint=new JSONObject(new String(saved,StandardCharsets.UTF_8));
        String path=hint.getString("path");Uri uri=Uri.parse(hint.getString("uri"));
        if(hint.getString("version").equals(version)
            &&path.startsWith(root.path+"/")&&Objects.equals(uri.getAuthority(),root.uri.getAuthority())
            &&DocumentsContract.getTreeDocumentId(uri).equals(DocumentsContract.getTreeDocumentId(root.uri))){
          Entry target=stat(uri,path);synchronized(metadataLock){remember(target);}
          if(!target.directory&&target.name.equals(path.substring(path.lastIndexOf('/')+1))&&!type(target).equals("unknown")){folderCoverHits++;return coverResult(target,hint.has("count")?hint.getInt("count"):null).put("byteSize",hint.optLong("byteSize",0));}
        }
      }catch(Exception stale){ /* A moved or deleted cover falls back to a new search. */ }
      CoverScan scan=coverScans.get(root.path);
      if(scan==null||!scan.version.equals(version)||System.currentTimeMillis()-scan.started>60000){
        scan=new CoverScan(root,version,input.optJSONObject("folderCovers"));coverScans.put(root.path,scan);
        while(coverScans.size()>64)coverScans.remove(coverScans.keySet().iterator().next());
      }
      if(scan.candidateFolder!=null){
        if(navigationTasks.get()>0)return new JSONObject().put("url",JSONObject.NULL).put("itemCount",scan.count).put("pending",true);
        Entry folder=scan.candidateFolder;
        try{
          JSONObject cover=selectFolderCover(root,scan,folder,children(folder.uri,folder.path),input,scan.candidateImages);
          if(cover!=null)return cover;
        }catch(FileNotFoundException missing){scan.failed=true;}
        scan.candidateFolder=null;
        scan.selection=null;
      }
      // Resume a small slice on the dedicated cover worker. No depth cutoff and no
      // repeating the first folders after the time budget expires.
      long deadline=android.os.SystemClock.uptimeMillis()+60;int steps=0;
      while(!scan.remaining.isEmpty()&&scan.visited.size()<8192&&steps++<8){
        if(navigationTasks.get()>0)break;
        if(Thread.currentThread().isInterrupted())throw new IOException("封面加载已取消。");
        ScanStep step=scan.remaining.removeFirst();
        Entry next=step.entry;
        String visitKey=(step.stage==ScanStep.STAGE_ENTER?"go:":step.stage==ScanStep.STAGE_FALLBACK?"fb:":"bk:")+next.uri.toString();
        if(!scan.visited.add(visitKey))continue;
        folderCoverSteps++;
        try{
          List<Entry> children=children(next.uri,next.path);
          if(next.path.equals(root.path)&&step.stage==ScanStep.STAGE_ENTER){
            int folders=0,books=0;
            for(Entry child:children){if(child.directory)folders++;else if(Arrays.asList("archive","pdf","epub","mobi").contains(type(child)))books++;}
            scan.count=folders>0||books>1?folders+books:null;
            if(scan.count==null)for(Entry child:children)if(!child.directory&&!type(child).equals("unknown"))scan.byteSize+=child.size;
          }
          if(step.stage==ScanStep.STAGE_ENTER&&scan.customCovers!=null){
            String customPath=scan.customCovers.optString(next.path,"");
            if(!customPath.isEmpty()){
              Entry customTarget=null;
              for(Entry child:children)if(child.path.equals(customPath)){customTarget=child;break;}
              if(customTarget!=null){
                if(!customTarget.directory&&!type(customTarget).equals("unknown")){
                  try{
                    JSONObject result=coverResult(customTarget,scan.count).put("byteSize",scan.byteSize);
                    JSONObject hint=new JSONObject().put("version",scan.version).put("path",customTarget.path).put("uri",customTarget.uri.toString())
                        .put("count",scan.count).put("byteSize",scan.byteSize);
                    folderCovers.put(root.path,hint.toString().getBytes(StandardCharsets.UTF_8));
                    coverScans.remove(root.path);
                    return result;
                  }catch(Exception unreadable){/* Fall through to default cover selection. */}
                }else if(customTarget.directory){
                  scan.remaining.addFirst(new ScanStep(next,ScanStep.STAGE_FALLBACK));
                  scan.remaining.addFirst(new ScanStep(customTarget,ScanStep.STAGE_ENTER));
                  continue;
                }
              }
            }
          }
          if(step.stage==ScanStep.STAGE_BOOKS){
            JSONObject cover=selectFolderCover(root,scan,next,children,input,false);
            if(cover!=null)return cover;
            continue;
          }
          JSONObject cover=selectFolderCover(root,scan,next,children,input,true);
          if(cover!=null)return cover;
          boolean hasUnvisitedDirs=false,hasBooks=false;
          for(Entry child:children){
            if(child.directory){
              if(!scan.visited.contains("go:"+child.uri.toString()))hasUnvisitedDirs=true;
            }else if(!image(child.name)&&!type(child).equals("unknown")){
              hasBooks=true;
            }
          }
          if(!hasUnvisitedDirs){
            if(hasBooks){
              cover=selectFolderCover(root,scan,next,children,input,false);
              if(cover!=null)return cover;
            }
            continue;
          }
          if(hasBooks&&!scan.visited.contains("bk:"+next.uri.toString())&&scan.remaining.size()<32000){
            scan.remaining.addFirst(new ScanStep(next,ScanStep.STAGE_BOOKS));
          }
          for(int i=children.size()-1;i>=0;i--){
            Entry child=children.get(i);
            if(child.directory&&!scan.visited.contains("go:"+child.uri.toString())&&scan.remaining.size()<32000){
              scan.remaining.addFirst(new ScanStep(child,ScanStep.STAGE_ENTER));
            }
          }
        }catch(SecurityException revoked){throw revoked;}
        catch(Exception unavailable){scan.failed=true;}
        if(android.os.SystemClock.uptimeMillis()>=deadline)break;
      }
      JSONObject result=new JSONObject().put("url",JSONObject.NULL).put("itemCount",scan.count);
      if(!scan.remaining.isEmpty()&&scan.visited.size()<8192)return result.put("pending",true);
      coverScans.remove(root.path);
      boolean incomplete=scan.failed||!scan.remaining.isEmpty();
      return result.put("retryable",incomplete).put("emptyFolder",!incomplete);
    }
  }
  private JSONObject selectFolderCover(Entry root,CoverScan scan,Entry folder,List<Entry> children,JSONObject input,boolean imagesOnly)throws Exception{
    List<Entry> candidates=new ArrayList<>();
    for(Entry child:children){
      if(child.directory)continue;
      if(imagesOnly){
        if(image(child.name))candidates.add(child);
      }else if(!image(child.name)&&!type(child).equals("unknown")){
        candidates.add(child);
      }
    }
    if(candidates.isEmpty())return null;

    Entry selected=candidates.size()==1?candidates.get(0):null;
    if(scan.selection!=null&&scan.selection.equals(input.optString("coverSelection"))){
      String name=input.optString("coverName");
      for(Entry child:candidates)if(child.name.equals(name)){selected=child;break;}
    }
    if(selected==null){
      // The renderer owns the ordering shared by library files and reader pages.
      scan.candidateFolder=folder;
      scan.candidateImages=imagesOnly;
      if(scan.selection==null)scan.selection=UUID.randomUUID().toString();
      JSONArray names=new JSONArray();
      for(Entry child:candidates)names.put(child.name);
      return new JSONObject().put("url",JSONObject.NULL).put("coverCandidates",names)
          .put("coverCandidatesAreImages",imagesOnly).put("coverSelection",scan.selection);
    }

    JSONObject result=coverResult(selected,scan.count).put("byteSize",scan.byteSize);
    JSONObject hint=new JSONObject().put("version",scan.version).put("path",selected.path).put("uri",selected.uri.toString())
        .put("count",scan.count).put("byteSize",scan.byteSize);
    folderCovers.put(root.path,hint.toString().getBytes(StandardCharsets.UTF_8));
    coverScans.remove(root.path);
    return result;
  }
  private JSONObject coverResult(Entry entry,Integer count)throws Exception{
    if(entry.cachedAt==0)entry=resolve(entry.path);
    JSONObject result=new JSONObject().put("url",JSONObject.NULL).put("itemCount",count);
    String type=type(entry);
    if(type.equals("archive")){
      String version=identity(entry);
      byte[] stored=folderCovers.get(archiveCoverKey(version));
      if(stored!=null)try{
        List<String> chain=archiveCoverChain(new JSONArray(new String(stored,StandardCharsets.UTF_8)),true);
        return result.put("url",registerMedia(entry,NativeArchives.coverIdentity(chain),true,chain,true));
      }catch(JSONException|IOException stale){/* Recompute an unreadable cover hint. */}
      return result.put("archiveCoverPath",entry.path).put("archiveCoverVersion",version);
    }
    if(type.equals("pdf")){
      result.put("pdfPath",entry.path).put("sourceVersion",identity(entry));
      String key=hash("pdf-cover-v2:"+identity(entry)+":"+mediaEpoch);
      byte[] bytes=thumbnails.get(key);
      if(bytes!=null)pdfCoverHits++;
      if(bytes==null)try(android.os.ParcelFileDescriptor descriptor=resolver.openFileDescriptor(entry.uri,"r");PdfRenderer pdf=new PdfRenderer(descriptor);PdfRenderer.Page page=pdf.openPage(0)){
        float scale=Math.min(1f,(float)COVER_MAX_EDGE/Math.max(page.getWidth(),page.getHeight()));
        Bitmap bitmap=Bitmap.createBitmap(Math.max(1,Math.round(page.getWidth()*scale)),Math.max(1,Math.round(page.getHeight()*scale)),Bitmap.Config.ARGB_8888);
        try{bitmap.eraseColor(Color.WHITE);page.render(bitmap,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);bytes=encodeCoverBitmap(bitmap);thumbnails.put(key,bytes);pdfCoverRenders++;}finally{bitmap.recycle();}
      }catch(Exception unsupported){/* Non-seekable providers and unsupported PDFs retain the PDF.js fallback. */}
      if(bytes!=null)result.put("url","data:image/jpeg;base64,"+Base64.encodeToString(bytes,Base64.NO_WRAP));
      return result;
    }
    if(type.equals("mobi")){
      String key=hash("mobi-cover-v3:"+identity(entry)+":"+mediaEpoch);byte[] bytes=thumbnails.get(key);
      if(bytes==null)try{bytes=mobiCover(entry);if(bytes!=null)thumbnails.put(key,bytes);}catch(Exception unsupported){/* A missing cover never prevents reading. */}
      if(bytes!=null)result.put("url","data:image/jpeg;base64,"+Base64.encodeToString(bytes,Base64.NO_WRAP));
      return result;
    }
    if(type.equals("unknown"))return result;
    return result.put("url",registerMedia(entry,null,true,null,true));
  }
  private static String archiveCoverKey(String version){return "ordered-archive-cover-v2\n"+version;}
  private static List<String> archiveCoverChain(JSONArray parts,boolean page)throws JSONException,IOException{
    int containers=parts.length()-(page?1:0);
    if(containers<0||containers>3)throw new IOException("压缩包封面路径无效。");
    List<String> chain=new ArrayList<>();
    for(int i=0;i<parts.length();i++){
      String name=parts.getString(i);
      if(name.length()>4096||!(i<containers?NativeArchives.archive(name):NativeArchives.image(name)))throw new IOException("压缩包封面路径无效。");
      chain.add(name);
    }
    return chain;
  }
  private JSONObject archiveCover(Entry entry,JSONObject input)throws Exception{
    String version=identity(entry);
    if(!type(entry).equals("archive")||!version.equals(input.optString("archiveCoverVersion")))throw new IOException("压缩包已改变，请刷新封面。");
    boolean page=input.optBoolean("selectArchiveCover");
    JSONArray parts=input.getJSONArray("archiveCoverChain");
    List<String> chain=archiveCoverChain(parts,page);
    if(page){
      String url=registerMedia(entry,NativeArchives.coverIdentity(chain),true,chain,true);
      folderCovers.put(archiveCoverKey(version),parts.toString().getBytes(StandardCharsets.UTF_8));
      return new JSONObject().put("url",url);
    }
    try(SeekableSource archive=source(entry,false)){
      return new JSONObject().put("entries",new JSONArray(previewArchives.coverEntries(archive,version,chain)));
    }
  }
  private void invalidateFolderCovers(String path){
    synchronized(coverLock){
      String p=path;
      while(p!=null&&p.startsWith("/local/")){
        folderCovers.remove(p);
        coverScans.remove(p);
        int slash=p.lastIndexOf('/');
        if(slash<=0)break;
        p=p.substring(0,slash);
      }
    }
  }
  private void refreshThumbnails(){
    invalidateMedia();cacheSession=UUID.randomUUID().toString();
    synchronized(coverLock){coverScans.clear();folderCovers.clear();}
    synchronized(metadataLock){metadataGeneration++;entries.clear();directories.clear();directoryTimes.clear();}
    indexWrites.execute(directoryIndex::clear);
  }
  private void invalidateMedia(){mediaEpoch++;archivePages.clear();context.getSharedPreferences("omi-cache",0).edit().putLong("mediaEpoch",mediaEpoch).apply();}
  private String epubCover(SeekableSource source)throws Exception{
    String opf=null;
    for(Tag tag:xml(NativeArchives.entry(source,"META-INF/container.xml",2*1024*1024)))if(tag.name.equals("rootfile")){opf=tag.get("full-path");break;}
    if(opf==null||opf.isEmpty())throw new IOException("EPUB 缺少书目。");
    List<Tag> tags=xml(NativeArchives.entry(source,opf,4*1024*1024));String coverId=null;
    for(Tag tag:tags)if(tag.name.equals("meta")&&tag.get("name").equals("cover"))coverId=tag.get("content");
    for(Tag tag:tags)if(tag.name.equals("item")&&image(tag.get("href"))&&(Arrays.asList(tag.get("properties").split("\\s+")).contains("cover-image")||tag.get("id").equals(coverId)))return resolveZip(opf,tag.get("href"));
    for(Tag tag:tags)if(tag.name.equals("item")&&image(tag.get("href"))&&tag.get("href").toLowerCase(Locale.ROOT).contains("cover"))return resolveZip(opf,tag.get("href"));
    throw new IOException("EPUB 未提供封面图片。");
  }
  private static long mobiUint(byte[] bytes,int at)throws IOException{
    if(at<0||at>bytes.length-4)throw new IOException("MOBI 书目无效。");
    return ((bytes[at]&255L)<<24)|((bytes[at+1]&255L)<<16)|((bytes[at+2]&255L)<<8)|(bytes[at+3]&255L);
  }
  private static final class MobiCoverMetadata {
    long resourceStart,version,cover=0xffffffffL,thumbnail=0xffffffffL,kf8Header=0xffffffffL;
  }
  private static MobiCoverMetadata mobiCoverMetadata(byte[] record)throws IOException{
    if(record==null||record.length<132||!new String(record,16,4,StandardCharsets.US_ASCII).equals("MOBI"))return null;
    long exthOffset=16+mobiUint(record,20);
    if(exthOffset<132||exthOffset>record.length-12)return null;
    int exth=(int)exthOffset;
    if(!new String(record,exth,4,StandardCharsets.US_ASCII).equals("EXTH"))return null;
    long end=exthOffset+mobiUint(record,exth+4),count=mobiUint(record,exth+8);
    if(end<exthOffset+12||end>record.length||count>1000)return null;
    MobiCoverMetadata metadata=new MobiCoverMetadata();
    metadata.resourceStart=mobiUint(record,108);metadata.version=mobiUint(record,36);
    int cursor=exth+12;
    for(int n=0;n<count;n++){
      if(cursor+8>end)return null;
      long kind=mobiUint(record,cursor),size=mobiUint(record,cursor+4);
      if(size<8||size>end-cursor)return null;
      if(size>=12){
        if(kind==121)metadata.kf8Header=mobiUint(record,cursor+8);
        if(kind==201)metadata.cover=mobiUint(record,cursor+8);
        if(kind==202)metadata.thumbnail=mobiUint(record,cursor+8);
      }
      cursor+=(int)size;
    }
    return metadata;
  }
  private static byte[] mobiRecord(SeekableSource source,long[] offsets,int index,int limit)throws IOException{
    long start=offsets[index],length=offsets[index+1]-start;
    if(length>limit)return null;
    byte[] bytes=new byte[(int)length];
    try(DataInputStream input=new DataInputStream(source.stream(start,length))){input.readFully(bytes);}
    return bytes;
  }
  static int coverSampleSize(int width,int height){
    int max=Math.max(width,height),sample=1;
    while(max/(sample*2)>=COVER_MIN_EDGE)sample*=2;
    return sample;
  }
  static int[] coverTargetSize(int width,int height){
    int max=Math.max(width,height);
    if(max<=COVER_MAX_EDGE)return new int[]{width,height};
    float scale=(float)COVER_MAX_EDGE/max;
    return new int[]{Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))};
  }
  private static byte[] encodeCoverBitmap(Bitmap decoded)throws IOException{
    Bitmap target=decoded;
    try{
      if(Math.max(decoded.getWidth(),decoded.getHeight())>COVER_MAX_EDGE){
        int[] size=coverTargetSize(decoded.getWidth(),decoded.getHeight());
        target=Bitmap.createScaledBitmap(decoded,size[0],size[1],true);
      }
      ByteArrayOutputStream out=new ByteArrayOutputStream();
      if(!target.compress(Bitmap.CompressFormat.JPEG,COVER_JPEG_QUALITY,out))throw new IOException("封面编码失败。");
      return out.toByteArray();
    }finally{if(target!=decoded)target.recycle();}
  }
  private static byte[] encodePreview(Bitmap bitmap,boolean cover)throws IOException{
    if(cover)return encodeCoverBitmap(bitmap);
    Bitmap target=bitmap;
    try{
      int max=Math.max(bitmap.getWidth(),bitmap.getHeight());
      if(max>PREVIEW_MAX_EDGE){
        float scale=(float)PREVIEW_MAX_EDGE/max;
        target=Bitmap.createScaledBitmap(bitmap,Math.max(1,Math.round(bitmap.getWidth()*scale)),Math.max(1,Math.round(bitmap.getHeight()*scale)),true);
      }
      ByteArrayOutputStream out=new ByteArrayOutputStream();
      if(!target.compress(Bitmap.CompressFormat.JPEG,PREVIEW_JPEG_QUALITY,out))throw new IOException("预览编码失败。");
      return out.toByteArray();
    }finally{if(target!=bitmap)target.recycle();}
  }
  private static byte[] mobiCoverImage(byte[] encoded)throws IOException{
    BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(encoded,0,encoded.length,bounds);
    if(!isUltraLargePixelBounds(bounds.outWidth,bounds.outHeight))return null;
    BitmapFactory.Options options=new BitmapFactory.Options();options.inSampleSize=coverSampleSize(bounds.outWidth,bounds.outHeight);
    Bitmap bitmap=BitmapFactory.decodeByteArray(encoded,0,encoded.length,options);if(bitmap==null)return null;
    try{return encodeCoverBitmap(bitmap);}finally{bitmap.recycle();}
  }
  private byte[] mobiCover(Entry entry)throws Exception{
    try(SeekableSource source=source(entry,false)){
      long size=source.size();if(size<78)return null;
      byte[] header=source.range(0,78);if(!new String(header,60,8,StandardCharsets.US_ASCII).equals("BOOKMOBI"))return null;
      int count=((header[76]&255)<<8)|(header[77]&255),tableEnd=78+count*8;
      if(count<2||count>20000||tableEnd>=size)return null;
      byte[] table=source.range(78,tableEnd);long[] offsets=new long[count+1];
      for(int n=0;n<count;n++){
        long start=mobiUint(table,n*8);
        if(start<tableEnd||start>=size||(n>0&&start<=offsets[n-1]))return null;
        offsets[n]=start;
      }
      offsets[count]=size;
      MobiCoverMetadata primary=mobiCoverMetadata(mobiRecord(source,offsets,0,1024*1024));
      if(primary==null)return null;
      MobiCoverMetadata kf8=null;
      if(primary.version<8&&primary.kf8Header>0&&primary.kf8Header<count){
        MobiCoverMetadata secondary=mobiCoverMetadata(mobiRecord(source,offsets,(int)primary.kf8Header,1024*1024));
        if(secondary!=null&&secondary.version>=8)kf8=secondary;
      }

      // Hybrid KF8 metadata may point to shared MOBI resources or to KF8-local records.
      long[] shared={primary.resourceStart};
      long[] hybrid=kf8==null?shared:new long[]{primary.resourceStart,primary.kf8Header+kf8.resourceStart};
      MobiCoverMetadata[] metadata=kf8==null?new MobiCoverMetadata[]{primary}:new MobiCoverMetadata[]{primary,kf8};
      Set<Integer> tried=new HashSet<>();
      for(boolean thumbnail:new boolean[]{false,true}){
        for(MobiCoverMetadata book:metadata){
          long offset=thumbnail?book.thumbnail:book.cover;
          if(offset>=count)continue;
          for(long base:book==primary?shared:hybrid){
            long index=base+offset;
            if(base==0||index>=count||!tried.add((int)index))continue;
            byte[] encoded=mobiRecord(source,offsets,(int)index,8*1024*1024);
            if(encoded==null)continue;
            byte[] cover=mobiCoverImage(encoded);
            if(cover!=null)return cover;
          }
        }
      }
      return null;
    }
  }
  private JSONObject change(JSONObject input)throws Exception{
    String path=input.getString("path"),action=input.getString("action");Entry e=resolve(path);
    if(e.directory&&path.equals(root(path)))throw new IOException("不能修改资源根目录，请选择目录中的具体漫画。");
    for(Doc d:documents.values())if(d.path.equals(path)||d.path.startsWith(path+"/"))throw new IOException("请先退出当前漫画的阅读器。");
    if(action.equals("rename")){
      String name=input.getString("name");
      if(name.trim().isEmpty()||!name.equals(name.trim())||name.length()>180||name.matches(".*[<>:\"/\\\\|?*\\p{Cntrl}].*")||name.endsWith(".")||name.equals(".."))throw new IOException("文件名无效。");
      if(!e.directory&&!extension(name).equals(extension(e.name)))throw new IOException("请保留原文件扩展名。");
      if(name.equals(e.name))throw new IOException("名称没有改变。");
      String root=root(path);boolean single=path.equals(root);
      if(!single){Entry parent=resolve(parent(path));for(Entry child:children(parent.uri,parent.path))if(child.name.equalsIgnoreCase(name))throw new IOException("同名文件或目录已存在。");}
      Uri changed=DocumentsContract.renameDocument(resolver,e.uri,name);if(changed==null)throw new IOException("文件提供程序不允许重命名。");
      String actualName=stat(changed,path).name;String next=parent(path)+"/"+actualName;
      if(single){JSONObject grant=new JSONObject().put("uri",changed.toString()).put("tree",false);if(!grants.edit().remove(root).putString(next,grant.toString()).commit())throw new IOException("文件已重命名，但授权保存失败，请重新打开文件。");}
      invalidate(path);return new JSONObject().put("newPath",next);
    }
    if(action.equals("trash")){
      if(!DocumentsContract.deleteDocument(resolver,e.uri))throw new IOException("文件提供程序不允许删除。");
      if(path.equals(root(path)))grants.edit().remove(path).commit();invalidate(path);return new JSONObject().put("newPath",JSONObject.NULL);
    }
    throw new IOException("未知文件操作。");
  }
  private void invalidate(String path){
    refreshMetadata(path);refreshThumbnails();nativeArchives.forget(path);previewArchives.forget(path);
    pageCounts.keySet().removeIf(key->key.startsWith(path+"\n")||key.startsWith(path+"/"));
    synchronized(media){media.entrySet().removeIf(e->e.getValue().path.equals(path)||e.getValue().path.startsWith(path+"/"));}
  }
  private static final class Tag {String name;Map<String,String> attributes=new HashMap<>();String get(String key){String value=attributes.get(key);return value==null?"":value;}}
  private List<Tag> xml(byte[] bytes)throws Exception{
    // Android's built-in DOM parser does not support desktop Xerces features.
    // Pull parsing keeps DTD processing disabled and rejects declarations/entities.
    XmlPullParser parser=android.util.Xml.newPullParser();
    parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES,true);
    parser.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL,false);
    parser.setInput(new ByteArrayInputStream(bytes),null);
    List<Tag> tags=new ArrayList<>();int token;
    while((token=parser.nextToken())!=XmlPullParser.END_DOCUMENT){
      if(token==XmlPullParser.DOCDECL||(token==XmlPullParser.ENTITY_REF&&parser.getText()==null))throw new IOException("EPUB 书目不允许文档类型或未定义实体。");
      if(token==XmlPullParser.START_TAG){
        if(parser.getDepth()>64||tags.size()>=30000)throw new IOException("EPUB 书目结构过大。");
        Tag tag=new Tag();tag.name=parser.getName();
        for(int i=0;i<parser.getAttributeCount();i++)tag.attributes.put(parser.getAttributeName(i),parser.getAttributeValue(i));
        tags.add(tag);
      }
    }
    return tags;
  }
  private String resolveZip(String base,String relative)throws Exception{
    String href=Uri.decode(relative.split("#",2)[0]);if(href.contains(":")||href.startsWith("/")||href.contains("\\"))throw new IOException("不支持外部电子书资源。");
    ArrayDeque<String> parts=new ArrayDeque<>();String combined=(base.contains("/")?base.substring(0,base.lastIndexOf('/')+1):"")+href;
    for(String part:combined.split("/")){if(part.equals("..")){if(parts.isEmpty())throw new IOException("电子书路径无效。");parts.removeLast();}else if(!part.equals(".")&&!part.isEmpty())parts.add(part);}
    return String.join("/",parts);
  }
  private JSONObject openDocument(JSONObject input)throws Exception{
    if(documents.size()>=6)throw new IOException("打开的文档过多，请先返回资源库。");
    Doc d=new Doc();d.path=input.getString("path");Entry documentEntry=resolve(d.path);boolean mobi=input.getString("type").equals("mobi");
    String mobiFormat=extension(documentEntry.name).equals("azw3")?"AZW3":"MOBI";
    if(mobi&&documentEntry.size>Integer.MAX_VALUE)throw new IOException(mobiFormat+" 文件超过 2 GiB。");
    if(mobi){d.source=SeekableSource.open(resolver,documentEntry.uri);if(d.source==null)throw new IOException("请先将 "+mobiFormat+" 保存到手机本地目录再打开。");}
    else d.source=source(documentEntry,!input.optString("purpose").equals("thumbnail"));JSONArray chapters=new JSONArray();
    try {
    if(input.getString("type").equals("epub")){
      // Reuse one bounded ZIP directory for package metadata and every chapter.
      // Unusual ZIP variants keep the existing libarchive compatibility path.
      try{d.epubZip=ZipArchive.openDocument(d.source);}catch(IOException unsupported){d.epubZip=null;}
      String opf=null;for(Tag tag:xml(epubEntry(d,"META-INF/container.xml",2*1024*1024)))if(tag.name.equals("rootfile")){opf=tag.get("full-path");break;}
      if(opf==null||opf.isEmpty())throw new IOException("EPUB 缺少书目。");
      List<Tag> packageDoc=xml(epubEntry(d,opf,4*1024*1024));Map<String,String> manifest=new HashMap<>();
      boolean fixedLayout=false;for(Tag tag:packageDoc)if(tag.name.equals("meta")&&tag.get("name").equals("fixed-layout")&&tag.get("content").equals("true"))fixedLayout=true;
      List<Tag> navigationItems=new ArrayList<>();String ncxId="";
      for(Tag item:packageDoc)if(item.name.equals("spine")){ncxId=item.get("toc");break;}
      for(Tag item:packageDoc)if(item.name.equals("item")){
        manifest.put(item.get("id"),resolveZip(opf,item.get("href")));
        if(Arrays.asList(item.get("properties").split("\\s+")).contains("nav"))navigationItems.add(0,item);
        else if(item.get("id").equals(ncxId)||item.get("media-type").equals("application/x-dtbncx+xml"))navigationItems.add(item);
      }
      for(Tag item:navigationItems){
        String kind=Arrays.asList(item.get("properties").split("\\s+")).contains("nav")?"nav":"ncx";
        if(!d.epubNavigation.containsKey(kind))d.epubNavigation.put(kind,manifest.get(item.get("id")));
      }
      for(Tag item:packageDoc)if(item.name.equals("itemref")){
        if(d.chapters.size()>=5000)throw new IOException("EPUB 章节过多。");
        String entry=manifest.get(item.get("idref"));if(entry!=null){d.chapters.add(entry);chapters.put(new JSONObject().put("name","第 "+d.chapters.size()+" 章").put("index",d.chapters.size()-1).put("fixedLayout",fixedLayout));}
      }
      if(d.chapters.isEmpty())throw new IOException("EPUB 没有可阅读章节。");
    }
    if(mobi){long length=d.source.size();if(length<78||length>Integer.MAX_VALUE)throw new IOException(mobiFormat+" 文件大小无效或超过 2 GiB。");byte[] header=d.source.range(0,78);if(!new String(header,60,8,StandardCharsets.US_ASCII).equals("BOOKMOBI"))throw new IOException("文件不是有效的 "+mobiFormat+"。");}
    JSONObject opened=new JSONObject().put("size",d.source.size()).put("chapters",chapters);
    if(input.getString("type").equals("pdf")){
      android.os.ParcelFileDescriptor descriptor=null;
      try{descriptor=d.source.duplicate();d.pdf=new PdfRenderer(descriptor);descriptor=null;int count=d.pdf.getPageCount();if(count<1||count>10000)throw new IOException("PDF 页数无效。");d.pdfPageCount=count;for(int n=0;n<count;n++)chapters.put(new JSONObject().put("name","第 "+(n+1)+" 页").put("index",n));opened.put("nativePdf",true);}
      catch(Exception|LinkageError failure){if(descriptor!=null)descriptor.close();if(d.pdf!=null)d.pdf.close();d.pdf=null;chapters=new JSONArray();opened.put("chapters",chapters);}
    }
    if(mobi&&d.source.size()>256L*1024*1024){
      byte[] header=d.source.range(0,78);int count=((header[76]&255)<<8)|(header[77]&255);
      if(count<2||count>20000||78L+count*8>d.source.size())throw new IOException(mobiFormat+" 记录表无效。");
      byte[] table=d.source.range(78,78+count*8),signatures=new byte[count*4];long previous=-1;
      for(int n=0;n<count;n++){int at=n*8;long offset=((long)(table[at]&255)<<24)|((long)(table[at+1]&255)<<16)|((long)(table[at+2]&255)<<8)|(table[at+3]&255);
        if(offset<78L+count*8||offset<=previous||offset>d.source.size()-4)throw new IOException(mobiFormat+" 记录范围无效。");
        byte[] signature=d.source.range(offset,offset+4);System.arraycopy(signature,0,signatures,n*4,4);previous=offset;
      }
      opened.put("recordSignatures",Base64.encodeToString(signatures,Base64.NO_WRAP));
    }
    String id=input.getString("id");closeDocument(id);documents.put(id,d);return opened;
    }catch(Exception error){if(d.pdf!=null)d.pdf.close();d.source.close();throw error;}
  }
  private JSONObject documentImageInfo(String url,String preview,byte[] bytes)throws Exception{
    BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
    if(!isUltraLargePixelBounds(options.outWidth,options.outHeight))throw new IOException("图片尺寸超出上限。");
    return new JSONObject().put("url",url).put("preview",preview).put("animated",ImageAnimation.animated(bytes)).put("width",options.outWidth).put("height",options.outHeight);
  }
  private JSONObject registerDocumentImage(JSONObject input)throws Exception{
    Doc d=documents.get(input.getString("id"));if(d==null||d.closed)throw new IOException("文档已关闭。");
    String base64=input.getString("data");if(base64.length()>12*1024*1024)throw new IOException("章节图片过大。");byte[] bytes=Base64.decode(base64,Base64.DEFAULT);if(bytes.length>8*1024*1024)throw new IOException("章节图片过大。");
    String digest=hashBytes(bytes),encoded="document-image-v1:"+digest;
    synchronized(d){if(d.closed)throw new IOException("文档已关闭。");if(d.imageDirectory==null){d.imageDirectory=new File(context.getCacheDir(),"document-images/"+hash(input.getString("id")));d.imageDirectory.mkdirs();}File imageFile=new File(d.imageDirectory,digest);if(!imageFile.isFile())try(FileOutputStream out=new FileOutputStream(imageFile)){out.write(bytes);}}
    String identity=identity(resolve(d.path));String key=hash(identity+"\n"+encoded),previewKey=key+"p";
    Media body=new Media(d.path,"@"+encoded,false,identity),small=new Media(d.path,"@"+encoded,true,identity);body.encodedFile=small.encodedFile=new File(d.imageDirectory,digest);
    small.bodyUrl="https://omi.local/media/"+key;
    synchronized(media){media.put(key,body);media.put(previewKey,small);while(media.size()>4000)media.remove(media.keySet().iterator().next());}
    return documentImageInfo("https://omi.local/media/"+key,"https://omi.local/media/"+previewKey,bytes);
  }
  private String hashBytes(byte[] bytes)throws Exception{
    byte[] digest=java.security.MessageDigest.getInstance("SHA-256").digest(bytes);StringBuilder text=new StringBuilder();for(byte b:digest)text.append(String.format(java.util.Locale.ROOT,"%02x",b&255));return text.toString();
  }
  private JSONObject documentImageRegion(JSONObject input)throws Exception{
    Uri uri=Uri.parse(input.getString("url"));if(!MainActivity.isApp(uri)||!uri.getPath().startsWith("/media/"))throw new SecurityException("Invalid image URL");
    Media original;synchronized(media){original=media.get(uri.getLastPathSegment());}if(original==null||original.preview||original.pdfDoc!=null||original.region!=null)throw new IOException("图片来源无效。");
    byte[] bytes=imageBytes(original);BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
    int tile=input.getInt("tile"),pitch=(int)Math.ceil(options.outWidth*1.5),top=tile*pitch;if(tile<0||options.outWidth<1||pitch<1||top<0||top>=options.outHeight)throw new IOException("图片分页无效。");
    boolean preview=input.optBoolean("preview");Media item=new Media(original.path,original.inner,preview,original.identity);item.encodedFile=original.encodedFile;item.region=new android.graphics.Rect(0,top,options.outWidth,Math.min(options.outHeight,top+pitch));item.targetWidth=preview?360:Math.min(2400,Math.max(1200,context.getResources().getDisplayMetrics().widthPixels));
    String key=hash(original.identity+"\n"+original.inner+"\nregion:"+tile+":"+item.targetWidth);
    if(preview)item.bodyUrl="https://omi.local/media/"+hash(original.identity+"\n"+original.inner+"\nregion:"+tile+":"+Math.min(2400,Math.max(1200,context.getResources().getDisplayMetrics().widthPixels)));
    synchronized(media){media.put(key,item);while(media.size()>4000)media.remove(media.keySet().iterator().next());}
    return new JSONObject().put("url","https://omi.local/media/"+key).put("width",item.region.width()).put("height",item.region.height());
  }
  private byte[] imageRegionBytes(Media item)throws Exception{
    String key="document-region-v1:"+hash(item.identity+"\n"+item.inner+"\n"+item.region.toString()+":"+item.targetWidth);byte[] saved=readerPages.get(key);if(saved!=null)return saved;
    Media original=new Media(item.path,item.inner,false,item.identity);original.encodedFile=item.encodedFile;byte[] bytes=imageBytes(original);
    android.graphics.BitmapRegionDecoder decoder=android.graphics.BitmapRegionDecoder.newInstance(bytes,0,bytes.length,false);if(decoder==null)throw new IOException("图片分块解码失败。");
    try{BitmapFactory.Options options=new BitmapFactory.Options();options.inSampleSize=1;while(item.region.width()/options.inSampleSize>item.targetWidth*1.5||(long)item.region.width()*item.region.height()/options.inSampleSize/options.inSampleSize>6000000L)options.inSampleSize*=2;
      Bitmap bitmap=decoder.decodeRegion(item.region,options);if(bitmap==null)throw new IOException("图片分块解码失败。");
      try{ByteArrayOutputStream out=new ByteArrayOutputStream();bitmap.compress(Bitmap.CompressFormat.JPEG,92,out);byte[] result=out.toByteArray();readerPages.put(key,result);return result;}finally{bitmap.recycle();}
    }finally{decoder.recycle();}
  }
  private JSONObject nativePdfPage(JSONObject input)throws Exception{
    Doc d=documents.get(input.getString("id"));if(d==null||d.pdf==null)throw new IOException("原生 PDF 会话不可用。");
    int index=input.getInt("index");boolean preview=input.optBoolean("preview");
    if(d.closed)throw new IOException("文档已关闭。");if(index<0||index>=d.pdfPageCount)throw new IOException("PDF 页码无效。");
    // Registering a destination must not wait for an unrelated preview or
    // speculative page holding PdfRenderer's serial lock. The actual raster
    // supplies its dimensions; cached point sizes help non-native consumers.
    int[] size=d.pdfSizes.get(index);int width=size==null?0:size[0],height=size==null?0:size[1];
    String identity=identity(resolve(d.path)),key=hash(identity+"\nPDF:"+index+":"+preview);Media item=new Media(d.path,"@pdf:"+index,preview,identity);item.pdfDoc=d;item.pdfPage=index;
    item.fitAxis=preview?null:input.optString("fitAxis");
    item.bodyUrl="https://omi.local/media/"+hash(identity+"\nPDF:"+index+":false")+"?v="+mediaEpoch;
    synchronized(media){media.put(key,item);while(media.size()>4000)media.remove(media.keySet().iterator().next());}
    return new JSONObject().put("url","https://omi.local/media/"+key+"?v="+mediaEpoch).put("width",width).put("height",height);
  }
  private static void closeDetailPage(Doc doc){if(doc.detailPage!=null){doc.detailPage.close();doc.detailPage=null;doc.detailPageIndex=-1;}doc.detailPageUse++;}
  void releaseReaderDetails(){if(!closed)readerCleanup.execute(()->{for(Doc doc:documents.values())synchronized(doc){closeDetailPage(doc);}});}
  private byte[] pdfPageBytes(Media item)throws Exception{
    Doc d=item.pdfDoc;int edge=item.preview?360:Math.min(3200,Math.max(1600,Math.max(context.getResources().getDisplayMetrics().widthPixels,context.getResources().getDisplayMetrics().heightPixels)));
    String key="pdf-native-v1:"+hash(item.identity)+":"+item.pdfPage+":"+edge;byte[] saved=readerPages.get(key);if(saved!=null)return saved;
    synchronized(d){
      if(d.closed||d.pdf==null)throw new IOException("文档已关闭。");
      closeDetailPage(d);
      try(PdfRenderer.Page page=d.pdf.openPage(item.pdfPage)){
        double scale=Math.min((double)edge/Math.max(page.getWidth(),page.getHeight()),Math.sqrt(6000000d/((double)page.getWidth()*page.getHeight())));
        Bitmap bitmap=Bitmap.createBitmap(Math.max(1,(int)Math.ceil(page.getWidth()*scale)),Math.max(1,(int)Math.ceil(page.getHeight()*scale)),Bitmap.Config.ARGB_8888);
        try{bitmap.eraseColor(Color.WHITE);page.render(bitmap,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);ByteArrayOutputStream out=new ByteArrayOutputStream();bitmap.compress(Bitmap.CompressFormat.PNG,100,out);byte[] bytes=out.toByteArray();readerPages.put(key,bytes);return bytes;}finally{bitmap.recycle();}
      }
    }
  }
  private byte[] epubEntry(Doc d,String entry,long limit)throws IOException{
    if(d.closed)throw new IOException("文档已关闭。");
    // Keep libarchive's filename compatibility when a legacy name was decoded
    // differently. A selected entry's CRC/length failure must still propagate.
    return d.epubZip==null||!d.epubZip.entries.containsKey(entry)?NativeArchives.entry(d.source,entry,limit):d.epubZip.read(d.source,entry,limit);
  }
  private String chapter(Doc d,int index)throws Exception{
    if(index<0||index>=d.chapters.size())throw new IOException("章节不存在。");String entry=d.chapters.get(index);String html=new String(epubEntry(d,entry,8*1024*1024),StandardCharsets.UTF_8);
    // Sanitization runs in the renderer's detached DOM, before the sandboxed chapter iframe.
    return new JSONObject().put("html",html).put("path",d.path).put("entry",entry).toString();
  }
  private JSONObject epubNavigation(Doc doc)throws Exception{
    JSONArray navigation=new JSONArray();
    for(Map.Entry<String,String> item:doc.epubNavigation.entrySet()){
      try{
        byte[] bytes=epubEntry(doc,item.getValue(),1024*1024);
        navigation.put(new JSONObject().put("path",item.getValue()).put("kind",item.getKey()).put("xml",new String(bytes,StandardCharsets.UTF_8)));
      }catch(IOException invalidNavigation){/* Still allow reading a book with damaged navigation. */}
    }
    return new JSONObject().put("chapters",new JSONArray(doc.chapters)).put("documents",navigation);
  }
  private void save(AtomicFile target,JSONObject data)throws Exception{
    FileOutputStream out=null;try{out=target.startWrite();out.write(data.toString().getBytes(StandardCharsets.UTF_8));target.finishWrite(out);}catch(Exception e){target.failWrite(out);throw e;}
  }
  Object call(String method,JSONObject input)throws Exception{
    if(method.equals("scanLibrary"))return scanLibrary(input);
    boolean nav=method.equals("listDirectory")||method.equals("getResourcePages");
    if(nav)navigationTasks.incrementAndGet();
    foregroundTasks.incrementAndGet();foregroundActivity();
    try{return foregroundCall(method,input);}finally{if(nav)navigationTasks.decrementAndGet();foregroundTasks.decrementAndGet();foregroundActivity();}
  }
  private Object foregroundCall(String method,JSONObject input)throws Exception{
    if(!method.equals("loadData")&&!method.equals("loadViewMemory")&&!method.equals("saveViewMemory")&&!method.equals("clearViewMemory"))awaitReaderCleanup();
    if(method.equals("loadData")||method.equals("saveData")||method.equals("loadViewMemory")||method.equals("saveViewMemory")||method.equals("clearViewMemory")||method.equals("backupData")||method.equals("importDataBackup")||method.equals("restoreDataBackup")||method.equals("hasDataImportBackup")){
      synchronized(dataLock){return dispatch(method,input);}
    }
    if(method.equals("getBookmarkPagePreview")||method.equals("getResourcePages")||method.equals("listDirectory")||method.equals("scanLibrary")){
      fileAccess.readLock().lock();try{if(closed)throw new IOException("文件服务已关闭。");return dispatch(method,input);}finally{fileAccess.readLock().unlock();}
    }
    if(method.equals("getPageImage")){
      fileAccess.readLock().lock();try{if(closed)throw new IOException("文件服务已关闭。");return pageImage(input);}finally{fileAccess.readLock().unlock();}
    }
    if(method.equals("getThumbnail")){
      fileAccess.readLock().lock();try{if(closed)throw new IOException("文件服务已关闭。");return thumbnail(input);}finally{fileAccess.readLock().unlock();}
    }
    synchronized(this){return orderedCall(method,input);}
  }
  private Object orderedCall(String method,JSONObject input)throws Exception{
    java.util.concurrent.locks.Lock lock=method.equals("changeLocalResource")||method.equals("clearAndroidReadCache")?fileAccess.writeLock():fileAccess.readLock();
    lock.lock();try{return dispatch(method,input);}finally{lock.unlock();}
  }
  private Object dispatch(String method,JSONObject input)throws Exception{
    switch(method){
      case "loadViewMemory":{
        File file=viewMemoryFile.getBaseFile();
        if(!file.exists()||file.length()>1024L*1024L)return null;
        try{return new JSONObject(new String(viewMemoryFile.readFully(),StandardCharsets.UTF_8));}
        catch(Exception ignored){return null;}
      }
      case "saveViewMemory":{
        if(input==null||input.optInt("version",0)!=2||input.optJSONArray("entries")==null)return null;
        byte[] bytes=input.toString().getBytes(StandardCharsets.UTF_8);
        if(bytes.length>512*1024)return null;
        save(viewMemoryFile,input);
        return null;
      }
      case "clearViewMemory":{
        viewMemoryFile.delete();
        new File(context.getFilesDir(),"omicomic-view-memory.json").delete();
        new File(context.getFilesDir(),"omicomic-view-memory.json.bak").delete();
        return null;
      }
      case "loadData":{if(!dataFile.getBaseFile().exists())return null;JSONObject saved=new JSONObject(new String(dataFile.readFully(),StandardCharsets.UTF_8));configureCaches(saved.optJSONObject("settings"));return saved;}
      case "saveData":save(dataFile,input.getJSONObject("data"));configureCaches(input.getJSONObject("data").optJSONObject("settings"));return null;
      case "importDataBackup":{
        AtomicFile before=new AtomicFile(new File(context.getFilesDir(),"before-data-import.json"));
        save(before,input.getJSONObject("before"));save(dataFile,input.getJSONObject("data"));configureCaches(input.getJSONObject("data").optJSONObject("settings"));return null;
      }
      case "hasDataImportBackup":return new File(context.getFilesDir(),"before-data-import.json").exists();
      case "restoreDataBackup":{
        AtomicFile before=new AtomicFile(new File(context.getFilesDir(),"before-data-import.json"));
        JSONObject restored=new JSONObject(new String(before.readFully(),StandardCharsets.UTF_8));
        save(dataFile,restored);configureCaches(restored.optJSONObject("settings"));before.delete();return restored;
      }
      case "getAndroidCacheInfo":synchronized(dataLock){return cacheInfo();}
      case "clearAndroidReadCache":readerPages.clear();readerRasters.clear();thumbnails.clear();nativeArchives.release();previewArchives.release();invalidateMedia();synchronized(dataLock){return cacheInfo();}
      case "backupData":save(new AtomicFile(new File(context.getFilesDir(),"before-file-operation.json")),input.getJSONObject("data"));return null;
      case "listDirectory":return directory(input.getString("path"));
      case "scanLibrary":return scanLibrary(input);
      case "catalogStats":return catalogStats();
      case "getResourcePages":return pages(input.getString("path"));
      case "getPageImage":return pageImage(input);
      case "getThumbnail":return thumbnail(input);
      case "refreshThumbnails":refreshThumbnails();return null;
      case "invalidateFolderCovers":invalidateFolderCovers(input.getString("path"));return null;
      case "getReadablePageCount":return pageCounts.get(identity(resolve(input.getString("path"))));
      case "checkResourcePath":{String p=input.getString("path");try{Entry e=resolve(p);return new JSONObject().put("path",p).put("exists",true).put("readable",true).put("isDirectory",e.directory);}catch(Exception e){return new JSONObject().put("path",p).put("exists",false).put("readable",false).put("reason","文件不存在或目录授权已失效。");}}
      case "getBookmarkPagePreview":{
        String path=input.getString("sourcePath"),type=input.optString("sourceType"),name=input.optString("pageName","");
        String inner=input.optString("archiveInnerPath",name);
        String url;
        if(type.equals("archive")&&!inner.isEmpty())url=registerMedia(path,inner,true);
        else if(type.equals("folder")&&!name.isEmpty()&&!name.contains("/")&&!name.contains("\\"))url=registerMedia(path+"/"+name,null,true);
        else if(type.equals("image"))url=registerMedia(path,null,true);
        else return new JSONObject().put("dataUrl","");
        if(input.optBoolean("warmOnly")){
          String key=Uri.parse(url).getLastPathSegment();
          Media item;
          synchronized(media){item=media.get(key);}
          if(item!=null&&thumbnails.get(key+":native")==null&&thumbnails.get(previewCacheKey(key,false))==null){
            byte[] jpeg=decodedReaderPreview(item);
            if(jpeg!=null)thumbnails.put(key+":native",jpeg);
          }
        }
        return new JSONObject().put("dataUrl",url);
      }
      case "releaseReaderResource":nativeArchives.release();return null;
      case "changeLocalResource":return change(input);
      case "openDocument":return openDocument(input);
      case "closeDocument":closeDocument(input.getString("id"));return null;
      case "readDocumentRange":{Doc d=documents.get(input.getString("id"));if(d==null)throw new IOException("文档已关闭。");return Base64.encodeToString(d.source.range(input.getLong("begin"),input.getLong("end")),Base64.NO_WRAP);}
      case "registerDocumentImage":return registerDocumentImage(input);
      case "renderDocumentImage":return documentImageRegion(input);
      case "renderDocumentPage":return nativePdfPage(input);
      case "readDocumentNavigation":{Doc d=documents.get(input.getString("id"));if(d==null)throw new IOException("文档已关闭。");return epubNavigation(d);}
      case "readDocumentChapter":{Doc d=documents.get(input.getString("id"));if(d==null)throw new IOException("文档已关闭。");return chapter(d,input.getInt("index"));}
      case "epubImage":{String entry=resolveZip(input.getString("entry"),input.getString("href"));if(!image(entry))return null;String path=input.getString("path"),url=registerMedia(path,entry,false);String preview=registerMedia(path,entry,true);Media item;synchronized(media){item=media.get(Uri.parse(url).getLastPathSegment());}ImageAnimation.Info info=animationInfo(item);if(info!=null)return new JSONObject().put("url",url).put("preview",preview).put("animated",true).put("width",info.width).put("height",info.height);return documentImageInfo(url,preview,imageBytes(item));}
      default:throw new IOException("未知本地操作："+method);
    }
  }
  WebResourceResponse documentRange(String id,long begin,long end)throws Exception {
    Doc doc=documents.get(id);if(doc==null)throw new IOException("文档已关闭。");
    byte[] bytes;
    // The response owns its bytes, so a concurrent reader close cannot invalidate
    // an in-flight WebView stream or keep the source descriptor alive afterward.
    synchronized(doc){bytes=doc.source.range(begin,end);}
    Map<String,String> headers=new HashMap<>();headers.put("Cache-Control","no-store");headers.put("X-Content-Type-Options","nosniff");headers.put("Content-Length",String.valueOf(bytes.length));
    return new WebResourceResponse("application/octet-stream",null,200,"OK",headers,new ByteArrayInputStream(bytes));
  }
  private void closeDocument(String id)throws IOException {Doc doc=documents.remove(id);if(doc!=null)synchronized(doc){doc.closed=true;doc.epubZip=null;closeDetailPage(doc);if(doc.pdf!=null)doc.pdf.close();doc.source.close();if(doc.imageDirectory!=null){File[] files=doc.imageDirectory.listFiles();if(files!=null)for(File image:files)image.delete();doc.imageDirectory.delete();}}}
  synchronized void close(){
    fileAccess.writeLock().lock();try{
      closed=true;
      archivePages.clear();nativeArchives.close();previewArchives.close();
      for(String id:new ArrayList<>(documents.keySet()))try{closeDocument(id);}catch(IOException ignored){}
      documents.clear();
      indexWrites.execute(directoryIndex::close);indexWrites.shutdown();readerCleanup.shutdown();
    }finally{fileAccess.writeLock().unlock();}
  }
  static String hash(String text)throws Exception{byte[] digest=MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));char[] hex="0123456789abcdef".toCharArray(),result=new char[digest.length*2];for(int i=0;i<digest.length;i++){result[i*2]=hex[(digest[i]>>>4)&15];result[i*2+1]=hex[digest[i]&15];}return new String(result);}
}

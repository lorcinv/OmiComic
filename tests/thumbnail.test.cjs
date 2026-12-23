const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

function serviceWith(archive, nativeImage) {
  const original = Module._load;
  Module._load = function(id, ...args) {
    if (id === 'electron') return { nativeImage, app: {getPath: () => os.tmpdir()} };
    if (id === './thumbnailDecoder') return {thumbnailConcurrency:()=>1,decodeThumbnail:async(file,load,_signal,options)=>{
      if(!nativeImage.createThumbnailFromPath)throw Error('Decoder not provided');
      if(load)assert.ok((await load()).length>0);
      const edge=options?.maxEdge??360;
      const image=await nativeImage.createThumbnailFromPath(file,{width:edge,height:edge});
      return {url:image.toDataURL(),width:edge,height:edge};
    }};
    if (id === './archiveService') return {
      是压缩包服务错误: error => Boolean(error.code), ...archive,
      读取压缩包封面列表: archive.读取压缩包图片列表,
    };
    return original.call(this, id, ...args);
  };
  try {
    const file = require.resolve('../dist-electron/services/thumbnailService');
    delete require.cache[file];
    delete require.cache[require.resolve('../dist-electron/services/pagePreviewService')];
    return require(file);
  } finally { Module._load = original; }
}
async function source(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'omicomic-thumbnail-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('omicomic-thumbnail-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const file = path.join(root, 'test.cbz'); await fs.writeFile(file, 'fixture');
  return file;
}
function image(width, height, bytes = 24) {
  const data = Buffer.alloc(bytes);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(data);
  data.writeUInt32BE(width,16); data.writeUInt32BE(height,20);
  return data;
}
function decoder(onDecode = () => {}) {
  return { createFromBuffer(data) {
    onDecode(data);
    return { isEmpty: () => false, getSize: () => ({ width: data.readUInt32BE(16), height: data.readUInt32BE(20) }),
      resize: options => ({ toDataURL: () => `resized:${options.width}x${options.height}` }), toDataURL: () => 'decoded' };
  } };
}

async function folderWithCover(t, name, data) {
  const folder = path.join(path.dirname(await source(t)), 'Book');
  const cover = path.join(folder, name);
  await fs.mkdir(folder);
  await fs.writeFile(cover, data);
  await fs.writeFile(path.join(folder, '001.png'), image(100, 100));
  return { folder, cover };
}

test('file and archive covers use the asynchronous bounded native decode lane', async t => {
  const archive=await source(t),file=path.join(path.dirname(archive),'page.png'),data=image(3500,5200);
  await fs.writeFile(file,data);let calls=0,active=0,peak=0;
  const service=serviceWith({
    读取压缩包图片列表:async()=>[{virtualPath:'001.png',size:data.length}],读取压缩包单张图片:async()=>data,
  },{
    createFromBuffer(){throw Error('Synchronous cover decode must not run');},
    async createThumbnailFromPath(filename,size){
      calls++;peak=Math.max(peak,++active);assert.deepEqual(size,{width:720,height:720});
      if(filename===file)assert.deepEqual(await fs.readFile(filename),data);await new Promise(r=>setImmediate(r));active--;
      return {isEmpty:()=>false,toDataURL:()=> 'data:image/png;base64,async'};
    },
  });
  const results=await Promise.all([service.获取缩略图({path:file,type:'image'}),service.获取缩略图({path:archive,type:'archive'})]);
  assert.ok(results.every(r=>r.url==='data:image/png;base64,async'));assert.equal(calls,2);assert.equal(peak,1);
});

for (const name of ['000.png', 'cover.png']) {
  test(`folder covers keep a 5 MiB ${name} ahead of a smaller 001.png`, async t => {
    const { folder } = await folderWithCover(t, name, image(1000, 1500, 5 * 1024 * 1024));
    const decoded = [];
    const service = serviceWith({}, decoder(data => decoded.push(data.readUInt32BE(16))));

    assert.equal((await service.获取缩略图({ path: folder, type: 'folder' })).url, 'resized:480x720');
    assert.deepEqual(decoded, [1000]);
  });
}

test('folder covers fall back when the priority image fails decoding', async t => {
  const { folder } = await folderWithCover(t, 'cover.png', image(1000, 1500));
  const decoded = [];
  const native = decoder();
  const service = serviceWith({}, {
    createFromBuffer(data) {
      const width = data.readUInt32BE(16);
      decoded.push(width);
      return width === 1000 ? { isEmpty: () => true } : native.createFromBuffer(data);
    },
  });

  assert.equal((await service.获取缩略图({ path: folder, type: 'folder' })).url, 'decoded');
  assert.deepEqual(decoded, [1000, 100]);
});

test('folder covers skip a priority image above 64 MiB before decoding', async t => {
  const { folder, cover } = await folderWithCover(t, '000.png', image(1000, 1500));
  await fs.truncate(cover, 64 * 1024 * 1024 + 1);
  const decoded = [];
  const service = serviceWith({}, decoder(data => decoded.push(data.readUInt32BE(16))));

  assert.equal((await service.获取缩略图({ path: folder, type: 'folder' })).url, 'decoded');
  assert.deepEqual(decoded, [100]);
});

test('folder covers recompute instead of reading a valid folder-v2 disk entry', async t => {
  const { folder } = await folderWithCover(t, '000.png', image(1000, 1500));
  const disk = require('../dist-electron/services/thumbnailDiskCache');
  disk.configureThumbnailDiskCache(path.join(path.dirname(folder), 'cover-cache'));
  t.after(() => disk.configureThumbnailDiskCache(undefined));
  const stat = await fs.stat(folder);
  const signature = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:d`;
  const oldKey = `folder-v2:${folder}`;
  const pixel = await fs.readFile(path.join(__dirname, 'fixtures/images/pixel.png'));
  const oldCover = { url: `data:image/png;base64,${pixel.toString('base64')}` };
  await disk.writeThumbnailDisk(oldKey, signature, oldCover);
  assert.deepEqual(await disk.readThumbnailDisk(oldKey, signature), oldCover);

  const service = serviceWith({}, decoder());
  assert.equal((await service.获取缩略图({ path: folder, type: 'folder' })).url, 'resized:480x720');
});

test('folder covers reuse memory and disk pixels and invalidate a changed nested source', async t => {
  const file=await source(t),root=path.join(path.dirname(file),'Books'),nested=path.join(root,'Chapter'),page=path.join(nested,'001.png');
  await fs.mkdir(nested,{recursive:true});await fs.writeFile(page,image(1000,1500));
  const disk=require('../dist-electron/services/thumbnailDiskCache');disk.configureThumbnailDiskCache(path.join(path.dirname(file),'cover-cache'));
  t.after(()=>disk.configureThumbnailDiskCache(undefined));
  let decoded=0;
  const native={createFromBuffer(){decoded++;return {isEmpty:()=>false,getSize:()=>({width:1000,height:1500}),resize:()=>({toDataURL:()=> 'data:image/png;base64,AA=='})};}};
  let service=serviceWith({},native);const input={path:root,type:'folder'};
  const first=await service.获取缩略图(input);assert.equal(decoded,1);assert.equal(first.childFolderCount,1);
  assert.deepEqual(await service.获取缩略图(input),first);assert.equal(decoded,1);
  const stat=await fs.stat(root),signature=`${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:d`;
  await disk.writeThumbnailDisk(`folder-v3:${root}`,signature,first);
  service=serviceWith({},native);assert.deepEqual(await service.获取缩略图(input),first);assert.equal(decoded,1);
  await fs.writeFile(page,image(1000,1500,40));
  assert.equal((await service.获取缩略图(input)).url,first.url);assert.equal(decoded,2);
  await service.clearThumbnailCache();
});

test('persistent file covers survive a service restart, reject changed versions and recover from corrupt cache',async t=>{
 const file=await source(t),folder=path.join(path.dirname(file),'covers');
 const disk=require('../dist-electron/services/thumbnailDiskCache');disk.configureThumbnailDiskCache(folder);
 const priorWrites=disk.thumbnailDiskMetrics.writes;
 let reads=0;
 const archive={读取压缩包图片列表:async()=>[{virtualPath:'1.png',size:24}],读取压缩包单张图片:async()=>{reads++;return image(100,100);}};
 const decode={createFromBuffer:()=>({isEmpty:()=>false,getSize:()=>({width:100,height:100}),toDataURL:()=> 'data:image/png;base64,AAAA'})};
 let service=serviceWith(archive,decode);const input={path:file,type:'archive'};
 await service.获取缩略图(input);
 const wait=async count=>{const until=Date.now()+3000;while(disk.thumbnailDiskMetrics.writes<priorWrites+count){assert.ok(Date.now()<until);await new Promise(resolve=>setTimeout(resolve,10));}};
 await wait(1);service=serviceWith(archive,decode);
 assert.equal((await service.获取缩略图(input)).url,'data:image/png;base64,AAAA');assert.equal(reads,1);
 assert.equal(disk.thumbnailDiskMetrics.writes-priorWrites,1,'a disk hit does not rewrite the same cover');
 assert.ok(disk.thumbnailDiskMetrics.hits>0);
 await fs.appendFile(file,'new-version');service=serviceWith(archive,decode);await service.获取缩略图(input);assert.equal(reads,2);
 await wait(2);for(const name of await fs.readdir(folder))if(name.endsWith('.json'))await fs.writeFile(path.join(folder,name),'broken');
 service=serviceWith(archive,decode);await service.获取缩略图(input);assert.equal(reads,3);
 await service.clearThumbnailCache();
 disk.configureThumbnailDiskCache(undefined);
});

test('18.2 MP / >12 MiB archive cover keeps priority over a smaller later page and is resized', async t => {
  const file = await source(t);
  const data = image(3500, 5200, 13 * 1024 * 1024);
  const reads = [];
  const service = serviceWith({
    读取压缩包图片列表: async () => [{virtualPath:'001.png',size:data.length},{virtualPath:'002-cover.png',size:100}],
    读取压缩包单张图片: async (_file, name, limit) => { reads.push(name); assert.ok(limit >= data.length); return data; },
  }, decoder());
  assert.equal((await service.获取缩略图({path:file,type:'archive'})).url, 'resized:437x650');
  assert.deepEqual(reads, ['001.png']);
});

test('an unreadable first archive page shows a placeholder instead of another page', async t => {
  const file = await source(t);
  let decoded = 0;
  const reads = [];
  const service = serviceWith({
    读取压缩包图片列表: async () => [
      {virtualPath:'001.png',size:24},{virtualPath:'002.png',size:24},
      {virtualPath:'003.png',size:13*1024*1024},{virtualPath:'004.png',size:65*1024*1024},
    ],
    读取压缩包单张图片: async (_file,name) => {
      reads.push(name);
      return name === '001.png' ? image(8192,8192) : name === '002.png' ? Buffer.from('bad image') : image(3500,5200);
    },
  }, decoder(() => decoded++));
  assert.equal((await service.获取缩略图({path:file,type:'archive'})).url, null);
  assert.deepEqual(reads,['001.png']); assert.equal(decoded,0);
});

test('concurrent cover requests share decoding; transient empty result is not cached', async t => {
  const file = await source(t); let reads = 0; let release;
  const gate = new Promise(resolve => { release = resolve; });
  const service = serviceWith({
    读取压缩包图片列表: async () => { reads++; await gate; if(reads === 1) throw Object.assign(new Error('temporary I/O'), {code:'ARCHIVE_READ_FAILED'}); return [{virtualPath:'1.png',size:24}]; },
    读取压缩包单张图片: async () => image(100,100),
  }, decoder());
  const input = {path:file,type:'archive'};
  const requests = Array.from({length:12}, () => service.获取缩略图(input));
  // Wait until all asynchronous stat calls have joined the same pending load.
  await new Promise(resolve => setTimeout(resolve,50)); release();
  assert.ok((await Promise.all(requests)).every(result => result.url === null && result.retryable));
  assert.equal(reads,1);
  assert.equal((await service.获取缩略图(input)).url,'decoded'); assert.equal(reads,2);
  assert.equal((await service.获取缩略图(input)).url,'decoded'); assert.equal(reads,2);
  await fs.writeFile(file,'replacement archive');
  assert.equal((await service.获取缩略图(input)).url,'decoded'); assert.equal(reads,3);
});

test('encrypted archives do not request a retry, failed native decoding never returns full image bytes', async t => {
  const file = await source(t);
  const encrypted = serviceWith({读取压缩包图片列表: async () => {throw {code:'ARCHIVE_ENCRYPTED'};}}, decoder());
  assert.deepEqual(await encrypted.获取缩略图({path:file,type:'archive'}), {url:null,retryable:false});
  const broken = serviceWith({
    读取压缩包图片列表: async () => [{virtualPath:'1.png',size:24}],
    读取压缩包单张图片: async () => image(100,100),
  }, {createFromBuffer: () => ({isEmpty: () => true})});
  assert.equal((await broken.获取缩略图({path:file,type:'archive'})).url,null);
});

test('cover sizing mirrors Android power-of-2 sampling and max clamp within 576-720px', () => {
  const {
    DESKTOP_COVER_MIN_EDGE,
    DESKTOP_COVER_MAX_EDGE,
    coverSampleSize,
    coverTargetSize,
    resolveDesktopCoverSize,
  } = require('../dist-electron/shared/coverSizing');
  assert.equal(DESKTOP_COVER_MIN_EDGE, 576);
  assert.equal(DESKTOP_COVER_MAX_EDGE, 720);

  // Never upscale small images; keep [576, 720] images untouched.
  assert.deepEqual(resolveDesktopCoverSize(320, 480), { width: 320, height: 480 });
  assert.deepEqual(resolveDesktopCoverSize(576, 432), { width: 576, height: 432 });
  assert.deepEqual(resolveDesktopCoverSize(480, 720), { width: 480, height: 720 });

  // Largest power-of-2 sample preserving >= 576px lands cleanly in [576, 720].
  const sampledCases = [
    [1152, 864, 2, 576, 432],
    [1200, 900, 2, 600, 450],
    [1400, 1400, 2, 700, 700],
    [1440, 1080, 2, 720, 540],
    [2400, 2400, 4, 600, 600],
    [2560, 1920, 4, 640, 480],
    [3500, 5200, 8, 437, 650],
  ];
  for (const [w, h, expectedSample, expectedW, expectedH] of sampledCases) {
    assert.equal(coverSampleSize(w, h), expectedSample, `sample ${w}x${h}`);
    assert.deepEqual(resolveDesktopCoverSize(w, h), { width: expectedW, height: expectedH }, `resolve ${w}x${h}`);
  }

  // When power-of-2 sample stays above 720px, clamp longest edge to 720px keeping aspect ratio.
  const clampedCases = [
    [1000, 1500, 2, 480, 720],
    [1600, 1200, 2, 720, 540],
    [1920, 1080, 2, 720, 405],
    [6000, 4000, 8, 720, 480],
    [1, 4000, 4, 1, 720],
  ];
  for (const [w, h, expectedSample, expectedW, expectedH] of clampedCases) {
    assert.equal(coverSampleSize(w, h), expectedSample, `sample ${w}x${h}`);
    assert.deepEqual(coverTargetSize(w, h), { width: expectedW, height: expectedH }, `target ${w}x${h}`);
    assert.deepEqual(resolveDesktopCoverSize(w, h), { width: expectedW, height: expectedH }, `resolve ${w}x${h}`);
  }
});

test('cover-v2 disk cache ignores legacy cover-v1 entries', async t => {
  const { folder } = await folderWithCover(t, '000.png', image(1000, 1500));
  const disk = require('../dist-electron/services/thumbnailDiskCache');
  disk.configureThumbnailDiskCache(path.join(path.dirname(folder), 'cover-v2-cache'));
  t.after(() => disk.configureThumbnailDiskCache(undefined));
  const stat = await fs.stat(folder);
  const key = `folder-v3:${folder}`;
  const signature = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:d`;
  const pixel = await fs.readFile(path.join(__dirname, 'fixtures/images/pixel.png'));
  const legacyCover = { url: `data:image/png;base64,${pixel.toString('base64')}` };
  await disk.writeThumbnailDisk(key, signature, legacyCover, 'cover-v1');
  assert.deepEqual(await disk.readThumbnailDisk(key, signature, 'cover-v1'), legacyCover);
  assert.equal(await disk.readThumbnailDisk(key, signature), undefined);

  const service = serviceWith({}, decoder());
  assert.equal((await service.获取缩略图({ path: folder, type: 'folder' })).url, 'resized:480x720');
});

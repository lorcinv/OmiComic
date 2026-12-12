const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { deflateRawSync } = require('node:zlib');
const archive = require('../dist-electron/services/archiveService');
const { ARCHIVE_LIMITS, createEntryGuard, validateEntryName } = require('../dist-electron/services/archiveSafety');
const { path7z: path7za } = require('7zip-bin-full');
const exec = promisify(execFile);
const crcTable = Uint32Array.from({length:256}, (_, n) => {for(let i=0;i<8;i++) n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(data) { let n=0xffffffff; for(const b of data)n=crcTable[(n^b)&255]^(n>>>8);return(n^0xffffffff)>>>0; }
function zip(entries) {
  const chunks = [], directory = []; let offset=0;
  for(const e of entries) {
    const name=Buffer.from(e.name); const data=e.data||Buffer.from('image fixture'); const crc=e.badCrc?0:crc32(data);
    const packed=e.deflate?deflateRawSync(data):data, method=e.deflate?8:0;
    const local=Buffer.alloc(30); local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800|(e.encrypted?1:0),6);local.writeUInt16LE(method,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length+(e.encrypted?12:0),18);local.writeUInt32LE(e.declaredSize??data.length,22);local.writeUInt16LE(name.length,26);
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800|(e.encrypted?1:0),8);central.writeUInt16LE(method,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(packed.length+(e.encrypted?12:0),20);central.writeUInt32LE(e.declaredSize??data.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42);
    chunks.push(local,name,packed);directory.push(central,name);offset+=local.length+name.length+packed.length;
  }
  const dir=Buffer.concat(directory);const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...chunks,dir,end]);
}
async function temp(t) { const dir=await fs.mkdtemp(path.join(os.tmpdir(),'omicomic-archive-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir; }
async function fixture(t,name,entries) { const dir=await temp(t);const p=path.join(dir,name);await fs.writeFile(p,zip(entries));return p; }
const hasCode = code => error => error.code === code;
test('top-level STORE reads exact bytes through short positioned reads and reuses a validated offset', async t => {
  const data = Buffer.alloc(256 * 1024 + 19, 137), name = '章/001.jpg';
  const file = await fixture(t,'short.zip',[{name,data}]);
  await archive.读取压缩包图片列表(file);
  const open = fs.open, positions = [], opened = [];
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args);
    if (args[0] !== file) return handle;
    opened.push(handle);
    const read = handle.read.bind(handle);
    handle.read = (buf, offset, length, position) => {
      positions.push(position);
      return read(buf, offset, Math.min(length, position < 30 ? 7 : 4093), position);
    };
    return handle;
  });
  const before = archive.archiveMetrics.storedReads;
  for (let i=0;i<2;i++) assert.deepEqual(await archive.读取压缩包单张图片(file,name),data);
  assert.equal(archive.archiveMetrics.storedReads-before,2);
  assert.equal(opened.length,1);
  assert.equal(positions.filter(n=>n===0).length,1);
  assert.ok(positions.length>100);
  const replacement = Buffer.from('new image');
  await fs.writeFile(file,zip([{name:'0.png'},{name,data:replacement}]));
  assert.deepEqual(await archive.读取压缩包单张图片(file,name),replacement);
  assert.equal(opened[0].fd,-1);
  archive.closeStoredZipHandles();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opened.at(-1).fd,-1);
});

test('STORE closes an idle handle and falls back to incremental CRC when zlib lacks crc32', async t => {
  const zlib = require('node:zlib'), {zipCrc32} = require('../dist-electron/services/storedZipReader');
  const original=zlib.crc32;
  try {
    zlib.crc32=undefined;
    assert.equal(zipCrc32(Buffer.from('56789'),zipCrc32(Buffer.from('1234'))),0xcbf43926);
  } finally { zlib.crc32=original; }
  const file=await fixture(t,'idle.zip',[{name:'a.png'}]);
  await archive.读取压缩包图片列表(file);
  const open=fs.open;
  let current;
  t.mock.method(fs,'open',async (...args)=>current=await open(...args));
  t.mock.timers.enable({apis:['setTimeout']});
  await archive.读取压缩包单张图片(file,'a.png');
  t.mock.timers.tick(29999);
  assert.notEqual(current.fd,-1);
  t.mock.timers.tick(1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(current.fd,-1);
});

test('STORE rejects changed archives, a damaged payload, and invalid local headers', async t => {
  const name='a.jpg', entries=[{name}];
  for(const offset of [0,30,36,28]) {
    const file=await fixture(t,'broken.zip',entries);
    const bytes=zip(entries);
    if (offset===28) bytes.writeUInt16LE(65535,28); else bytes[offset]^=1;
    await fs.writeFile(file,bytes);
    await assert.rejects(archive.读取压缩包单张图片(file,name),hasCode('ARCHIVE_READ_FAILED'));
  }
  const file=await fixture(t,'changed.zip',entries);
  await archive.读取压缩包图片列表(file);
  const open=fs.open;
  t.mock.method(fs,'open',async (...args)=>{
    const handle=await open(...args), read=handle.read.bind(handle);
    if(args[0]===file) handle.read=async (...args)=>{
      const result=await read(...args);
      if(args[3]===35) await fs.appendFile(file,'!');
      return result;
    };
    return handle;
  });
  await assert.rejects(archive.读取压缩包单张图片(file,name),hasCode('ARCHIVE_READ_FAILED'));
});

test('STORE accepts zero-byte CRC and rejects payloads crossing the central directory',async t=>{
  const name='a.jpg';
  const empty=await fixture(t,'empty.zip',[{name,data:Buffer.alloc(0)}]);
  assert.deepEqual(await archive.读取压缩包单张图片(empty,name),Buffer.alloc(0));
  // A well-formed local extra field consumes the four bytes of the real payload.
  // Without a directory bound, reading the central signature would pass the CRC.
  const bytes=zip([{name,data:Buffer.from([0xfe,0xca,0,0])}]);
  const central=30+Buffer.byteLength(name)+4;
  bytes.writeUInt16LE(4,28);
  for (const at of [14,central+16]) bytes.writeUInt32LE(crc32(bytes.subarray(central,central+4)),at);
  const file=await fixture(t,'overlap.zip',[]);
  await fs.writeFile(file,bytes);
  await assert.rejects(archive.读取压缩包单张图片(file,name),hasCode('ARCHIVE_READ_FAILED'));
});

test('DEFLATE, ZIP64 version, nested and encrypted entries stay outside direct STORE',async t=>{
  const before=archive.archiveMetrics.storedReads;
  const data=Buffer.from('verified');
  const deflated=await fixture(t,'deflated.zip',[{name:'a.jpg',deflate:true,data}]);
  assert.deepEqual(await archive.读取压缩包单张图片(deflated,'a.jpg'),data);
  const nested=await fixture(t,'outer.zip',[{name:'nested.zip',data:zip([{name:'a.jpg',data}])}]);
  const [entry]=await archive.读取压缩包图片列表(nested);
  assert.deepEqual(await archive.读取压缩包单张图片(nested,entry.virtualPath),data);
  const version=zip([{name:'a.jpg',data}]);
  version.writeUInt16LE(45,4); version.writeUInt16LE(45,35+data.length+6);
  const file=await fixture(t,'version.zip',[]);
  await fs.writeFile(file,version);
  assert.deepEqual(await archive.读取压缩包单张图片(file,'a.jpg'),data);
  const encrypted=await fixture(t,'encrypted.zip',[{name:'a.jpg',encrypted:true}]);
  await assert.rejects(archive.读取压缩包单张图片(encrypted,'a.jpg'),hasCode('ARCHIVE_ENCRYPTED'));
  assert.equal(archive.archiveMetrics.storedReads,before);
});

test('body and preview borrow the same verified STORE buffer in either order', async t=>{
  const {prepareDesktopImage,readCachedDesktopArchiveBytes}=require('../dist-electron/services/desktopImageService');
  const {statSignature}=require('../dist-electron/services/storedZipReader');
  const file=await fixture(t,'shared.zip',[{name:'a.jpg'},{name:'b.jpg'}]);
  const stamp=statSignature(await fs.stat(file)), before=archive.archiveMetrics.zipReads;
  for(const name of ['a.jpg','b.jpg']){
    let pixels;
    const page={innerPath:name,load:(signal,priority)=>archive.读取压缩包单张图片(file,name,undefined,priority,false,signal)};
    const preview=()=>readCachedDesktopArchiveBytes(file,'image/jpeg',stamp,page);
    const body=()=>prepareDesktopImage(file,'image/jpeg',bytes=>{pixels=bytes;return null;},page);
    if(name==='a.jpg'){const image=await preview();await body();assert.equal(image,pixels);}
    else {await body();assert.equal(await preview(),pixels);}
  }
  assert.equal(archive.archiveMetrics.zipReads-before,2);
});
test('cached single-page reads skip catalog copies and public entries do not alias the cache',async t=>{
 const entries=Array.from({length:67},(_,i)=>({name:i+'.png',data:Buffer.from(String(i))}));
 const file=await fixture(t,'cached.cbz',entries);
 const listing=await archive.读取压缩包图片列表(file),covers=await archive.读取压缩包封面列表(file);
 listing[1].virtualPath='changed';covers[0].size=Number.MAX_SAFE_INTEGER;
 const original=Array.prototype.map;
 let copies=0;
 Array.prototype.map=function(...args){
  if(this.length===entries.length&&this[0]?.virtualPath==='0.png')copies++;
  return original.apply(this,args);
 };
 try{
  for(const name of ['0.png','1.png','66.png'])assert.equal((await archive.读取压缩包单张图片(file,name)).toString(),name.split('.')[0]);
  assert.equal(copies,0);
 }finally{Array.prototype.map=original;}
 assert.equal((await archive.读取压缩包图片列表(file))[1].virtualPath,'1.png');
 const outer=await fixture(t,'outer.cbz',[{name:'child.cbz',data:zip(entries)}]);
 const [page]=await archive.读取压缩包图片列表(outer);
 page.archiveChain[0]='changed.cbz';
 assert.equal((await archive.读取压缩包单张图片(outer,page.virtualPath)).toString(),'0');
});
test('ZIP/CBZ naturally sorted, nested Unicode, exact bytes', async t => {
 const p=await fixture(t,'comic.cbz',[{name:'章/10.jpg'},{name:'章/2.jpg'},{name:'README.txt'}]);
 assert.deepEqual((await archive.读取压缩包图片列表(p)).map(e=>e.virtualPath),['章/2.jpg','章/10.jpg']);
 assert.equal((await archive.读取压缩包单张图片(p,'章/2.jpg')).toString(),'image fixture');
});

test('cancelled page extraction releases its archive lane and leaves the source readable', async t => {
 const p=await fixture(t,'cancel.cbz',[{name:'large.png',data:Buffer.alloc(24*1024*1024,72)},{name:'next.png',data:Buffer.from('next page')}]);
 const controller=new AbortController();
 const cancelled=assert.rejects(archive.读取压缩包单张图片(p,'large.png',undefined,'foreground',false,controller.signal));
 setTimeout(()=>controller.abort(),2); await cancelled;
 assert.equal((await archive.读取压缩包单张图片(p,'next.png',undefined,'foreground')).toString(),'next page');
 assert.equal((await archive.读取压缩包单张图片(p,'large.png',undefined,'foreground')).length,24*1024*1024);
});

test('mixed scan-prefix ZIP pages form one numeric sequence without changing entry identities or bytes',async t=>{
 const entries=['书名091.png','P086.png','_c.png','P001.png','P000B.jpg','书名090.png','P000A.jpg'].map(name=>({name,data:Buffer.from(name)}));
 const p=await fixture(t,'mixed.cbz',entries);
 assert.deepEqual((await archive.读取压缩包图片列表(p)).map(e=>e.virtualPath),['_c.png','P000A.jpg','P000B.jpg','P001.png','P086.png','书名090.png','书名091.png']);
 assert.equal((await archive.读取压缩包单张图片(p,'书名090.png')).toString(),'书名090.png');
});

test('mixed GIF/JPG ZIP pages retain numeric order and original entry bytes',async t=>{
 const names=require('./helpers/mixedImageNames.cjs');
 const p=await fixture(t,'mixed-animation.cbz',[...names].reverse().map(name=>({name,data:Buffer.from(name)})));
 assert.deepEqual((await archive.读取压缩包图片列表(p)).map(e=>e.virtualPath),names);
 assert.equal((await archive.读取压缩包单张图片(p,'00016-GIF.gif')).toString(),'00016-GIF.gif');
});

test('trailing underscore pages stay in order in desktop folders, CBZ and nested ZIP', async t => {
 const { listDirectoryImages } = require('../dist-electron/services/directoryService.js');
 const { sortReaderPages } = require('../dist-electron/shared/readerPreferences.js');
 const folder = await temp(t);
 const data = await fs.readFile(path.join(__dirname, 'fixtures/images/pixel.png'));
 const expected = ['004.png', '005_.png', '006.png'];
 const entries = [...expected].reverse().map(name => ({ name, data }));
 for (const { name } of entries) await fs.writeFile(path.join(folder, name), data);
 const names = await listDirectoryImages(folder, { authorizedRoot: folder });
 const pages = names.map((name, index) => ({ name, index, type: 'folder-image', sourcePath: path.join(folder, name) }));
 assert.deepEqual(sortReaderPages(pages, 'name-asc').map(page => page.name), expected);

 const direct = await fixture(t, 'pages.cbz', entries);
 const directPages = await archive.读取压缩包图片列表(direct);
 assert.deepEqual(directPages.map(page => page.virtualPath), expected);
 assert.deepEqual(await archive.读取压缩包单张图片(direct, directPages[1].virtualPath), data);

 for (const deflate of [false, true]) {
   const nested = await fixture(t, 'nested.cbz', [{ name: 'chapter.zip', data: zip(entries), deflate }]);
   const pages = await archive.读取压缩包图片列表(nested);
   assert.deepEqual(pages.map(page => page.archiveChain), expected.map(name => ['chapter.zip', name]));
   assert.deepEqual(await archive.读取压缩包单张图片(nested, pages[1].virtualPath), data);
 }
});

test('desktop folder, CBZ and nested ZIP agree on separated sections and calibrated scans', async t => {
 const { listDirectoryImages } = require('../dist-electron/services/directoryService.js');
 const { sortReaderPages } = require('../dist-electron/shared/readerPreferences.js');
 const cases = require('./helpers/pageOrderCases.cjs');
 const folder = await temp(t);
 for (const name of [...cases.reported].reverse()) await fs.writeFile(path.join(folder, name), name);
 const files = await listDirectoryImages(folder, { authorizedRoot: folder });
 const rows = files.map((name, index) => ({ name, index, type: 'folder-image', sourcePath: path.join(folder, name) }));
 assert.deepEqual(sortReaderPages(rows, 'name-asc').map(page => page.name), cases.reported);

 for (const [label, expected] of Object.entries(cases)) {
   const entries = [...expected].reverse().map(name => ({ name, data: Buffer.from(name) }));
   for (const nested of [false, true]) {
     const file = nested ? await fixture(t, label + '.zip', [{ name: 'part.zip', data: zip(entries) }])
       : await fixture(t, label + '.cbz', entries);
     // Resolve cold, before the full index can supply the answer.
     const [cover] = await archive.读取压缩包封面列表(file);
     const pages = await archive.读取压缩包图片列表(file);
     assert.deepEqual(pages.map(page => page.archiveChain?.at(-1) ?? page.virtualPath), expected, label);
     assert.equal(cover.virtualPath, pages[0].virtualPath);
     assert.equal((await archive.读取压缩包单张图片(file, cover.virtualPath)).toString(), expected[0]);
   }
 }
});

test('nested ZIP/ZIP and ZIP/RAR pages retain exact names, bytes, and natural page order', async t => {
 const inner=zip([{name:'页10.png',data:Buffer.from('ten')},{name:'页2.png',data:Buffer.from('two')}]);
 const p=await fixture(t,'nested.zip',[{name:'卷 [1].zip',data:inner},{name:'卷2.rar',data:rar([{name:'1.jpg',data:Buffer.from('rar inner')}])}]);
 const pages=await archive.读取压缩包图片列表(p);
 assert.equal(pages.length,3);
 assert.deepEqual(pages[0].archiveChain,['卷 [1].zip','页2.png']);
 assert.equal((await archive.读取压缩包单张图片(p,pages[0].virtualPath)).toString(),'two');
 assert.equal((await archive.读取压缩包单张图片(p,pages[2].virtualPath)).toString(),'rar inner');
 const parent = await temp(t);
 const outerRar = path.join(parent, 'nested.rar');
 await fs.writeFile(outerRar, rar([{name:'inner.zip',data:inner}]));
 const [first] = await archive.读取压缩包图片列表(outerRar);
 assert.deepEqual(first.archiveChain, ['inner.zip', '页2.png']);
 assert.equal((await archive.读取压缩包单张图片(outerRar,first.virtualPath)).toString(), 'two');
});

test('nested archives reject corrupt containers, unsafe names and excessive depth', async t => {
 const corrupt=await fixture(t,'broken-inner.zip',[{name:'child.zip',data:zip([{name:'1.png'}]),badCrc:true,deflate:true}]);
 await assert.rejects(archive.读取压缩包图片列表(corrupt),hasCode('ARCHIVE_READ_FAILED'));
 const damagedPage=await fixture(t,'broken-page.zip',[{name:'stored.zip',data:zip([{name:'1.png',badCrc:true}])}]);
 const [page]=await archive.读取压缩包图片列表(damagedPage);
 await assert.rejects(archive.读取压缩包单张图片(damagedPage,page.virtualPath),hasCode('ARCHIVE_READ_FAILED'));
 const unsafe=await fixture(t,'unsafe-inner.zip',[{name:'child.zip',data:zip([{name:'../1.png'}])}]);
 await assert.rejects(archive.读取压缩包图片列表(unsafe));
 let nested=zip([{name:'1.png'}]);for(let n=0;n<4;n++)nested=zip([{name:`level-${n}.zip`,data:nested}]);
 const dir=await temp(t),p=path.join(dir,'too-deep.zip');await fs.writeFile(p,nested);
 await assert.rejects(archive.读取压缩包图片列表(p),hasCode('ARCHIVE_LIMIT_EXCEEDED'));
});

test('recursive STORE ZIP/CBZ bypasses only the staging limit, including cold covers', async t => {
 const { nestedArchiveMetrics } = require('../dist-electron/services/nestedArchiveCache');
 const data=Buffer.from('page'), inner=zip([{name:'01.jpg',data}]);
 const file=await fixture(t,'outer.zip',[{name:'book.cbz',data:zip([{name:'ch.zip',data:inner}])}]);
 const before={...nestedArchiveMetrics}, limit=ARCHIVE_LIMITS.nestedBytes;
 assert.equal(limit,512*1024**2);
 // Exercise the actual boundary without reserving half a GiB on non-sparse filesystems.
 ARCHIVE_LIMITS.nestedBytes=inner.length-1;
 try {
   const [cover]=await archive.读取压缩包封面列表(file);
   assert.deepEqual(cover.archiveChain,['book.cbz','ch.zip','01.jpg']);
   assert.deepEqual(await archive.读取压缩包单张图片(file,cover.virtualPath,1024,'background',true),data);
   assert.deepEqual(await archive.读取压缩包图片列表(file),[cover]);
   assert.deepEqual(await archive.读取压缩包单张图片(file,cover.virtualPath),data);
   assert.equal(nestedArchiveMetrics.queued,before.queued);
   assert.equal(nestedArchiveMetrics.extractions,before.extractions);
 } finally { ARCHIVE_LIMITS.nestedBytes=limit; }
});

test('DEFLATE over 512 MiB is rejected before queuing any nested extraction', async t => {
 const { nestedArchiveMetrics } = require('../dist-electron/services/nestedArchiveCache');
 // Keep the declared expansion ratio below the separate bomb guard.
 const data=require('node:crypto').randomBytes(600*1024);
 const file=await fixture(t,'outer.zip',[{name:'big.zip',data,deflate:true,declaredSize:512*1024**2+1}]);
 const before=nestedArchiveMetrics.queued;
 for(const list of [archive.读取压缩包封面列表,archive.读取压缩包图片列表]){
   await assert.rejects(list(file),err=>err.code==='ARCHIVE_LIMIT_EXCEEDED' && /512 MiB/.test(err.message));
 }
 assert.equal(nestedArchiveMetrics.queued,before);
});

test('stored child cannot overlap the parent central directory', async t => {
 const bytes=zip([{name:'ch.zip',data:zip([{name:'01.jpg'}])}]);
 const central=bytes.readUInt32LE(bytes.length-6);
 for (const pos of [18,22,central+20,central+24]) bytes.writeUInt32LE(bytes.readUInt32LE(pos)+1,pos);
 const file=path.join(await temp(t),'overlap.zip');
 await fs.writeFile(file,bytes);
 await assert.rejects(archive.读取压缩包图片列表(file),hasCode('ARCHIVE_READ_FAILED'));
});

test('nested covers open stored ZIP ranges and stage only a deflated child', async t => {
 const { nestedArchiveMetrics } = require('../dist-electron/services/nestedArchiveCache');
 const first=zip([{name:'1.png',data:Buffer.from('first cover')}]);
 const p=await fixture(t,'cover-only.zip',Array.from({length:18},(_,n)=>({name:`${String(n).padStart(3,'0')}.zip`,data:n===0?Buffer.from('broken'):first})));
 const before=nestedArchiveMetrics.extractions;
 const cover=await archive.读取压缩包封面列表(p);
 assert.equal(cover.length,1);assert.deepEqual(cover[0].archiveChain,['001.zip','1.png']);
 assert.equal((await archive.读取压缩包单张图片(p,cover[0].virtualPath,undefined,'background',true)).toString(),'first cover');
 assert.equal(nestedArchiveMetrics.extractions-before,0,'stored containers must not be staged for a cover');
 const packed=await fixture(t,'deflated-inner.zip',[{name:'child.zip',data:first,deflate:true}]);
 const [page]=await archive.读取压缩包图片列表(packed);
 assert.equal((await archive.读取压缩包单张图片(packed,page.virtualPath)).toString(),'first cover');
 assert.equal(nestedArchiveMetrics.extractions-before,1);
});

test('cover order matches the reader across folders and recursively nested archives', async t => {
 const first=Buffer.from('first chapter');
 const middle=zip([{name:'004.png',data:first},{name:'015-cover.png',data:Buffer.from('later page')}]);
 const p=await fixture(t,'chapter-cover.zip',[
   {name:'第2话/cover.png',data:Buffer.from('later folder')},
   {name:'第1.9话.cbz',data:zip([{name:'01.png'}])},
   {name:'第1.2话.cbz',data:zip([{name:'Part 1.zip',data:middle}])},
 ]);
 const [cover]=await archive.读取压缩包封面列表(p);
 assert.deepEqual(cover.archiveChain,['第1.2话.cbz','Part 1.zip','004.png']);
 assert.deepEqual(await archive.读取压缩包单张图片(p,cover.virtualPath,undefined,'background',true),first);
 const [readerFirst]=await archive.读取压缩包图片列表(p);
 assert.equal(cover.virtualPath,readerFirst.virtualPath);

 const flat=await fixture(t,'folder-cover.cbz',[{name:'第2话/cover.png'},{name:'第1.2话/2.png'}]);
 const [folderCover]=await archive.读取压缩包封面列表(flat);
 assert.equal(folderCover.virtualPath,'第1.2话/2.png');
});

test('requested nested staging bypasses queued cover staging and shares an existing extraction', async t => {
 const { withNestedArchive }=require('../dist-electron/services/nestedArchiveCache');
 const parent=await fixture(t,'priority.zip',[{name:'1.png'}]),order=[];
 let release;const gate=new Promise(resolve=>{release=resolve;});
 const stage=(name,priority,hold=false)=>withNestedArchive(parent,{virtualPath:name+'.zip',size:1},async file=>{order.push(name);if(hold)await gate;await fs.writeFile(file,'x');},async()=>name,priority);
 const first=stage('first','background',true);
 while(!order.length)await new Promise(resolve=>setTimeout(resolve,1));
 const second=stage('second','background'),third=stage('third','background'),reader=stage('reader','foreground');
 await new Promise(resolve=>setTimeout(resolve,20));release();
 await Promise.all([first,second,third,reader]);assert.equal(order[0],'first');assert.equal(order[1],'reader');
 let reads=0;
 const entry={virtualPath:'shared.zip',size:1};
 await Promise.all(['background','foreground'].map(priority=>withNestedArchive(parent,entry,async file=>{reads++;await fs.writeFile(file,'y');},async()=>true,priority)));
 assert.equal(reads,1);
});

test('oversized nested archives are rejected before staging and failed writes can be retried', async t => {
 const { withNestedArchive } = require('../dist-electron/services/nestedArchiveCache');
 const parent = await fixture(t,'size.zip',[{name:'1.png'}]);
 const entry = { virtualPath:'inner.zip', size:ARCHIVE_LIMITS.nestedBytes+1 };
 await assert.rejects(withNestedArchive(parent,entry,async()=>assert.fail('Oversized archive reached staging'),async()=>true),hasCode('ARCHIVE_LIMIT_EXCEEDED'));
 entry.size = 2;
 let failedFile;
 await assert.rejects(withNestedArchive(parent,entry,async file=>{
   failedFile=file;
   await fs.writeFile(file,'x');
   throw new Error('Interrupted copy');
 },async()=>true),/Interrupted copy/);
 await assert.rejects(fs.stat(failedFile),hasCode('ENOENT'));
 assert.equal(await withNestedArchive(parent,entry,file=>fs.writeFile(file,'ok'),file=>fs.readFile(file,'utf8')),'ok');
});

test('real RAR4/RAR5 compressed artwork retains entry times and empty RAR5 link fields are regular files', async () => {
  for (const name of ['RAR4.rar','RAR5.cbr']) {
    const file=path.resolve('tests/fixtures/android-archives',name);
    const entries=await archive.读取压缩包图片列表(file);
    assert.equal(entries.length,3);
    assert.deepEqual(entries.map(e=>e.virtualPath.replace(/\\/g,'/')),['漫画/页1.png','漫画/页2.png','漫画/页10.png']);
    assert.ok(entries.every(entry=>Number.isFinite(entry.modifiedAt)&&entry.modifiedAt>0));
    for(const entry of entries){const data=await archive.读取压缩包单张图片(file,entry.virtualPath);assert.equal(data.length,entry.size);assert.equal(data.subarray(1,4).toString(),'PNG');}
  }
});
test('10,000 pages index and last page read; bounded metadata', async t => {
 const start=performance.now();const p=await fixture(t,'many.zip',Array.from({length:10000},(_,i)=>({name:`page-${i}.jpg`})));
 const before=archive.archiveMetrics.zipMetadataBlocks;
 assert.equal((await archive.读取压缩包图片列表(p)).length,10000);
 const metadataBlocks=archive.archiveMetrics.zipMetadataBlocks-before;
 assert.ok(metadataBlocks>0&&metadataBlocks<=10,`10,000 entries required ${metadataBlocks} metadata blocks`);
 assert.equal((await archive.读取压缩包单张图片(p,'page-9999.jpg')).length,13);
 t.diagnostic(JSON.stringify({scenario:'10000-entry ZIP',archiveBytes:(await fs.stat(p)).size,metadataBlocks,durationMs:Math.round(performance.now()-start)}));
});
test('20,001 entries rejected before enumeration', async t => {
 const p=await fixture(t,'overflow.zip',Array.from({length:20001},(_,i)=>({name:`${i}.jpg`})));await assert.rejects(archive.读取压缩包图片列表(p),hasCode('ARCHIVE_LIMIT_EXCEEDED'));
});
test('32 MiB page reads, tighter caller limit rejects without decoding', async t => {
 const data=Buffer.alloc(32*1024*1024,0x61);const p=await fixture(t,'large.cbz',[{name:'large.jpg',data}]);
 assert.equal((await archive.读取压缩包单张图片(p,'large.jpg')).length,data.length);
 await assert.rejects(archive.读取压缩包单张图片(p,'large.jpg',1024),hasCode('ARCHIVE_IMAGE_TOO_LARGE'));
 t.diagnostic(`1 entry; ${data.length} output bytes; ${(await fs.stat(p)).size} archive bytes`);
});
test('reject traversal, absolute, drive, control, duplicate names', async t => {
 for(const name of ['../out.jpg','/out.jpg','C:/out.jpg','safe/../../out.jpg','x\n.jpg']) {
  assert.throws(()=>validateEntryName(name)); const p=await fixture(t,'bad.zip',[{name}]);await assert.rejects(archive.读取压缩包图片列表(p));
 }
 const p=await fixture(t,'duplicate.zip',[{name:'a.jpg'},{name:'a.jpg'}]);await assert.rejects(archive.读取压缩包图片列表(p),hasCode('ARCHIVE_UNSAFE_ENTRY'));
});
test('corrupt ZIP CRC and truncated directories rejected', async t => {
 const p=await fixture(t,'crc.zip',[{name:'a.jpg',badCrc:true}]);await assert.rejects(archive.读取压缩包单张图片(p,'a.jpg'),hasCode('ARCHIVE_READ_FAILED'));
 await fs.writeFile(p,Buffer.from('PK corrupt'));await assert.rejects(archive.读取压缩包图片列表(p),hasCode('ARCHIVE_READ_FAILED'));
});
test('encrypted entry and invalid caller limits rejected', async t => {
 const p=await fixture(t,'encrypted.zip',[{name:'a.jpg',encrypted:true}]);await assert.rejects(archive.读取压缩包图片列表(p),hasCode('ARCHIVE_ENCRYPTED'));
 for(const limit of [NaN,0,-1,Infinity,ARCHIVE_LIMITS.imageBytes+1]) await assert.rejects(archive.读取压缩包单张图片(p,'a.jpg',limit),hasCode('ARCHIVE_LIMIT_EXCEEDED'));
});
test('metadata guard rejects declared bomb sizes, ratios and cumulative totals', () => {
 assert.throws(()=>createEntryGuard()({virtualPath:'huge.jpg',size:2**53}));
 assert.throws(()=>createEntryGuard()({virtualPath:'bomb.jpg',size:32*1024*1024},1));
 const guard=createEntryGuard(10);guard({virtualPath:'a.jpg',size:6});assert.throws(()=>guard({virtualPath:'b.jpg',size:6}));
});
test('7z and CB7 list/read; 1,000 entries, wildcard literal, Unicode', async t => {
 const dir=await temp(t);const input=path.join(dir,'input');await fs.mkdir(input);
 await Promise.all(Array.from({length:1000},(_,i)=>fs.writeFile(path.join(input,`page-${i}.jpg`),`image-${i}`)));
 await fs.writeFile(path.join(input,'封面.jpg'),'unicode');
 const p=path.join(dir,'comic.cb7');await exec(path7za,['a','-t7z',p,'.'],{cwd:input});
 assert.equal((await archive.读取压缩包图片列表(p)).length,1001);
 assert.equal((await archive.读取压缩包单张图片(p,'page-999.jpg')).toString(),'image-999');
 assert.equal((await archive.读取压缩包单张图片(p,'封面.jpg')).toString(),'unicode');
 t.diagnostic(`1001 entries; ${(await fs.stat(p)).size} compressed bytes`);
});
test('7z corrupt, encrypted content and encrypted headers rejected', async t => {
 const dir=await temp(t);const image=path.join(dir,'a.jpg');await fs.writeFile(image,'fixture');
 for(const headers of [false,true]) {const p=path.join(dir,`encrypted-${headers}.7z`);await exec(path7za,['a','-t7z','-psecret',...(headers?['-mhe=on']:[]),p,image]);await assert.rejects(archive.读取压缩包图片列表(p));}
 const p=path.join(dir,'bad.7z');await fs.writeFile(p,'7z damaged');await assert.rejects(archive.读取压缩包图片列表(p),hasCode('ARCHIVE_READ_FAILED'));
});
test('RAR corrupt input safely rejected', async t => {
 const dir=await temp(t);const p=path.join(dir,'bad.rar');await fs.writeFile(p,'Rar! damaged');await assert.rejects(archive.读取压缩包图片列表(p),hasCode('ARCHIVE_READ_FAILED'));

});

function rar(entries) {
 const header=(type,flags,size)=>{const b=Buffer.alloc(size);b[2]=type;b.writeUInt16LE(flags,3);b.writeUInt16LE(size,5);return b;};
 const seal=b=>{b.writeUInt16LE(crc32(b.subarray(2))&0xffff,0);return b;};
 const main=seal(header(0x73,0,13));const blocks=[Buffer.from([0x52,0x61,0x72,0x21,0x1a,0x07,0]),main];
 for(const entry of entries){const name=Buffer.from(entry.name);const data=entry.data||Buffer.from('rar fixture');const h=header(0x74,0x8000|(entry.encrypted?4:0),32+name.length);h.writeUInt32LE(data.length,7);h.writeUInt32LE(data.length,11);h[15]=2;h.writeUInt32LE(entry.badCrc?0:crc32(data),16);h[24]=20;h[25]=0x30;h.writeUInt16LE(name.length,26);h.writeUInt32LE(0x20,28);name.copy(h,32);blocks.push(seal(h),data);}
 blocks.push(seal(header(0x7b,0,7)));return Buffer.concat(blocks);
}
test('RAR/CBR real stored-format fixtures: 1,000 pages and exact bytes', async t=>{
 const dir=await temp(t);const p=path.join(dir,'comic.cbr');await fs.writeFile(p,rar(Array.from({length:1000},(_,i)=>({name:`pages/${i}.jpg`}))));
 assert.equal((await archive.读取压缩包图片列表(p)).length,1000);
 assert.equal((await archive.读取压缩包单张图片(p,'pages/999.jpg')).toString(),'rar fixture');
 t.diagnostic(`1000 RAR entries; ${(await fs.stat(p)).size} compressed bytes`);
});
test('RAR stored large page, corruption, encryption and traversal guards', async t=>{
 const dir=await temp(t);const p=path.join(dir,'page.rar');const data=Buffer.alloc(8*1024*1024,0x61);await fs.writeFile(p,rar([{name:'large.jpg',data}]));
 assert.equal((await archive.读取压缩包单张图片(p,'large.jpg')).length,data.length);
 await assert.rejects(archive.读取压缩包单张图片(p,'large.jpg',1024),hasCode('ARCHIVE_IMAGE_TOO_LARGE'));
 for(const [entry,code] of [[{name:'bad.jpg',badCrc:true},'ARCHIVE_READ_FAILED'],[{name:'encrypted.jpg',encrypted:true},'ARCHIVE_ENCRYPTED'],[{name:'../bad.jpg'},'ARCHIVE_UNSAFE_ENTRY']]){
  const name=path.join(dir,`${code}.rar`);await fs.writeFile(name,rar([entry]));await assert.rejects(archive.读取压缩包单张图片(name,entry.name),hasCode(code));
 }
});

test('7z 32 MiB stored page and high-compression bomb refusal', async t => {
 const dir=await temp(t);const page=path.join(dir,'large.jpg');const data=Buffer.alloc(32*1024*1024,0x61);await fs.writeFile(page,data);
 const normal=path.join(dir,'large.7z');await exec(path7za,['a','-t7z','-mx=0',normal,page]);
 assert.equal((await archive.读取压缩包单张图片(normal,'large.jpg')).length,data.length);
 await assert.rejects(archive.读取压缩包单张图片(normal,'large.jpg',1024),hasCode('ARCHIVE_IMAGE_TOO_LARGE'));
 const bomb=path.join(dir,'ratio.7z');await exec(path7za,['a','-t7z','-mx=1',bomb,page]);await assert.rejects(archive.读取压缩包图片列表(bomb),hasCode('ARCHIVE_LIMIT_EXCEEDED'));
 t.diagnostic(`1 entry; ${data.length} output bytes; stored ${(await fs.stat(normal)).size} bytes; bomb ${(await fs.stat(bomb)).size} bytes rejected`);
});
test('7z literal wildcard selector does not read other pages', async t => {
 const dir=await temp(t),p=path.join(dir,'wild.7z');
 // Stream the literal member name directly into 7z. Windows forbids '*' on disk.
 await fs.writeFile(path.join(dir,'abc.jpg'),'other');
 await exec(path7za,['a','-t7z',p,'abc.jpg'],{cwd:dir});
 const adding=exec(path7za,['a','-t7z',p,'-sia*.jpg'],{cwd:dir});
 adding.child.stdin.end('literal');
 await adding;
 assert.equal((await archive.读取压缩包单张图片(p,'a*.jpg')).toString(),'literal');
});
test('metadata cache invalidates after archive replacement; parallel reads stay correct', async t => {
 const p=await fixture(t,'cache.cbz',[{name:'old.jpg'}]);assert.equal((await archive.读取压缩包图片列表(p))[0].virtualPath,'old.jpg');
 await fs.writeFile(p,zip([{name:'new-long-name.jpg',data:Buffer.from('updated')}]))
 assert.equal((await archive.读取压缩包图片列表(p))[0].virtualPath,'new-long-name.jpg');
 const reads=await Promise.all(Array.from({length:12},()=>archive.读取压缩包单张图片(p,'new-long-name.jpg')));assert.ok(reads.every(data=>data.toString()==='updated'));
});

test('legacy ZIP Windows separators normalize safely', async t => {
 const p=await fixture(t,'windows.cbz',[{name:'chapter\\page.jpg'}]);assert.equal((await archive.读取压缩包图片列表(p))[0].virtualPath,'chapter/page.jpg');assert.equal((await archive.读取压缩包单张图片(p,'chapter/page.jpg')).toString(),'image fixture');
 const unsafe=await fixture(t,'traversal.cbz',[{name:'chapter\\..\\..\\out.jpg'}]);await assert.rejects(archive.读取压缩包图片列表(unsafe));
});

test('ordinary cover does not open nested containers when a direct cover already exists', async t => {
 const p=await fixture(t,'mixed-cover.zip',[{name:'cover.png',data:Buffer.from('direct cover')},{name:'collection.zip',data:Buffer.from('unreadable inner container')}]);
 const covers=await archive.读取压缩包封面列表(p);
 assert.equal(covers.length,1);assert.equal(covers[0].virtualPath,'cover.png');
 assert.equal((await archive.读取压缩包单张图片(p,'cover.png',1024,'background',true)).toString(),'direct cover');
 await assert.rejects(archive.读取压缩包图片列表(p));
});

test('background page counts defer nested decompression until the book is actually opened', async t=>{
 const p=await fixture(t,'count-later.zip',[{name:'inner.zip',data:zip([{name:'1.png'},{name:'2.png'}])}]);
 assert.equal(await archive.读取压缩包快速页数(p),null);
 assert.equal((await archive.读取压缩包图片列表(p)).length,2);
 assert.equal(await archive.读取压缩包快速页数(p),2);
});

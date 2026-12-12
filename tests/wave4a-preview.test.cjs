const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const Module=require('node:module');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {readerBodyWork,setReaderDecoding}=require('../dist-electron/services/foregroundWork');
const disk=require('../dist-electron/services/thumbnailDiskCache');
const {statSignature}=require('../dist-electron/services/storedZipReader');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQ8yoBAAF+AOUqTs0pAAAAAElFTkSuQmCC';

function pool(t, memory=16, failSecond=false) {
  const ipcMain=new EventEmitter(), workers=[], sent=[];
  class Worker extends EventEmitter {
    static getAllWindows(){ return workers; }
    constructor(options){
      super();
      assert.equal(options.show,false);
      assert.equal(options.webPreferences.nodeIntegration,false);
      assert.equal(options.webPreferences.contextIsolation,true);
      workers.push(this);
    }
    closed=false;
    webContents=Object.assign(new EventEmitter(),{
      send:(_,request)=>sent.push({...request,worker:this})
    });
    async loadURL(url) {
      assert.match(decodeURIComponent(url),/default-src 'none'/);
      if(failSecond && workers.indexOf(this)===1)throw Error('secondary boot failed');
    }
    isDestroyed(){return this.closed;}
    destroy(){this.closed=true;this.emit('closed');}
  }
  const original=Module._load;
  const files=['thumbnailDecoder','pagePreviewService'].map(name=>require.resolve('../dist-electron/services/'+name));
  const saved=files.map(file=>require.cache[file]);
  for(const file of files)delete require.cache[file];
  let decoder,service;
  try{
    Module._load=function(id,...args){
      if(id==='electron')return {ipcMain,BrowserWindow:Worker};
      if(id==='node:os')return {...os,totalmem:()=>memory*1024**3};
      return original.call(this,id,...args);
    };
    decoder=require(files[0]); service=require(files[1]);
  }finally{
    Module._load=original;
    files.forEach((file,i)=>{if(saved[i])require.cache[file]=saved[i];else delete require.cache[file];});
  }
  t.after(()=>{setReaderDecoding(false);for(const worker of workers)if(!worker.closed)worker.destroy();});
  const reply=(index,sender=sent[index].worker)=>ipcMain.emit('omi:thumbnail-result',{sender:sender.webContents},
    {id:sent[index].id,width:1,height:1,url:png});
  const preview=(name,signal)=>service.pagePreview(name,name,()=>null,undefined,signal);
  return {workers,sent,decoder,service,preview,reply};
}

test('cold warmup, cover serialization, foreground yield, sender isolation, and two bounded lanes',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {workers,sent,decoder,service,preview,reply}=pool(t);
  decoder.warmThumbnailDecoder();decoder.warmThumbnailDecoder();await tick();
  assert.equal(workers.length,1);
  const covers=['c1','c2'].map(name=>service.nativePageThumbnail(name));
  await tick();assert.equal(sent.length,1);reply(0);await tick();reply(1);await Promise.all(covers);
  assert.equal(workers.length,1);
  const body=Promise.withResolvers();
  const busy=readerBodyWork(()=>body.promise);
  let reads=0;
  const a=service.pagePreview('A','A',()=>({width:1,height:1}),async()=>{reads++;return Buffer.from('a');});
  const b=preview('B'), c=preview('C');
  await tick();assert.equal(reads,0);assert.equal(sent.length,2);
  setReaderDecoding(true);body.resolve();await busy;await tick();
  assert.equal(workers.length,1);assert.equal(sent.length,2);
  setReaderDecoding(false);await tick();
  assert.equal(reads,1);assert.equal(workers.length,2);assert.equal(sent.length,4);
  assert.notEqual(sent[2].worker,sent[3].worker);
  reply(2,sent[3].worker);await tick();assert.equal(sent.length,4);
  reply(2);await tick();assert.equal(sent.length,5);
  reply(3);reply(4);await Promise.all([a,b,c]);
  t.mock.timers.tick(18000);
  assert.deepEqual(workers.map(w=>w.closed),[false,true]);
  t.mock.timers.tick(12000);assert.equal(workers[0].closed,true);
});

test('a second ready page is required and the cancel watchdog retires only its lane at 1000ms',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {workers,sent,service,preview,reply}=pool(t);
  const slow=Promise.withResolvers(), abort=new AbortController();
  const a=preview('a');
  const b=service.pagePreview('b','b',()=>({width:1,height:1}),()=>slow.promise,abort.signal);
  await tick();assert.equal(workers.length,1);assert.equal(sent.length,1);
  slow.resolve(Buffer.from('pixel'));await tick();assert.equal(workers.length,2);
  abort.abort();await assert.rejects(b,{name:'AbortError'});
  t.mock.timers.tick(999);assert.equal(workers[1].closed,false);
  t.mock.timers.tick(1);assert.equal(workers[1].closed,true);
  assert.equal(workers[0].closed,false);
  reply(0);assert.equal((await a).url,png);
});

for(const memory of [8,16])test(memory===8?'8 GiB limits native decode to one renderer':'secondary boot failure retries on lane zero',async t=>{
  const {workers,sent,decoder,preview,reply}=pool(t,memory,true);
  const tasks=[preview('a'),preview('b'),preview('c')];await tick();
  assert.equal(decoder.thumbnailConcurrency(),1);assert.equal(sent.length,1);
  for(let i=0;i<3;i++){assert.equal(sent[i].worker,workers[0]);reply(i);await tick();}
  await Promise.all(tasks);
  assert.equal(workers.length,memory===8?1:2);
});

test('an orphan watchdog retries a newer preview without rereading its archive', async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {sent,service,preview,reply}=pool(t,8);
  const controller=new AbortController();
  const cancelled=preview('old',controller.signal);
  await tick();
  controller.abort();
  await assert.rejects(cancelled,{name:'AbortError'});
  let reads=0;
  const next=service.pagePreview('new','new',()=>({width:1,height:1}),async()=>{reads++;return Buffer.from('image');});
  await tick();
  assert.equal(sent[0].worker,sent[1].worker);
  t.mock.timers.tick(1000);
  await tick();
  assert.notEqual(sent[2].worker,sent[1].worker);
  assert.equal(sent[2].data,sent[1].data);
  reply(2);
  assert.equal((await next).url,png);
  assert.equal(reads,1);
});

test('a crashed secondary renderer hands its current buffer to the primary',async t=>{
  const {workers,sent,decoder,service,preview,reply}=pool(t);
  let reads=0;
  const a=preview('first');
  const b=service.pagePreview('second','second',()=>({width:1,height:1}),async()=>{reads++;return Buffer.from('data');});
  await tick();
  workers[1].webContents.emit('render-process-gone');
  assert.equal(decoder.thumbnailConcurrency(),1);
  reply(0);await tick();
  assert.equal(sent[2].worker,workers[0]);
  assert.equal(sent[2].data,sent[1].data);
  reply(2);await Promise.all([a,b]);
  assert.equal(reads,1);
});

test('the shared loader promotes an in-flight preview and only aborts after both subscribers leave',async t=>{
  const archive=require('../dist-electron/services/archiveService');
  const {prepareDesktopImage,readCachedDesktopArchiveBytes}=require('../dist-electron/services/desktopImageService');
  const file=__filename, stamp=statSignature(await fs.stat(file)), source=Promise.withResolvers(), promoted=Promise.withResolvers();
  const promote=t.mock.method(archive,'promoteArchiveRead',signal=>promoted.resolve(signal));
  const page={innerPath:'1.jpg',load:(signal,priority)=>{
    assert.equal(priority,'background');
    source.resolve(signal);return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
  }};
  const a=new AbortController(), b=new AbortController();
  const preview=readCachedDesktopArchiveBytes(file,'image/jpeg',stamp,page,a.signal);
  const signal=await source.promise;
  const body=prepareDesktopImage(file,'image/jpeg',()=>null,page,b.signal);
  assert.equal(await promoted.promise,signal);assert.equal(promote.mock.callCount(),1);
  a.abort();await assert.rejects(preview,{name:'AbortError'});assert.equal(signal.aborted,false);
  b.abort();await assert.rejects(body,{name:'AbortError'});assert.equal(signal.aborted,true);
});

test('page-preview-v1 survives a new service, keeps PNG dimensions, and misses on file or page changes',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'omi-preview-'));
  disk.configureThumbnailDiskCache(root);
  t.after(async()=>{await disk.clearThumbnailDiskCache();await fs.rm(root,{force:true,recursive:true});});
  const file=path.join(root,'source.zip');
  await fs.writeFile(file,'first source');
  const key=async name=>JSON.stringify([file,statSignature(await fs.stat(file)),name]);
  const first=pool(t),second=pool(t);
  let calls=0;
  for(const p of [first,second])t.mock.method(p.decoder,'decodeThumbnail',async()=>{calls++;return {width:1,height:1,url:png};});
  const a=await key('a.png'), writes=disk.thumbnailDiskMetrics.writes;
  const original=await first.preview(a);
  assert.equal(await first.preview(a),original);
  for(let i=0;i<100&&disk.thumbnailDiskMetrics.writes===writes;i++)await new Promise(r=>setTimeout(r,5));
  const hits=disk.thumbnailDiskMetrics.hits;
  assert.deepEqual(await second.preview(a),original);
  assert.equal(disk.thumbnailDiskMetrics.hits,hits+1);assert.equal(calls,1);
  await second.preview(await key('b.png'));assert.equal(calls,2);
  await fs.writeFile(file,'a different source');
  await second.preview(await key('a.png'));assert.equal(calls,3);
});

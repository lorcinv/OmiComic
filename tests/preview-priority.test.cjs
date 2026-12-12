const{test}=require('node:test'),assert=require('node:assert/strict');
test('visible page previews overtake waiting covers on a single lane',async t=>{
 const decoder=require('../dist-electron/services/thumbnailDecoder'),original=decoder.decodeThumbnail,started=[],finish=new Map();
 t.mock.method(decoder,'thumbnailConcurrency',()=>1);
 decoder.decodeThumbnail=file=>new Promise(resolve=>{started.push(file);finish.set(file,()=>resolve({url:'data:image/png;base64,AA',width:1,height:1}));});
 try{
  const{nativePageThumbnail,pagePreview}=require('../dist-electron/services/pagePreviewService'),tick=()=>new Promise(resolve=>setImmediate(resolve));
  const first=nativePageThumbnail('cover1');await tick();const second=nativePageThumbnail('cover2'),third=nativePageThumbnail('cover3'),preview=pagePreview('visible','page',()=>null);
  assert.deepEqual(started,['cover1']);finish.get('cover1')();await tick();assert.deepEqual(started,['cover1','page']);
  finish.get('page')();await tick();assert.deepEqual(started,['cover1','page','cover2']);finish.get('cover2')();await tick();finish.get('cover3')();await Promise.all([first,second,third,preview]);await tick();
 }finally{decoder.decodeThumbnail=original;}
});

test('preview cancellation removes queued work and keeps a shared read until the last subscriber leaves',async t=>{
 const decoder=require('../dist-electron/services/thumbnailDecoder'), original=decoder.decodeThumbnail;
 const {pagePreview}=require('../dist-electron/services/pagePreviewService');
 const started=[],tick=()=>new Promise(resolve=>setImmediate(resolve));
 let signal;
 t.mock.method(decoder,'thumbnailConcurrency',()=>1);
 decoder.decodeThumbnail=(file,load)=>{started.push(file);return load();};
 const load=s=>new Promise((resolve,reject)=>{signal=s;s.addEventListener('abort',()=>reject(s.reason));});
 try{
  const a=new AbortController(),b=new AbortController(),c=new AbortController();
  const first=pagePreview('shared','first',()=>null,load,a.signal);
  const second=pagePreview('shared','first',()=>null,load,b.signal);
  const queued=pagePreview('queued','other',()=>null,load,c.signal);
  await tick();a.abort();await assert.rejects(first,{name:'AbortError'});
  c.abort();await assert.rejects(queued,{name:'AbortError'});
  assert.equal(signal.aborted,false);b.abort();assert.equal(signal.aborted,true);
  await assert.rejects(second,{name:'AbortError'});
  await tick();assert.deepEqual(started,['first']);
 }finally{decoder.decodeThumbnail=original;}
});

test('cancelled native previews reuse the warm worker unless a cancelled decode hangs', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const Module = require('node:module'), { EventEmitter } = require('node:events');
  const ipcMain = new EventEmitter(), sent = [];
  class Worker extends EventEmitter {
    static getAllWindows() { return []; }
    closed = false;
    webContents = Object.assign(new EventEmitter(), {
      send: (_, {id}) => sent.push({id, worker:this}),
    });
    async loadURL() {}
    isDestroyed() { return this.closed; }
    destroy() { this.closed = true; this.emit('closed'); }
  }
  const file = require.resolve('../dist-electron/services/thumbnailDecoder');
  const original = Module._load, cached = require.cache[file];
  let decodeThumbnail;
  try {
    Module._load = function(id, ...args) {
      return id === 'electron' ? { BrowserWindow:Worker, ipcMain } : original.call(this,id,...args);
    };
    delete require.cache[file];
    decodeThumbnail = require(file).decodeThumbnail;
  } finally {
    Module._load = original;
    require.cache[file] = cached;
  }
  const tick = () => new Promise(resolve=>setImmediate(resolve));
  const reply = ({worker,id},width) => ipcMain.emit('omi:thumbnail-result',
    {sender:worker.webContents},{id,width,height:120,url:'data:image/png;base64,AA'});
  const cancelPreview = async file => {
    const controller = new AbortController();
    const preview = decodeThumbnail(file,undefined,controller.signal);
    await tick();
    controller.abort();
    await assert.rejects(preview,error=>error===controller.signal.reason);
  };

  await cancelPreview('stale');
  const {worker} = sent[0];
  assert.equal(worker.closed,false);
  const fresh = decodeThumbnail('fresh');
  await tick();
  assert.equal(sent[1].worker,worker);
  reply(sent[0],40);
  t.mock.timers.tick(1000);
  assert.equal(worker.closed,false);
  reply(sent[1],80);
  assert.equal((await fresh).width,80);

  await cancelPreview('wedged');
  assert.equal(sent[2].worker,worker);
  t.mock.timers.tick(999);
  assert.equal(worker.closed,false);
  t.mock.timers.tick(1);
  assert.equal(worker.closed,true);

  const recovered = decodeThumbnail('recovered');
  await tick();
  assert.notEqual(sent[3].worker,worker);
  reply(sent[3],100);
  assert.equal((await recovered).width,100);
  t.mock.timers.tick(30000);
  assert.equal(sent[3].worker.closed,true);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const ts = require('typescript');
const Module = require('node:module');
const mainPath = path.join(__dirname, '../electron/main.ts');
const main = fs.readFileSync(mainPath, 'utf8');
const parsed = ts.createSourceFile('main.ts', main, ts.ScriptTarget.Latest, true);
const declaration = parsed.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === '注册安全通道');
const compiled = ts.transpileModule(declaration.getText(parsed) + '\n注册安全通道();', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;

test('reader init IPC serializes just the requested progress and settings',async()=>{
 const handlers=new Map(), data={settings:{readerPageMode:'double'},readingProgress:{book:{currentPageIndex:10},other:{}}};
 Object.defineProperty(data,'library',{enumerable:true,get:()=>assert.fail('unrelated library read')});
 vm.runInNewContext(compiled,{ipcMain:{on:()=>{},handle:(name,handler)=>handlers.set(name,handler)},registerDataBackupIpc:()=>{},Map,读取应用数据:async()=>data});
 const init=handlers.get('数据:获取阅读初始化');
 assert.deepEqual(structuredClone(await init({},'book')),{ok:true,data:{settings:data.settings,progress:data.readingProgress.book}});
 assert.equal((await init({},'missing')).data.progress,null);
 assert.equal((await init({},'__proto__')).data.progress,null);
 assert.equal((await init({},null)).ok,false);
});

test('ready starts one data warmup without delaying the hidden window or duplicating repair writes',async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'omi-warm-'));
 t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const servicePath=require.resolve('../dist-electron/services/appDataService.js');
 const original=Module._load;
 let service;
 try{
  Module._load=function(id,...args){return id==='electron'?{app:{getPath:()=>dir}}:original.call(this,id,...args);};
  delete require.cache[servicePath];service=require(servicePath);
 }finally{Module._load=original;}
 const events=[],read=fsp.readFile,rename=fsp.rename;
 let release;
 const gate=new Promise(resolve=>{release=resolve;});
 t.mock.method(fsp,'readFile',async(...args)=>{events.push('read');await gate;return read(...args);});
 t.mock.method(fsp,'rename',async(...args)=>{events.push('rename');return rename(...args);});
 const ready=main.slice(main.indexOf('app.whenReady().then('),main.indexOf('\n}',main.indexOf('app.whenReady().then('))+2);
 const noop=()=>{};
 const code=ts.transpileModule(ready+');',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const pending=vm.runInNewContext(code,{app:{whenReady:()=>Promise.resolve(),getPath:()=>dir,on:noop},path,process,Menu:{setApplicationMenu:noop,buildFromTemplate:noop},
  configureLibraryCatalog:noop,configureThumbnailDiskCache:noop,registerDesktopImageProtocol:noop,注册安全通道:noop,registerDocumentIpc:noop,查找所属根目录:noop,
  读取应用数据:service.读取应用数据,创建主窗口:()=>events.push('window')});
 await new Promise(resolve=>setImmediate(resolve));
 const order=[...events];
 const simultaneous=[service.读取应用数据(),service.读取应用数据()];
 release();await pending;
 const [a,b]=await Promise.all(simultaneous);
 assert.deepEqual(order,['read','window']);
 assert.equal(a,b);
 assert.deepEqual(events,['read','window','rename']);
});

test('actual progress IPC validator accepts PDF, EPUB and MOBI and rejects unsupported sources', async () => {
 const handlers = new Map(); let saved;
 vm.runInNewContext(compiled, {ipcMain:{on:()=>{},handle:(name,handler)=>handlers.set(name,handler)}, registerDataBackupIpc:()=>{}, Map, 保存阅读进度:async value=>(saved=value),});
 for(const sourceType of ['folder','archive','image','pdf','epub','mobi']) {
  const result=await handlers.get('数据:保存阅读进度')({}, {resourceKey:`${sourceType}:file`,sourcePath:'/file',sourceType,currentPageIndex:120,totalPages:200});
  assert.equal(result.ok,true); assert.equal(saved.currentPageIndex,120); assert.equal(saved.sourceType,sourceType);
 }
 assert.equal((await handlers.get('数据:保存阅读进度')({}, {resourceKey:'x',sourcePath:'/file',sourceType:'unknown'})).ok,false);
 const preservedResult=await handlers.get('数据:保存阅读进度')({}, {resourceKey:'folder:book',sourcePath:'/book',sourceType:'folder',currentPageIndex:12,totalPages:50,preservePageProgress:true});
 assert.equal(preservedResult.ok,true);
 assert.equal(saved.preservePageProgress,true);
});

test('Electron appDataService preservePageProgress preserves x/y progress while refreshing recent history', async t => {
 const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'omi-bookmark-progress-'));
 t.after(() => fsp.rm(dir, { recursive: true, force: true }));
 const source = path.join(__dirname, '../dist-electron/services/appDataService.js');
 function load() {
  const original = Module._load;
  Module._load = function (id, ...args) {
   if (id === 'electron') return { app: { getPath: () => dir } };
   return original.call(this, id, ...args);
  };
  try {
   delete require.cache[require.resolve(source)];
   return require(source);
  } finally {
   Module._load = original;
  }
 }

 let service = load();
 await service.保存阅读进度({
  resourceKey: 'folder:/comics/BookA',
  sourcePath: '/comics/BookA',
  sourceType: 'folder',
  title: 'BookA',
  currentPageIndex: 49,
  currentPageId: 'page-50',
  currentPageName: '050.png',
  totalPages: 100,
  percent: 50,
  completed: false,
  hasStartedReading: true,
  firstReadAt: 1000,
  updatedAt: 1000,
 });
 await service.保存阅读进度({
  resourceKey: 'folder:/comics/BookOther',
  sourcePath: '/comics/BookOther',
  sourceType: 'folder',
  title: 'BookOther',
  currentPageIndex: 3,
  totalPages: 20,
  percent: 20,
  completed: false,
  hasStartedReading: true,
  firstReadAt: 2000,
  updatedAt: 2000,
 });
 await new Promise(resolve => setTimeout(resolve, 10));

 // Case 1: Enter BookA from bookmark without turning page -> preserve page 50 / 50%, bump to front of recentOpened
 const preserved = await service.保存阅读进度({
  resourceKey: 'folder:/comics/BookA',
  sourcePath: '/comics/BookA',
  sourceType: 'folder',
  title: 'BookA',
  currentPageIndex: 11,
  currentPageId: 'page-12',
  currentPageName: '012.png',
  totalPages: 100,
  percent: 12,
  completed: false,
  hasStartedReading: true,
  firstReadAt: 5000,
  updatedAt: 5000,
  preservePageProgress: true,
 });
 assert.equal('preservePageProgress' in preserved, false);
 assert.equal(preserved.currentPageIndex, 49);
 assert.equal(preserved.currentPageId, 'page-50');
 assert.equal(preserved.percent, 50);

 // Case 2: Enter unread BookC from bookmark without turning page -> recentOpened updated, readingProgress stays empty
 await new Promise(resolve => setTimeout(resolve, 10));
 const unread = await service.保存阅读进度({
  resourceKey: 'folder:/comics/BookC',
  sourcePath: '/comics/BookC',
  sourceType: 'folder',
  title: 'BookC',
  currentPageIndex: 24,
  totalPages: 60,
  percent: 42,
  completed: false,
  hasStartedReading: true,
  firstReadAt: 6000,
  updatedAt: 6000,
  preservePageProgress: true,
 });
 assert.equal(unread.currentPageIndex, 0);
 assert.equal(unread.hasStartedReading, false);

 service = load();
 const reloaded = await service.读取应用数据();
 assert.equal(reloaded.readingProgress['folder:/comics/BookA'].currentPageIndex, 49);
 assert.equal('preservePageProgress' in reloaded.readingProgress['folder:/comics/BookA'], false);
 assert.equal(reloaded.readingProgress['folder:/comics/BookC'], undefined);
 assert.equal(reloaded.recentOpened[0].resourceKey, 'folder:/comics/BookC');
 assert.equal(reloaded.recentOpened[1].resourceKey, 'folder:/comics/BookA');
 assert.equal(reloaded.recentOpened[1].currentPageIndex, 49);

 // Case 3: After turning a page (preservePageProgress absent), BookA updates normally
 const turned = await service.保存阅读进度({
  resourceKey: 'folder:/comics/BookA',
  sourcePath: '/comics/BookA',
  sourceType: 'folder',
  title: 'BookA',
  currentPageIndex: 12,
  currentPageId: 'page-13',
  totalPages: 100,
  percent: 13,
  completed: false,
  hasStartedReading: true,
  firstReadAt: 7000,
  updatedAt: 7000,
 });
 assert.equal(turned.currentPageIndex, 12);
 assert.equal((await service.读取应用数据()).readingProgress['folder:/comics/BookA'].currentPageIndex, 12);
});

test('PDF/EPUB/MOBI progress, favorites and tags survive real JSON persistence/reload',async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'omi-persistence-')); t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const source=path.join(__dirname,'../dist-electron/services/appDataService.js');
 function load() {
  const original=Module._load;
  Module._load=function(id,...args){if(id==='electron')return {app:{getPath:()=>dir}}; return original.call(this,id,...args);};
  try{delete require.cache[require.resolve(source)];return require(source);}finally{Module._load=original;}
 }
 let service=load();
 for(const type of ['pdf','epub','mobi']) {
  const resourceKey=`${type}:/comics/test.${type}`;
  const input={resourceKey,sourcePath:`/comics/test.${type}`,sourceType:type,title:'Test',currentPageIndex:120,totalPages:200,percent:60.5,completed:false,hasStartedReading:true,firstReadAt:1000,updatedAt:Date.now()};
  await service.保存阅读进度(input);
  await service.添加收藏(input);
  await service.更新资源整理信息({...input,note:'测试简介',tags:['保留标签']});
 }
 service=load();const data=await service.读取应用数据();
 for(const type of ['pdf','epub','mobi']){
  const key=`${type}:/comics/test.${type}`;
  assert.equal(data.readingProgress[key].currentPageIndex,120);
  assert.equal(data.readingProgress[key].sourceType,type);
  assert.equal(data.recentOpened.some(item=>item.resourceKey===key),true);
  assert.equal(data.favorites.some(item=>item.resourceKey===key&&item.sourceType===type),true);
  assert.deepEqual(data.resourceMeta[key].tags,['保留标签']);
 }
});

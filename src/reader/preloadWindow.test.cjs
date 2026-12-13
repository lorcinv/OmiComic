const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const api = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(require('node:path').join(__dirname,'preloadWindow.ts'),'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:api});
const plan = (...args) => Array.from(api.nativePreloadWindow(...args));
const desktop = (...args) => Array.from(api.desktopPreloadWindow(...args));

test('desktop original-resolution window follows direction and fits decoded-image budget',()=>{
  assert.deepEqual(desktop([10],200,1,6,100,10),[11,9,12,13,14]);
  assert.deepEqual(desktop([10,11],200,-1,6,50,10),[9]);
  assert.deepEqual(desktop([10],200,1,60,10,10),[]);
  assert.deepEqual(desktop([10],200,1,0,100,10),[]);
  assert.equal(desktop([80],500,1,36,1024,10).length,48);
  assert.deepEqual(desktop([0],2,1,60,100,10),[1]);
  assert.equal(desktop([0],224,1,48,4096*1024**2,96*1024**2).length,7);
});
test('preload follows reading direction while keeping a bidirectional cushion', () => {
  assert.deepEqual(plan([10],110,1,2,100,10),[11,9,12,8,13,14]);
  assert.deepEqual(plan([10],110,-1,2,100,10),[9,11,8,12,7,6]);
});

test('desktop reserves adjacent spreads before distant pages without raising the byte cap',()=>{
  assert.deepEqual(desktop([8,9],100,1,4,100,10),[10,11,7,6]);
  assert.deepEqual(desktop([8,9],100,-1,4,100,10),[7,6,10,11]);
  assert.deepEqual(desktop([8],100,1,4,100,10,{next:[9,10],previous:[6,7]}),[9,10,6,7,11]);
  assert.deepEqual(desktop([8,9],100,1,4,50,10),[10]);
  assert.deepEqual(desktop([0,1],3,1,4,100,10,{next:[2],previous:[0,1]}),[2]);
});

test('large desktop spreads retain both adjacent groups within the configured cache',()=>{
  const MiB=1024**2;
  const window=desktop([8,9],49,1,20,1024*MiB,96*MiB,{next:[10,11],previous:[6,7]});
  assert.deepEqual(window,[10,11,6,7]);
  assert.ok((window.length+2)*96*MiB<=1024*MiB*.6);
});
test('memory budget, disabled cache, pairs and book boundaries bound speculative work', () => {
  assert.deepEqual(plan([10],110,1,20,30,10),[11,9]);
  assert.deepEqual(plan([10],110,1,2,10,10),[]);
  assert.deepEqual(plan([10],110,1,0,100,10),[]);
  assert.deepEqual(plan([10],110,1,2,0,10),[]);
  assert.deepEqual(plan([10,11],110,1,2,100,10),[12,9,13,8,14,15]);
  assert.deepEqual(plan([0],3,1,2,100,10),[1,2]);
  assert.deepEqual(plan([109],110,-1,2,100,10),[108,107,106,105]);
});

test('evicts stale pages then the reverse trail before either half of the upcoming spread',()=>{
  const order=(group,dir,keep,items)=>items.sort(api.nativeEvictionOrder(group,dir,new Set(keep)));
  assert.deepEqual(order([2,3],1,[0,1,4,5],[5,4,1,0,6,7]),[7,6,0,1,5,4]);
  assert.deepEqual(order([2,3],-1,[0,1,4,5],[1,0,5,4]),[5,4,0,1]);
  assert.deepEqual(order([4],1,[2,6],[6,2]),[2,6]);
  assert.deepEqual(order([4],-1,[2,6],[2,6]),[6,2]);
});

test('paired preload keeps complete forward spreads when memory allows',()=>{
  const adjacent={next:[4,5],previous:[0,1]};
  assert.deepEqual(plan([2,3],30,1,2,100,5,adjacent),[4,5,0,1,6,7,8,9,10,11]);
  assert.deepEqual(plan([2,3],30,1,2,100,25,adjacent),[4,5]);
  assert.deepEqual(plan([20,21],40,1,2,100,5,{next:[22,23],previous:[18,19]}).slice(0,8),[22,23,18,19,24,25,16,17]);
});

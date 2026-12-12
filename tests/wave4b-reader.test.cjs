const {test}=require('node:test');
const assert=require('node:assert/strict');
const os=require('node:os');
const {prepareDesktopImage}=require('../dist-electron/services/desktopImageService');
const decoder=require('../dist-electron/services/thumbnailDecoder');
const {nativePageThumbnail}=require('../dist-electron/services/pagePreviewService');
const {setReaderDecoding}=require('../dist-electron/services/foregroundWork');

test('only verified JPEG bytes qualify for direct sampling and a rename cannot freeze an animation',async()=>{
  const header=()=>({width:3840,height:5495});
  const page=(innerPath,bytes)=>prepareDesktopImage(__filename,'image/jpeg',header,{innerPath,load:async()=>bytes});
  const jpeg=await page('real.jpg',Buffer.from('ffd8ffe00000000000000000','hex'));
  assert.equal(jpeg.staticJpeg,true);
  assert.equal(jpeg.animated,false);
  assert.equal(jpeg.serialSampling,os.totalmem()<=8*1024**3);
  assert.match(jpeg.url,/^omicomic-image:\/\/page\//);
  const gif=await page('renamed.jpg',Buffer.from('GIF89a123456'));
  assert.equal(gif.staticJpeg,false);
  assert.equal(gif.animated,true);
  await assert.rejects(prepareDesktopImage(__filename,'image/jpeg',header,{
    innerPath:'corrupt.jpg',load:async()=>{throw Error('CRC mismatch');},
  }),/CRC mismatch/);
});

test('a foreground release between cold preview admissions stops the second lane',async t=>{
  t.after(()=>setReaderDecoding(false));
  t.mock.method(decoder,'thumbnailConcurrency',()=>2);
  const started=[];
  t.mock.method(decoder,'decodeThumbnail',async file=>{
    started.push(file);
    if(file==='a')setReaderDecoding(true);
    return {url:'test',width:1,height:1};
  });
  const first=nativePageThumbnail('a',undefined,0);
  const second=nativePageThumbnail('b',undefined,0);
  await first;
  assert.deepEqual(started,['a']);
  setReaderDecoding(false);
  await second;
  assert.deepEqual(started,['a','b']);
});

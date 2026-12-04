import {test,expect,type Page} from '@playwright/test';
import {Resvg} from '@resvg/resvg-js';
import {installMock} from './mock';
import {kf8Fixture,mobiFixture} from './helpers/mobiFixture.cjs';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQ8yoBAAF+AOUqTs0pAAAAAElFTkSuQmCC','base64');
async function openKf8(page:Page, bytes:Buffer, savedChapter?:number) {
  await page.addInitScript(installMock,{count:3});
  await page.goto('/');
  await page.evaluate(({bytes,savedChapter})=>{
    const api=window.omicomic, resourceKey='mobi:/comics/Test.mobi';
    api.getResourcePages=async()=>({ok:true,data:{key:resourceKey,resourceKey,sourcePath:'/comics/Test.mobi',sourceType:'mobi',title:'MOBI test',pages:[],total:0,
      ...(savedChapter === undefined ? {} : {requestedPageId:'epub-chapter:'+savedChapter})}});
    api.openDocument=async()=>({ok:true,data:{size:bytes.length,chapters:[]}});
    api.readDocumentRange=async(_id,begin,end)=>({ok:true,data:new Uint8Array(bytes.slice(begin,end))});
    api.closeDocument=async()=>({ok:true,data:null});
  },{bytes:[...bytes],savedChapter});
  await page.getByRole('button',{name:'继续上次阅读',exact:true}).click();
}
for(const mobile of [false,true])test.describe(mobile?'phone':'desktop',()=>{
if(mobile)test.use({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
test(`isolated ${mobile?'phone':'desktop'} MOBI reader keeps Chinese, images, paging and inert content`,async({page})=>{
  if(mobile)await page.setViewportSize({width:390,height:844});
  const bytes=mobiFixture(['<p>第 1 页</p><img recindex="1" onerror="window.__mobiInjected=true">','<h1>第二章</h1><p>你好，Omi。</p><script>parent.__mobiInjected=true</script><iframe src="https://invalid.example"></iframe>'],[png]);
  await page.addInitScript(installMock,{count:3});
  await page.addInitScript(({bytes})=>{
    const api=window.omicomic;api.getResourcePages=async()=>({ok:true,data:{key:'mobi:/comics/Test.mobi',resourceKey:'mobi:/comics/Test.mobi',sourcePath:'/comics/Test.mobi',sourceType:'mobi',title:'MOBI test',pages:[],total:0}});
    api.openDocument=async()=>({ok:true,data:{size:bytes.length,chapters:[]}});api.readDocumentRange=async(_id,begin,end)=>({ok:true,data:new Uint8Array(bytes.slice(begin,end))});api.closeDocument=async()=>({ok:true,data:null});
  },{bytes:[...bytes]});
  await page.goto('/');
  await page.getByRole('button',{name:'继续上次阅读',exact:true}).click();
  const iframe=page.locator('.reader-page-frame:not([aria-hidden]) iframe');
  const image=page.locator('.reader-page-frame:not([aria-hidden]) img.reader-image');await expect(image).toHaveCount(1,{timeout:20000});expect(await image.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBe(1);
  if(mobile)await page.locator('.reader-stage').tap({position:{x:350,y:300}});else await page.getByRole('button',{name:'下一页',exact:true}).click();
  await expect(iframe.contentFrame().locator('body')).toContainText('你好，Omi。');await expect(iframe.contentFrame().locator('script,iframe')).toHaveCount(0);expect(await page.evaluate(()=>(window as any).__mobiInjected)).toBeUndefined();
});

test('KF8 reads wrapped rasters in declared spine order and keeps existing chapter IDs',async({page})=>{
  const makePng=(color:string)=>new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="6"><rect width="4" height="6" fill="'+color+'"/></svg>').render().asPng();
  const first=makePng('red'), middle=makePng('green'), last=makePng('blue');
  const records=Array.from({length:36},()=>Buffer.from('NULL'));
  records[0]=first;
  records[1]=last;
  records[31]=Buffer.concat([Buffer.from('CRES'),Buffer.alloc(8),middle]);
  records[35]=last; // Base 36 would incorrectly resolve 0010 here.
  const bytes=kf8Fixture([
    '<img src="kindle:embed:0001?mime=image/png"/>',
    '<img src="kindle:flow:0001?mime=image/svg+xml"/>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="kindle:embed:0010?mime=image/png"/></svg>',
  ],[0,2,1],records,
  '<svg xmlns="http://www.w3.org/2000/svg"><image href="kindle:embed:0002?mime=image/png"/></svg>');
  await openKf8(page,bytes);
  const image=page.locator('.reader-page-frame:not([aria-hidden]) img.reader-image');
  const expectImage=async (data:Buffer)=>{
    await expect(image).toHaveAttribute('src','data:image/png;base64,'+data.toString('base64'));
    await expect.poll(()=>image.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBe(4);
  };
  const next=async()=>{
    if(mobile)await page.locator('.reader-stage').tap({position:{x:350,y:300}});
    else await page.getByRole('button',{name:'下一页',exact:true}).click();
  };
  await expectImage(first);
  await next();
  await expectImage(middle);
  await next();
  await expectImage(last);
  await openKf8(page,bytes,2); // Older builds saved this physical skeleton as chapter 2.
  await expectImage(middle);
});
});

test('a 65 MiB MOBI is assembled in its worker through bounded transfers and still opens chapters',async({page})=>{
  await page.goto('/');
  const fixture=[...mobiFixture(['<p>大文件中文正文</p>','<p>第二章</p>'],[Buffer.from('PADDING')])];
  const result=await page.evaluate(async fixture=>{
    const {MobiClient}=await import('/src/reader/mobiClient.ts');
    const size=65*1024*1024,header=new Uint8Array(fixture),controller=new AbortController();
    let largest=0,total=0,openBuffer=false,largestTransfer=0;
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message:any,transfer:any){
      if(message.method==='open')openBuffer='buffer' in message;
      if(message.buffer)largestTransfer=Math.max(largestTransfer,message.buffer.byteLength);
      return post.call(this,message,transfer);
    };
    const client=new MobiClient();
    try{
      const spine=await client.open(size,async(begin:number,end:number)=>{
        largest=Math.max(largest,end-begin);total+=end-begin;
        const part=new Uint8Array(end-begin);if(begin<header.length)part.set(header.subarray(begin,Math.min(end,header.length)));return part;
      },controller.signal);
      return {spine:spine.length,html:await client.chapter(0),largest,total,openBuffer,largestTransfer};
    }finally{client.close();Worker.prototype.postMessage=post;}
  },fixture);
  expect(result.spine).toBe(2);expect(result.html).toContain('大文件中文正文');
  expect(result.total).toBe(65*1024*1024);expect(result.largest).toBeLessThanOrEqual(1024*1024);
  expect(result.largestTransfer).toBeLessThanOrEqual(1024*1024);expect(result.openBuffer).toBe(false);
});

test('MOBI worker reads reject truncated ranges and cancel an outstanding read promptly',async({page})=>{
  await page.goto('/');
  const result=await page.evaluate(async()=>{
    const {MobiClient}=await import('/src/reader/mobiClient.ts');
    const short=new MobiClient();let truncated='';
    try{await short.open(100,async()=>new Uint8Array(0),new AbortController().signal);}catch(e){truncated=(e as Error).message;}finally{short.close();}
    const client=new MobiClient(),abort=new AbortController();let started!:()=>void;
    const reading=new Promise<void>(resolve=>started=resolve);
    const opened=client.open(65*1024*1024,async()=>{started();return new Promise<Uint8Array>(()=>{});},abort.signal).catch((e:Error)=>e.message);
    await reading;abort.abort();const cancelled=await opened;client.close();return {truncated,cancelled};
  });
  expect(result.truncated).toMatch(/读取中断/);expect(result.cancelled).toMatch(/取消/);
});

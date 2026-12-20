const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {JSDOM}=require('jsdom');
const script=readFileSync('public/boot-guard.js','utf8');
function setup(html='<div id="root"></div>') {
  const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://omi.local/index.html'});
  dom.window.eval(script);return dom;
}
test('a module error before React displays actionable recovery without exposing raw errors',()=>{
  const dom=setup();dom.window.dispatchEvent(new dom.window.ErrorEvent('error',{message:'private/path'}));
  assert.match(dom.window.document.querySelector('[role="alert"]').textContent,/WebView/);
  assert.ok(!dom.window.document.body.textContent.includes('private/path'));dom.window.close();
});
test('resource load errors show recovery; later application errors do not overwrite a mounted reader',()=>{
  const dom=setup();const element=dom.window.document.createElement('script');dom.window.document.body.append(element);element.dispatchEvent(new dom.window.Event('error'));
  assert.ok(dom.window.document.querySelector('[role="alert"]'));dom.window.close();
  const loaded=setup('<div id="root"><main>Reader</main></div>');loaded.window.dispatchEvent(new loaded.window.ErrorEvent('error'));
  assert.equal(loaded.window.document.getElementById('root').textContent,'Reader');loaded.window.close();
});
test('benign ResizeObserver noise is ignored and early omi-native MessagePort is buffered',()=>{
  const dom=setup();
  dom.window.dispatchEvent(new dom.window.ErrorEvent('error',{message:'ResizeObserver loop completed with undelivered notifications.'}));
  assert.equal(dom.window.document.querySelector('[role="alert"]'),null);
  const channel=new MessageChannel();
  const event=new dom.window.Event('message');
  event.data='omi-native';
  event.ports=[channel.port2];
  dom.window.dispatchEvent(event);
  assert.equal(dom.window.__omiNativePort,channel.port2);
  channel.port1.close();channel.port2.close();dom.window.close();
});
test('modern Chromium (>= 100) avoids outdated WebView message while preserving WebView diagnostics and hiding raw paths',()=>{
  const dom=setup();
  Object.defineProperty(dom.window.navigator,'userAgent',{configurable:true,value:'Mozilla/5.0 Chrome/158.0.8127.92 Safari/537.36'});
  dom.window.dispatchEvent(new dom.window.ErrorEvent('error',{message:'secret/private/path boom'}));
  const alertText=dom.window.document.querySelector('[role="alert"]').textContent;
  assert.match(alertText,/WebView/);
  assert.match(alertText,/158\.0\.8127\.92/);
  assert.match(alertText,/STAGE=runtime/);
  assert.ok(!alertText.includes('系统网页内核过旧'));
  assert.ok(!alertText.includes('private/path'));
  dom.window.close();
});

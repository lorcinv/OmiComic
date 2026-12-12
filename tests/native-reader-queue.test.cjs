const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
test('Android queue prioritizes the latest page and bounds encoded reads without occupying its foreground lane',async t=>{
  const javaTool=name=>process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',name+(process.platform==='win32'?'.exe':'')):name;
  try{execFileSync(javaTool('javac'),['-version'],{windowsHide:true,stdio:'ignore'});}catch(error){if(error.code!=='ENOENT')throw error;t.skip('Build JDK not installed');return;}
  const target=await fs.mkdtemp(path.join(os.tmpdir(),'omi-reader-queue-'));
  try{
    const sources=['ReaderWorkQueue','ReaderDecodeGate','ReaderCancelledException'].map(name=>path.resolve('android/src/io/github/lorcinv/omicomic/'+name+'.java'));
    execFileSync(javaTool('javac'),['--release','8','-encoding','UTF-8','-d',target,...sources,path.resolve('tests/android/ReaderQueueChecks.java')],{windowsHide:true});
    const result=execFileSync(javaTool('java'),['-cp',target,'io.github.lorcinv.omicomic.ReaderQueueChecks'],{encoding:'utf8',windowsHide:true,timeout:15000});
    assert.match(result,/reserved decode lane passed/);
  }finally{assert.equal(path.dirname(target),path.resolve(os.tmpdir()));assert.ok(path.basename(target).startsWith('omi-reader-queue-'));await fs.rm(target,{recursive:true,force:true});}
});

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')


async function mainInspector() {
  const [target] = await (await fetch('http://127.0.0.1:9322/json/list')).json()
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
  let sequence=0
  async function evaluate(expression) {
    const id=++sequence
    return new Promise((resolve,reject)=>{
      const receive=({data})=>{
        const reply=JSON.parse(data)
        if(reply.id!==id)return
        socket.removeEventListener('message',receive)
        if(reply.error || reply.result.exceptionDetails) {
          reject(new Error(reply.result?.exceptionDetails?.exception?.description || JSON.stringify(reply.error)))
        } else resolve(reply.result.result.value)
      }
      socket.addEventListener('message',receive)
      socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}))
    })
  }
  return {evaluate,socket}
}

module.exports=async function check({root,old,suffix,cache,oldCache,report,save,tick,start,devPage,installedVersion,processIds,sleep,sys,digest}) {
  assert.equal(process.env.GITHUB_ACTIONS,'true')
  const target=process.env.QA_TARGET, n=process.env.QA_FILE || 'Huanshi-'+target+'-'+suffix
  const win=process.platform==='win32',manifest=win?'latest.yml':'latest-mac.yml'
  const expected=[process.env.TARGET_SHA,Number(process.env.PACKAGE_BYTES)]
  const base=process.env.QA_BASE
  const source='https://huanshi.gcnh.cc/desktop-updates/compat/065/'
  const meta=fs.readFileSync(path.join(__dirname,'candidate',manifest),'utf8').replace(/^(  - url: )(Huanshi-[^\r\n]+\.(?:zip|exe))$/gm,(_,prefix,name)=>prefix+source+name)
  const http=require('node:http')
  const server=http.createServer((req,res)=>{if(req.url.split('?')[0]==='/'+manifest)res.end(meta);else res.writeHead(404).end()})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const feed='http://127.0.0.1:'+server.address().port+'/'
  fs.mkdirSync(cache,{recursive:true});if(process.env.QA_COLD==='true') fs.rmSync(oldCache,{force:true});else fs.copyFileSync(old,oldCache)
  report.oldInstalled=installedVersion();assert(report.oldInstalled===base||report.oldInstalled===base+'.0')
  const profile=path.join(win?process.env.APPDATA:path.join(require('node:os').homedir(),'Library','Application Support'),'huanshi')
  fs.mkdirSync(profile,{recursive:true});fs.writeFileSync(path.join(profile,'update-settings.json'),JSON.stringify({channel:'stable',autoCheck:false}))
  try{
    await start();const {ws,call}=await devPage()
    assert.equal((await call('window.huanshiDesktop.updates.get()')).currentVersion,base)
    const {evaluate,socket}=await mainInspector()
    await evaluate("globalThis.u=process.mainModule.require('electron-updater').autoUpdater;globalThis.logs=[];u.logger={info:m=>logs.push(String(m)),warn:m=>logs.push(String(m)),error:m=>logs.push(String(m))};true")
    await evaluate(`globalThis.qaNativeLog=${JSON.stringify(path.join(root,'native-updater-events.jsonl'))};
      for(const event of ['error','update-downloaded','update-available','update-not-available'])u.nativeUpdater.on(event,(value)=>{
        const entry={at:new Date().toISOString(),event,message:value?.message||String(value||''),stack:value?.stack};
        process.mainModule.require('node:fs').appendFileSync(qaNativeLog,JSON.stringify(entry)+'\\n');
      });true`)
    report.originalMultipleRanges=await evaluate('(async()=> (await u.clientPromise).isUseMultipleRangeRequest)()')
    assert.equal(typeof report.originalMultipleRanges,'boolean')
    await evaluate('u.setFeedURL('+JSON.stringify({provider:'generic',url:feed,useMultipleRangeRequest:report.originalMultipleRanges})+');true')
    assert.equal(await evaluate('(async()=> (await u.checkForUpdates()).updateInfo.version)()'),target)
    await evaluate(`globalThis.qaTransfer={bodyBytes:0,responses:0,progress:null};
      const originalRequest=u.httpExecutor.createRequest.bind(u.httpExecutor);
      u.httpExecutor.createRequest=(options,callback)=>originalRequest(options,response=>{
        if(String(options.path||options.url||'').split('?')[0].endsWith(${JSON.stringify(n)}) && [200,206].includes(response.statusCode)) {
          qaTransfer.responses++;response.on('data',chunk=>{qaTransfer.bodyBytes+=chunk.length});
        }
        callback(response);
      });u.on('download-progress',p=>{qaTransfer.progress=p});true`)
    tick('download');let files
    try {files=await evaluate('u.downloadUpdate()')} finally {report.logs=await evaluate("logs.filter(x=>/differential|Full:|fallback|block map|Response ends|range-request/i.test(x)).slice(-15)");save()}
    const paths=[...(files||[]),path.join(cache,'pending',n),path.join(cache,'update.zip')]
    const rebuilt=paths.find(f=>fs.existsSync(f)&&fs.statSync(f).size===Number(process.env.QA_SIZE))
    assert(rebuilt);report.hash=await digest(rebuilt);assert.equal(report.hash,expected[0])
    report.deltaConfirmed=report.logs.some(m=>m.includes('To download:'))&&!report.logs.some(m=>/fallback to full|falling back to full/i.test(m))
    report.transfer=await evaluate('qaTransfer');assert(report.transfer.bodyBytes>=expected[1],'Missing or incomplete transfer measurement');report.expectedDownloadBytes=expected[1];tick('rebuilt');assert.equal(report.deltaConfirmed,process.env.QA_COLD!=='true',JSON.stringify(report.logs).slice(-1500))
    assert(report.deltaConfirmed&&report.transfer.bodyBytes<Number(process.env.QA_SIZE));report.installEntry='huanshiDesktop.updates.install';
    assert.equal((await call('window.huanshiDesktop.updates.get()')).status,'downloaded');
    await call('setTimeout(()=>window.huanshiDesktop.updates.install().then(({status,code,message})=>console.log("QA_INSTALL_STATE",JSON.stringify({status,code,message}))),250);true');
    ws.close();socket.close()
    for(let i=0;i<Number(process.env.QA_INSTALL_WAIT_SECONDS||480)/2;i++){await sleep(2000);try{if(installedVersion().startsWith(target))break}catch{}}
    report.installed=installedVersion();assert(report.installed.startsWith(target));tick('installed')
    for(let i=0;i<30;i++){try{if(processIds().split(/\s+/).some(x=>x&&x!==String(report.launchPid))){report.relaunched=true;break}}catch{};await sleep(1000)}
    if(!report.relaunched){await start();const page=await devPage();assert.equal((await page.call('window.huanshiDesktop.updates.get()')).currentVersion,target);page.ws.close();report.explicitLaunch=true}
    tick('new-running')
  }finally{server.close()}
}

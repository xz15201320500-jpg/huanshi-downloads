const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict'),http=require('node:http')
module.exports=async function({root,old,cache,oldCache,report,tick,start,devPage,installedVersion,sleep,digest,waitForInstaller}){
 const base=process.env.QA_BASE, target=process.env.QA_TARGET, cold=process.env.QA_COLD==='true'
 assert.equal(process.env.GITHUB_ACTIONS,'true')
 assert(installedVersion().startsWith(base))
 fs.mkdirSync(cache,{recursive:true});if(cold)fs.rmSync(oldCache,{force:true});else fs.copyFileSync(old,oldCache)
 const profile=p.join(process.env.APPDATA,'huanshi');fs.mkdirSync(profile,{recursive:true});fs.writeFileSync(p.join(profile,'update-settings.json'),JSON.stringify({channel:'stable',autoCheck:false}))
 const meta=fs.readFileSync(p.join(__dirname,'candidate','latest.yml'))
 const server=http.createServer((req,res)=>{if(req.url.split('?')[0]==='/latest.yml')res.end(meta);else res.writeHead(404).end()})
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 try{
  tick('old-installed');await start();const {ws,call}=await devPage()
  assert.equal((await call('window.huanshiDesktop.updates.get()')).currentVersion,base)
  const {evaluate,socket}=await require('./inspector.cjs')()
  await evaluate("globalThis.u=process.mainModule.require('electron-updater').autoUpdater;true")
  report.originalMultipleRanges=await evaluate('(async()=> (await u.clientPromise).isUseMultipleRangeRequest)()')
  assert.equal(typeof report.originalMultipleRanges,'boolean')
  await evaluate('u.setFeedURL('+JSON.stringify({provider:'generic',url:'http://127.0.0.1:'+server.address().port+'/',useMultipleRangeRequest:report.originalMultipleRanges})+');true')
  assert.equal(await evaluate('(async()=> (await u.checkForUpdates()).updateInfo.version)()'),target)
  let files=await evaluate('u.downloadUpdate()');report.bridgeSha=await digest(files[0]);assert.equal(report.bridgeSha,process.env.BRIDGE_SHA)
  tick('bridge-downloaded');ws.close();await evaluate('setTimeout(()=>u.quitAndInstall(true,true),250);true');socket.close()
  for(let i=0;i<740;i++){await sleep(2000);try{if(installedVersion().startsWith(target))break}catch{}}
  report.installed=installedVersion();assert(report.installed.startsWith(target));await waitForInstaller()
  const receipt=JSON.parse(fs.readFileSync(p.join(cache,'delta-'+target+'.json'),'utf8'));report.transfer=receipt
  assert.equal(receipt.Hash,process.env.TARGET_SHA)
  assert.equal(receipt.Mode,cold?'full':'delta');assert.equal(receipt.Source,cold?'':base)
  assert.equal(receipt.Bytes,Number(process.env.PACKAGE_BYTES));tick('installed-verified');await start();const page=await devPage();assert.equal((await page.call('window.huanshiDesktop.updates.get()')).currentVersion,target);page.ws.close();tick('new-running')
 }finally{server.close()}
}

const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const win=process.platform==='win32', root=p.join(process.env.RUNNER_TEMP,'hs-upgrade-qa'), cache=p.join(win?process.env.LOCALAPPDATA:p.join(os.homedir(),'Library','Caches'),'huanshi-updater');
assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');assert.equal(process.env.GITHUB_REF,'refs/heads/codex/qa-065');fs.mkdirSync(root,{recursive:true});
const db=p.join(root,'evidence.json'), report={platform:process.platform,arch:process.arch,scenario:process.env.QA_CACHE,stages:{}};
const save=()=>fs.writeFileSync(db,JSON.stringify(report,null,2));
const tick=(s)=>{report.stages[s]=Date.now();save();console.log(s,new Date().toISOString())};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sys=(f,args,opts={})=>cp.execFileSync(f,args,{encoding:'utf8',timeout:360000,stdio:['ignore','pipe','pipe'],...opts}).trim();
const ps=(s)=>sys('powershell',['-NoProfile','-Command','[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);'+s]);
async function digest(f){const h=crypto.createHash('sha256');for await(const buf of fs.createReadStream(f))h.update(buf);return h.digest('hex')}
const suffix=win?'win-x64.exe':'mac-'+process.arch+'.zip',name=process.env.QA_BASE_FILE||'Huanshi-'+(process.env.QA_BASE||'0.5.41')+'-'+suffix;
const old=p.join(root,name),oldCache=p.join(cache,win?'installer.exe':'update.zip');
let dir=win?p.join(process.env.LOCALAPPDATA,'Programs','HuanshiQa'):p.join(os.homedir(),'Applications');
const bundle=p.join(dir,'幻视.app');let exe=win?p.join(dir,'幻视.exe'):p.join(bundle,'Contents','MacOS','幻视');
async function waitForInstaller(){
 assert(win && process.env.GITHUB_ACTIONS==='true');
 const names=['Huanshi-DeltaSetup-'+process.env.QA_TARGET+'-win-x64.exe','Huanshi-'+process.env.QA_TARGET+'-win-x64.exe'];
 for(let i=0;i<180;i++){
  const count=Number(ps("@(Get-CimInstance Win32_Process | Where-Object { $_.Name -in @("+names.map(x=>"'"+x+"'").join(',')+") }).Count"));
  if(!count){tick('installer-exited');return}
  await sleep(2000);
 }
 throw Error('Installer did not exit after reporting the target version');
}
async function start(){
 if(win){
  // The real installer may auto-launch without inspector flags. Restart only this
  // disposable runner's exact installed executable after the installer has exited.
  const existing=processIds();report.inspectionRestarts||=[];
  if(existing){report.inspectionRestarts.push({pids:existing,version:installedVersion()});save();
   ps("Get-Process -Name '幻视' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '"+exe.replaceAll("'","''")+"' } | Stop-Process -Force");await sleep(1000);
  }
 }
 const args=['--inspect=127.0.0.1:9322','--remote-debugging-port=9321','--remote-debugging-address=127.0.0.1','--enable-logging=stderr','--log-net-log='+p.join(root,'netlog.json')];
 const log=fs.openSync(p.join(root,'app.log'),'a');const child=cp.spawn(exe,args,{stdio:['ignore',log,log],detached:true});child.unref();fs.closeSync(log);report.launchPid=child.pid;save();
}
async function devPage(){
 for(let i=0;i<150;i++){
  try{const list=await (await fetch('http://127.0.0.1:9321/json/list',{signal:AbortSignal.timeout(2000)})).json();
   for(const t of list.filter(x=>x.type==='page'&&x.webSocketDebuggerUrl)){
    const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});let sequence=0;
    const call=expression=>new Promise((r,j)=>{const id=++sequence; const on=({data})=>{const m=JSON.parse(data);if(m.id===id){ws.removeEventListener('message',on);m.error||m.result?.exceptionDetails?j(Error(JSON.stringify(m.error||m.result.exceptionDetails).slice(0,400))):r(m.result.result.value)}};ws.addEventListener('message',on);ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}))});
    if(await call('Boolean(window.huanshiDesktop?.updates)'))return {ws,call};ws.close();
   }
  } catch {} await sleep(1000);
 }throw Error('Old app update window was unavailable');
}
function processIds(){
 if(win)return ps("$x=Get-Process -Name '幻视' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '"+exe.replaceAll("'","''")+"' }; @($x | ForEach-Object {$_.Id}) -join ' '").trim();
 try{return sys('pgrep',['-fx',exe]).trim()}catch{return ''}
}
function installedVersion(){
 if(win)return ps("(Get-Item -LiteralPath '"+exe.replaceAll("'","''")+"').VersionInfo.ProductVersion");
 return sys('/usr/libexec/PlistBuddy',['-c','Print CFBundleShortVersionString',p.join(bundle,'Contents','Info.plist')]);
}
async function checkInstalled(){
 const r=win?p.join(p.dirname(exe),'resources'):p.join(bundle,'Contents','Resources')
 const tool=p.join(r,'app.asar.unpacked','node_modules','@anthropic-ai','claude-agent-sdk-'+process.platform+'-'+process.arch,win?'claude.exe':'claude')
 const hash=await digest(p.join(r,'app.asar'))
 assert.equal(hash,process.env.QA_ASAR)
 assert.equal(await digest(tool),process.env.QA_ENGINE)
 assert(!fs.existsSync(p.join(r,'codex')))
 assert.equal((await digest(p.join(r,'dist','index.html'))),process.env.QA_HTML)
 report.installedAsar=hash;report.nativeEngineVerified=true;report.verified=true;tick('target-verified')
}
// Manual 0.6.4 migration on disposable, blank GitHub-hosted machines only.
async function manual065(){
 const prev=process.env.QA_BASE,target=process.env.QA_TARGET,mac=!win,cold=report.cold
 assert.equal(prev,'0.6.4');assert.equal(target,'0.6.5')
 assert(['0.6.4','0.6.4.0'].includes(installedVersion()));tick('baseline-checked')
 const end=win?'win-x64.exe':'mac-'+process.arch+(cold?'.dmg':'.zip')
 const leaf='Huanshi-0.6.5-'+end,expected=Number(process.env.PACKAGE_BYTES)
 // The baseline NSIS installer itself may seed this disposable runner's updater cache.
 report.baselineCacheSeeded=fs.existsSync(oldCache)
 if(report.baselineCacheSeeded){
  assert(fs.lstatSync(oldCache).isFile());assert.equal(await digest(oldCache),process.env.QA_HASH)
  // The installed cache and runner temp can be on different drives.
  const held=p.join(p.dirname(oldCache),'held-for-065-qa-'+process.env.GITHUB_RUN_ID)
  assert(!fs.existsSync(held))
  fs.renameSync(oldCache,held)
  assert.equal(await digest(held),process.env.QA_HASH)
  tick('cache-held-on-same-volume')
 }
 assert(!fs.existsSync(oldCache));report.cacheEmptyBeforeDownload=true
 const startFree=Number(fs.statfsSync(root).bavail)*Number(fs.statfsSync(root).bsize)
 assert(startFree>3.1e9,'insufficient workspace')
 const fetchOne=async(url,to,sha,limit)=>{
  const stat=sys('curl',['--proto','=https','--proto-redir','=https','-fsSL','--max-redirs','2','--connect-timeout','50','--max-time','1900','--max-filesize',String(limit),'-w','%{size_download}','-o',to,url],{timeout:1920000})
  assert.equal(Number(stat),fs.statSync(to).size);assert.equal(await digest(to),sha);return Number(stat)
 }
 const validateMac=x=>sys('codesign',['--verify','--deep','--strict',x],{timeout:360000})
 const verifyWin=x=>{
  // The releasing organization has pinned the certificate, embedded signature and
  // signed content digests. Check the system trust verdict separately on a clean Windows image.
  const rec={stage:(report.windows||=[]).length}
  report.windows.push(rec);save()
  const pin=process.env.QA_WIN_PIN
  const authPins={"Huanshi-0.6.5-win-x64.exe": {"sig": "3707b97466111e12e0449caf0201be18d206439d33ea7433a462fe6e5a4b985d", "start": 177, "end": 1349, "cert": "16d408aa1294e075f83b45bb51cc232c7594001de5a2601295ce9360a25000d2", "image": "0a7adeea260588eefc57c8515723b92a395158dfdaf37cf5d88d547bbbf61289"}, "Huanshi-DeltaSetup-0.6.5-win-x64.exe": {"sig": "aeeb2ed0926f366339438845b1a297c4bed3a9d22cce7273f22d300589652b83", "start": 177, "end": 1349, "cert": "16d408aa1294e075f83b45bb51cc232c7594001de5a2601295ce9360a25000d2", "image": "e644ead65660bc9a091c9c98201c4d8785a6f03650ff41c9277e5787cac2c4dc"}}
  const plan=authPins[p.basename(x)]
  assert(plan&&/^[A-F0-9]{40}$/.test(pin))
  const fd=fs.openSync(x,'r')
  const read=(n,at)=>{const a=Buffer.alloc(n);assert.equal(fs.readSync(fd,a,0,n,at),n);return a}
  const hash=(b,alg='sha256')=>crypto.createHash(alg).update(b).digest('hex')
  try{
   const first=read(4096,0)
   const pe=first.readUInt32LE(60)
   assert.equal(first.readUInt32LE(pe),0x4550)
   const start=pe+24
   const dir=start+({267:96,523:112})[first.readUInt16LE(start)]+32
   const pos=first.readUInt32LE(dir),n=first.readUInt32LE(dir+4)
   assert(n>1024&&n<65536&&pos+n===fs.fstatSync(fd).size)
   const sig=read(n,pos)
   const signed=sig.readUInt32LE(0)
   assert.equal(sig.readUInt16LE(4),512)
   assert.equal(sig.readUInt16LE(6),2)
   assert(signed<=n&&signed+7>=n&&hash(sig)===plan.sig)
   rec.signatureMatches=true
   const der=sig.subarray(plan.start,plan.end)
   const cert=new crypto.X509Certificate(der)
   assert(cert.raw.equals(der)&&cert.verify(cert.publicKey))
   rec.derMatches=hash(der,'sha1').toUpperCase()===pin
   rec.sha256Matches=hash(der)===plan.cert
   rec.validAtInspection=Date.parse(cert.validFrom)<=Date.now()&&Date.parse(cert.validTo)>=Date.now()
   save()
   assert(rec.derMatches&&rec.sha256Matches&&rec.validAtInspection,'Signed file certificate or validity mismatch')
  }finally{fs.closeSync(fd)}
  const sdk=p.join(process.env['ProgramFiles(x86)'],'Windows Kits','10','bin')
  const tool=fs.readdirSync(sdk).filter(v=>/^10[.]0[.]\d+[.]\d+$/.test(v)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).reverse().map(v=>p.join(sdk,v,'x64','signtool.exe')).find(t=>fs.existsSync(t))
  const res=cp.spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';try{$a=Get-AuthenticodeSignature -FilePath $env:QA_SIGNED_ITEM;[Console]::WriteLine([string]$a.Status);[Console]::WriteLine([string]$a.SignerCertificate.Thumbprint)}catch{[Console]::WriteLine($_.Exception.GetType().Name);exit 2}"],{env:{...process.env,QA_SIGNED_ITEM:x},encoding:'utf8',timeout:60000})
  const [status='',thumb='']=(res.stdout||'').trim().split(/\r?\n/)
  rec.psExit=res.status
  rec.trust=/^[A-Za-z]{1,60}$/.test(status)?status:'Unavailable'
  rec.osThumbProvided=!!thumb
  rec.osMatches=thumb.toUpperCase()===pin
  rec.hasSDK=!!tool
  if(tool){
   const native=cp.spawnSync(tool,['verify','/pa','/v','/debug',x],{encoding:'utf8',timeout:120000})
   const lines=String(native.stdout||'')+String(native.stderr||'')
   rec.sdkExit=native.status
   rec.sdkCodes=Array.from(new Set(lines.match(/0x[0-9a-f]{8}\b/gi)||[])).slice(0,8)
   rec.sdkUntrusted=/chain terminated in a root certificate which is not trusted|terminated in a root certificate which is not trusted|terminated in an untrusted root|0x800B0109/i.test(lines.replace(/\s+/g,' '))
   rec.sdkSigner=lines.toUpperCase().includes(pin)
   rec.sdkDigest=lines.toLowerCase().includes(plan.image)
   rec.sdkNoSignature=/no signature found|0x800B0100/i.test(lines)
   rec.sdkBadDigest=/0x80096010|did not verify|corrupt|bad digest/i.test(lines)
  }
  save()
  assert(!rec.osThumbProvided||rec.osMatches,'Unexpected OS signer')
  assert(!['HashMismatch','NotSigned','NotSupportedFileFormat','Incompatible'].includes(rec.trust),'OS rejected signed image')
  const trusted=rec.sdkExit===0||(!tool&&rec.trust==='Valid'&&rec.osMatches)
  const localOnly=rec.sdkExit===1&&rec.sdkUntrusted&&(rec.sdkSigner||rec.osMatches)&&rec.sdkDigest
  assert(!rec.sdkNoSignature&&!rec.sdkBadDigest&&(trusted||localOnly),'Authenticode verification failed')
  rec.verdict=trusted?'trusted':'localSignerOnly'
  tick('pinned-signer-'+report.windows.length)
 }

 let rebuilt
 if(cold){
  tick('clean-download')
  rebuilt=p.join(root,leaf)
  const bytes=await fetchOne('https://huanshi.gcnh.cc/releases/stable/'+leaf,rebuilt,process.env.TARGET_SHA,Number(process.env.QA_SIZE))
  assert.equal(bytes,expected);report.transfer={Bytes:bytes,Requests:1,Mode:'full',Source:'',Hash:process.env.TARGET_SHA}
 }else{
  tick('manual-delta')
  const helper=win?'Huanshi-DeltaSetup-0.6.5-win-x64.exe':'Huanshi-Delta-0.6.5-mac-universal.zip'
  let tool=p.join(root,helper)
  report.helperBytes=await fetchOne('https://huanshi-releases-cn-2026.oss-cn-beijing.aliyuncs.com/releases/tools/0.6.5/'+helper,tool,process.env.BRIDGE_SHA,40000000)
  if(win)verifyWin(tool)
  else{
   sys('ditto',['-x','-k',tool,root])
   const app=p.join(root,'幻视增量升级.app')
   validateMac(app);tool=p.join(app,'Contents','MacOS','huanshi-delta')
  }
  const s=sys(tool,[old],{env:{...process.env,HUANSHI_DELTA_VERIFY_ONLY:'1',HUANSHI_DELTA_RETAIN_VERIFIED:'1'},timeout:2220000})
  const lines=s.split(/\r?\n/);report.transfer=JSON.parse(lines.at(-1))
  assert.equal(report.transfer.Mode,'delta');assert.equal(report.transfer.Source,prev)
  assert.equal(report.transfer.Bytes,expected);assert(report.transfer.Requests>0)
  assert.equal(report.transfer.Hash,process.env.TARGET_SHA)
  rebuilt=lines.find(i=>i.startsWith('RESULT=')).slice(7)
 }
 assert.equal(p.basename(rebuilt),leaf)
 assert.equal(fs.statSync(rebuilt).size,Number(process.env.QA_SIZE))
 assert.equal(await digest(rebuilt),process.env.TARGET_SHA)
 assert.equal(await digest(old),process.env.QA_HASH)
 tick('file-verified')
 if(win){
  verifyWin(rebuilt)
  if(processIds())ps("Get-Process -Name '幻视' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '"+exe.replaceAll("'","''")+"' } | Stop-Process -Force")
  sys(rebuilt,['/S'],{timeout:840000})
  await waitForInstaller()
 }else{
  const prevBundle=p.join(root,'base-0.6.4.app')
  fs.renameSync(bundle,prevBundle)
  if(cold){
   const mount=p.join(root,'volume')
   fs.mkdirSync(mount)
   sys('/usr/bin/hdiutil',['attach','-nobrowse','-readonly','-mountpoint',mount,rebuilt])
   try{sys('ditto',[p.join(mount,'幻视.app'),bundle])}
   finally{sys('/usr/bin/hdiutil',['detach',mount])}
  }else sys('ditto',['-x','-k',rebuilt,dir])
  validateMac(bundle)
 }
 report.installed=installedVersion();assert(['0.6.5','0.6.5.0'].includes(report.installed))
 await checkInstalled()
 tick('installed')
 await start();const app=await devPage()
 assert.equal((await app.call('window.huanshiDesktop.updates.get()')).currentVersion,target)
 app.ws.close();tick('new-running')
}

;(async()=>{
 tick('baseline-start');fs.mkdirSync(dir,{recursive:true});
 assert(/^Huanshi-0\.6\.[34]-(win-x64\.exe|mac-(arm64|x64)\.zip)$/.test(name))
 sys('curl',['--proto','=https','--proto-redir','=https','--max-time','1670','--max-filesize',process.env.BASE_SIZE,'-fsSL','-o',old,'https://huanshi-releases-cn-2026.oss-cn-beijing.aliyuncs.com/releases/stable/'+name],{timeout:1700000});
 assert.equal(await digest(old),process.env.QA_HASH)
 report.base=process.env.QA_BASE;report.oldFile=name;report.cold=process.env.QA_COLD==='true';save()
 if(win){sys(old,['/S'],{timeout:720000});exe=ps("$e=Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'Programs') -Recurse -File -Filter '幻视.exe' -ErrorAction SilentlyContinue | Select-Object -First 1; if(!$e){throw 'Installed client not found'}; $e.FullName");dir=p.dirname(exe);report.oldInstalled=installedVersion()}
 else sys('ditto',['-x','-k',old,dir]);
 if(process.env.QA_BASE==='0.6.4')return manual065();
 if(report.scenario==='ali-bridge'){await require('./ali-bridge.cjs')({root,old,cache,oldCache,report,tick,start,devPage,installedVersion,sleep,digest,waitForInstaller});await checkInstalled();return}
 if(report.scenario==='ali-native'){await require('./ali-native.cjs')({root,old,suffix,cache,oldCache,report,save,tick,start,devPage,installedVersion,processIds,sleep,sys,digest});await checkInstalled();return}
 throw Error('Unsupported acceptance scenario');
})().catch(e=>{report.failureLine=(String(e.stack).match(/run[.]cjs:(\d+):/)||[])[1];report.error=String(e.message).split('\n')[0].split(os.homedir()).shift().slice(0,104);save();console.error('Installation check failed at',Object.keys(report.stages).at(-1));process.exitCode=1})

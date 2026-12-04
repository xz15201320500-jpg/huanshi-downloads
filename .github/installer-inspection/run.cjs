const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const win=process.platform==='win32', root=p.join(process.env.RUNNER_TEMP,'hs-upgrade-qa'), cache=p.join(win?process.env.LOCALAPPDATA:p.join(os.homedir(),'Library','Caches'),'huanshi-updater');
assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.platform,'darwin');fs.mkdirSync(root,{recursive:true});
const db=p.join(root,'evidence.json'), report={platform:process.platform,arch:process.arch,scenario:process.env.QA_CACHE,stages:{}};
const save=()=>fs.writeFileSync(db,JSON.stringify(report,null,2));
const tick=(s)=>{report.stages[s]=Date.now();save();console.log(s,new Date().toISOString())};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sys=(f,args,opts={})=>cp.execFileSync(f,args,{encoding:'utf8',timeout:360000,stdio:['ignore','pipe','pipe'],...opts}).trim();
const ps=(s)=>sys('powershell',['-NoProfile','-Command',s]);
async function digest(f){const h=crypto.createHash('sha256');for await(const buf of fs.createReadStream(f))h.update(buf);return h.digest('hex')}
const suffix=win?'win-x64.exe':'mac-'+process.arch+'.zip',name='Huanshi-'+(process.env.QA_BASE||'0.5.41')+'-'+suffix;
const old=p.join(root,name),oldCache=p.join(cache,win?'installer.exe':'update.zip');
let dir=win?p.join(process.env.LOCALAPPDATA,'Programs','HuanshiQa'):p.join(os.homedir(),'Applications');
const bundle=p.join(dir,'幻视.app');let exe=win?p.join(dir,'幻视.exe'):p.join(bundle,'Contents','MacOS','幻视');
async function start(){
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

(async()=>{
 tick('baseline-start');fs.mkdirSync(dir,{recursive:true});
 const expected={'win-x64.exe':'a3617520b307f6e702f0531436265991986b76820190ec884adffbcbecd27631','mac-arm64.zip':'4d847de5346671878ec56061515e5a9c70027c310811eab9b288fc2cd0385a27','mac-x64.zip':'48f3ce01ccb3d2bb1e3d840feafa3da9bb832c5e4fa65dbcaf8cc077e191517e'};
 sys('curl',['-fsSL','--retry','3','-o',old,'https://github.com/xz15201320500-jpg/huanshi-downloads/releases/download/v'+(process.env.QA_BASE||'0.5.41')+'/'+name]);assert.equal(await digest(old),process.env.QA_HASH||expected[suffix]);
 sys('ditto',['-x','-k',old,dir]);
 if(report.scenario==='ali-native'){await require('./ali-native.cjs')({root,old,suffix,cache,oldCache,report,save,tick,start,devPage,installedVersion,processIds,sleep,sys,digest});return}
 throw Error('Unsupported acceptance scenario');
})().catch(e=>{report.error=(e.stack||String(e)).slice(0,3000);save();console.error(report.error);process.exitCode=1}).finally(()=>{if(!win&&report.error){try{require('./mac-install-diagnostics.cjs')({root,bundle,pid:report.launchPid})}catch(e){report.diagnosticsError=String(e)}}save();process.exit(process.exitCode||0)});

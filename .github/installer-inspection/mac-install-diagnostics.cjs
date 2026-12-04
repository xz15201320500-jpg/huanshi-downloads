// Read-only diagnostics on disposable CI runners; never inspect a real user profile.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
module.exports=({root,bundle,pid})=>{
 assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.platform,'darwin');
 const result={logs:{},commands:{}};
 const redact=s=>String(s).replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/g,'$1[redacted]@').slice(-150000);
 const caches=p.join(os.homedir(),'Library','Caches');
 for(const dir of fs.readdirSync(caches).filter(x=>/ShipIt/i.test(x))){
  for(const name of ['ShipIt_stdout.log','ShipIt_stderr.log']){
   const file=p.join(caches,dir,name);if(fs.existsSync(file))result.logs[dir+'/'+name]=redact(fs.readFileSync(file,'utf8'));
  }
 }
 for(const [name,command,args] of [
  ['processes','ps',['-ww','-axo','pid,ppid,etime,comm']],
  ['main-sample','sample',[String(pid),'1','1','-file',p.join(root,'main-sample.txt')]],
  ['signature-without-resources','codesign',['--verify','--ignore-resources','--verbose=2',bundle]],
  ['disk','df',['-h',root]],
  ['installed-signature','codesign',['--verify','--deep','--strict','--verbose=2',bundle]],
  ['shipit-system-log','/usr/bin/log',['show','--last','20m','--style','compact','--predicate','process == "ShipIt"']],
 ]){
  const out=cp.spawnSync(command,args,{encoding:'utf8',timeout:30000,maxBuffer:2*1024*1024});
  let stdout=out.stdout||'';if(name==='processes')stdout=stdout.split('\n').filter(x=>/ShipIt|Squirrel|幻视|\/Applications\//.test(x)).join('\n');
  result.commands[name]={status:out.status,stdout:redact(stdout),stderr:redact(out.stderr||''),error:out.error?.code};
 }
 const sampled=p.join(root,'main-sample.txt');if(fs.existsSync(sampled))result.mainSample=redact(fs.readFileSync(sampled,'utf8'));
 for(const directory of [p.join(os.homedir(),'Library','Logs','DiagnosticReports'),'/Library/Logs/DiagnosticReports']){
  if(!fs.existsSync(directory))continue;
  for(const name of fs.readdirSync(directory).filter(x=>/ShipIt|幻视|Huanshi/i.test(x)).slice(-10)){
   const file=p.join(directory,name);if(fs.statSync(file).isFile())result.logs[file]=redact(fs.readFileSync(file,'utf8'));
  }
 }
 fs.writeFileSync(p.join(root,'install-diagnostics.json'),JSON.stringify(result,null,2));
};

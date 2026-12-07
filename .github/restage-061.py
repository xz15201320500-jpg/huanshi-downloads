"""Update only the owned draft after hashes match; never publish a release."""
import hashlib,json,os,subprocess
from pathlib import Path
root=Path('.github/candidates/0.6.1-r2');work=Path(os.environ['RUNNER_TEMP'])/'restage-061';work.mkdir(exist_ok=True)
repo=os.environ['GITHUB_REPOSITORY'];plan=json.loads((root/'upload-plan.json').read_text());previous=json.loads((root/'previous-assets.json').read_text());expected={a['name']:a for a in json.loads((root/'assets.json').read_text())}
def gh(*args):return subprocess.check_output(['gh',*args])
def draft():
 d=json.loads(gh('release','view','v0.6.1','--repo',repo,'--json','isDraft,body,assets'))
 assert d['isDraft'] and d['body'].strip()==(root/'notes.md').read_text().strip(),'Draft or announcement changed'
 return {a['name']:a for a in d['assets']}
def matches(asset,item):return asset and asset['size']==item['size'] and asset['digest']=='sha256:'+item['sha256']
def digest(file):return hashlib.file_digest(file.open('rb'),'sha256').hexdigest()
def download(name):
 file=work/name
 if not file.exists():gh('release','download','v0.6.1','--repo',repo,'--pattern',name,'--dir',str(work))
 return file
current=draft();target=work/plan['target']
if plan['target'] not in current:
 patch=download(plan['name']);assert patch.stat().st_size==plan['size'] and digest(patch)==plan['sha256']
 old=work/plan['base'];subprocess.run(['curl','-fsSL','--retry','3','--max-time','600','https://huanshi-releases-cn-2026.oss-cn-beijing.aliyuncs.com/releases/stable/'+plan['base'],'-o',str(old)],check=True)
 assert old.stat().st_size==plan['baseSize'] and digest(old)==plan['baseSha256']
 position=0
 with old.open('rb') as base,patch.open('rb') as delta,target.open('wb') as output:
  for copy,start,size in plan['ranges']:
   assert copy in (0,1) and size>0 and start>=0
   if copy:assert start+size<=plan['baseSize'];base.seek(start);stream=base
   else:assert start==position;stream=delta
   remaining=size
   while remaining:
    data=stream.read(min(1024*1024,remaining));assert data;output.write(data);remaining-=len(data)
   position+=size
  assert position==plan['targetSize'] and not delta.read(1)
 assert target.stat().st_size==plan['targetSize'] and digest(target)==plan['targetSha256']
 draft();gh('release','upload','v0.6.1','--repo',repo,str(target))
for name,item in expected.items():
 current=draft();asset=current.get(name)
 if matches(asset,item):continue
 assert name in ['latest.yml','latest-mac.yml','SHA256SUMS.txt'],'Missing or mismatched immutable asset: '+name
 assert matches(asset,previous[name]),'Draft changed concurrently: '+name
 file=root/name;assert file.stat().st_size==item['size'] and digest(file)==item['sha256']
 gh('release','upload','v0.6.1','--repo',repo,'--clobber',str(file))
 assert matches(draft().get(name),item)
current=draft();assert all(matches(current.get(n),a) for n,a in expected.items())
for name in [n for n in previous if n not in expected]+[plan['name']]:
 current=draft();asset=current.get(name)
 if not asset:continue
 item=previous.get(name) or plan;assert matches(asset,item),'Unexpected asset before cleanup: '+name
 gh('release','delete-asset','v0.6.1',name,'--repo',repo,'--yes')
current=draft();assert set(current)==set(expected);assert all(matches(current[n],a) for n,a in expected.items())
receipt={'version':'0.6.1','revision':2,'draft':True,'published':False,'assets':expected}
(work/'receipt.json').write_text(json.dumps(receipt,indent=2));print('Verified all 15 draft assets; release was NOT published.')

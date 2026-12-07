"""Offline draft-update checks. No network, real credentials or release writes."""
import contextlib,hashlib,io,json,os,runpy,shutil,subprocess,tempfile
from pathlib import Path
source=Path(__file__).with_name('restage-061.py').resolve()
for scenario in ['success','published','changed-notes','bad-patch','concurrent-metadata']:
 with tempfile.TemporaryDirectory() as temp:
  root=Path(temp);candidate=root/'.github/candidates/0.6.1-r2';candidate.mkdir(parents=True);runtime=root/'runtime';runtime.mkdir()
  notes='Release fixture\n';(candidate/'notes.md').write_text(notes)
  payloads={'original.zip':b'abcd','patch.bin':b'XY','latest.yml':b'old metadata'}
  def item(name,data):return {'name':name,'size':len(data),'sha256':hashlib.sha256(data).hexdigest()}
  previous={n:item(n,b) for n,b in payloads.items() if n!='patch.bin'}
  plan={'name':'patch.bin','size':2,'sha256':hashlib.sha256(b'XY').hexdigest(),'base':'original.zip','baseSize':4,'baseSha256':hashlib.sha256(b'abcd').hexdigest(),'target':'revised.zip','targetSize':6,'targetSha256':hashlib.sha256(b'abXYcd').hexdigest(),'ranges':[[1,0,2],[0,2,2],[1,2,2]]}
  expected=[item('revised.zip',b'abXYcd'),item('latest.yml',b'new metadata')]
  for n,d in [('previous-assets.json',previous),('upload-plan.json',plan),('assets.json',expected)]: (candidate/n).write_text(json.dumps(d))
  (candidate/'latest.yml').write_bytes(b'new metadata');writes=[]
  if scenario=='bad-patch':payloads['patch.bin']=b'NO'
  if scenario=='concurrent-metadata':payloads['latest.yml']=b'somebody else changed it'
  def fake_gh(args,**kwargs):
   assert args[0]=='gh';a=args[1:]
   if a[:2]==['release','view']:
    return json.dumps({'isDraft':scenario!='published','body':'changed' if scenario=='changed-notes' else notes,'assets':[{'name':n,'size':len(b),'digest':'sha256:'+hashlib.sha256(b).hexdigest()} for n,b in payloads.items()]}).encode()
   if a[:2]==['release','download']:
    name=a[a.index('--pattern')+1];(Path(a[a.index('--dir')+1])/name).write_bytes(payloads[name]);return b''
   if a[:2]==['release','upload']:
    f=Path(a[-1]);payloads[f.name]=f.read_bytes();writes.append(f.name);return b''
   if a[:2]==['release','delete-asset']:del payloads[a[3]];writes.append('delete '+a[3]);return b''
   raise AssertionError(a)
  def fake_run(args,**kwargs):
   assert args[0]=='curl';Path(args[args.index('-o')+1]).write_bytes(b'abcd')
  old_check,old_run=subprocess.check_output,subprocess.run;old_cwd=Path.cwd();old_env=dict(os.environ);error=None
  subprocess.check_output=fake_gh;subprocess.run=fake_run;os.environ.update(RUNNER_TEMP=str(runtime),GITHUB_REPOSITORY='fixture/repo');os.chdir(root)
  try:
   with contextlib.redirect_stdout(io.StringIO()):
    runpy.run_path(str(source),run_name='__main__')
    if scenario=='success':runpy.run_path(str(source),run_name='__main__')
  except Exception as e:error=e
  finally:subprocess.check_output=old_check;subprocess.run=old_run;os.chdir(old_cwd);os.environ.clear();os.environ.update(old_env)
  if scenario=='success':assert error is None,error;assert payloads=={'revised.zip':b'abXYcd','latest.yml':b'new metadata'}
  else:
   assert error is not None,scenario
   if scenario in ['published','changed-notes','bad-patch']:assert not writes
   if scenario=='concurrent-metadata':assert payloads['latest.yml']==b'somebody else changed it'
  print('PASS',scenario)

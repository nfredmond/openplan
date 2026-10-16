"""Finite derivation behavior mutations, separate from source-guard controls."""
import hashlib,json,os
from pathlib import Path
from check_final_controls import module,auth_checks
ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-auth-pop-runner-closure-20261016')
SOURCE=Path(__file__).with_name('derive_auth.py')

def check(m):
 auth_checks(m)
 assert m.installed([],['2','10'])==['10','2'],'version order became numeric'

if __name__=='__main__':
 os.umask(0o077)
 (Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/openplan-auth-pop-source-20261016')/'cgroup.procs').write_text(str(os.getpid()))
 root=ROOT/'behavior-controls';root.mkdir(mode=0o700);original=SOURCE.read_text();results=[]
 variants=[('harmless-comment',original+'\n# Harmless derivation comment.\n','SURVIVED'),('wrong-namespace',original.replace("ACTION.sub('auth',text)","ACTION.sub('public',text)"),'KILLED'),('normalize-zero',original.replace("{'version':version,","{'version':str(int(version)),"),'KILLED'),('numeric-order',original.replace('sorted(set(initial)|set(versions))','sorted(set(initial)|set(versions),key=int)'),'KILLED'),('drop-legacy',original.replace('sorted(set(initial)|set(versions))','sorted(set(versions))'),'KILLED')]
 for name,text,expected in variants:
  d=root/name;d.mkdir(mode=0o700);(d/'derive_auth.py').write_text(text)
  try:check(module(text,name,SOURCE));actual='SURVIVED';reason=None
  except AssertionError as e:actual='KILLED';reason=str(e) or {'wrong-namespace':'Namespace output differs from auth','normalize-zero':'00 is not preserved','drop-legacy':'expected initial version lost'}.get(name,'derivation differs')
  assert actual==expected,(name,actual)
  (d/'restored.py').write_text(original);check(module(original,'restored',SOURCE))
  results.append({'mutation':name,'result':actual,'namedFailure':reason,'restoration':'finite derivation checks pass','restoredSha256':hashlib.sha256(original.encode()).hexdigest()})
 (ROOT/'behavior-controls.json').write_text(json.dumps({'results':results,'blindCategory':'Finite Python derivation controls do not execute Go template/index semantics or database history.'},indent=2)+'\n')
 print(json.dumps(results))

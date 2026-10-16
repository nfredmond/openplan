"""Hash/mode custody only; retain no preceding source bodies in the new packet."""
import hashlib,json,os,stat
from pathlib import Path
ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-auth-pop-runner-closure-20261016')

def entry(path):
 s=path.lstat();e={'path':str(path.absolute()),'mode':stat.S_IMODE(s.st_mode),'kind':'file' if path.is_file() else 'dir' if path.is_dir() else 'other'}
 if path.is_symlink():e.update(kind='symlink',target=os.readlink(path))
 elif path.is_file():e.update(bytes=s.st_size,sha256=hashlib.sha256(path.read_bytes()).hexdigest())
 return e

def compare(before,after):
 if before!=after:raise ValueError('preceding custody guard')

def snapshot():
 base=Path('/home/nathaniel/.local/state/openplan')
 roots=[base/x for x in ['pr330-418-bootstrap-static-inputs-20261016','pr330-pending-schema-preparation-20261016','pr330-418-official-static-source-completion-20261016','pr330-official-runner-source-closure-20261016']]+[Path('docs/reviews')/x for x in ['2026-10-16-pr330-418-official-static-source-completion','2026-10-16-pr330-official-runner-source-closure']]
 return [entry(p) for root in roots for p in [root,*sorted(root.rglob('*'))]]

def main():
 os.umask(0o077)
 (Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/openplan-auth-pop-source-20261016')/'cgroup.procs').write_text(str(os.getpid()))
 d=ROOT/'custody-controls';d.mkdir(mode=0o700)
 fixture=d/'fixture.txt';fixture.write_text('Static harmless fixture.\n');original=fixture.read_bytes();before=entry(fixture)
 source=Path(__file__).read_text();(d/'harmless.py').write_text(source+'\n# Harmless custody comment.\n')
 compare(before,entry(fixture));results=[{'mutation':'harmless-comment','result':'SURVIVED'}]
 for name in ['changed-bytes','changed-mode']:
  if name=='changed-bytes':fixture.write_text('Changed fixture.\n')
  else:fixture.chmod(0o640)
  try:compare(before,entry(fixture))
  except ValueError as e:results.append({'mutation':name,'result':'KILLED','namedFailure':str(e)})
  else:raise AssertionError('custody probe did not fail')
  fixture.write_bytes(original);fixture.chmod(before['mode']);compare(before,entry(fixture))
 # Removing the comparison guard must expose the changed fixture to the control.
 broken=source.replace("raise ValueError('preceding custody guard')",'pass');(d/'removed-guard.py').write_text(broken)
 m=type(os)('broken');m.__file__=__file__;exec(compile(broken,__file__,'exec'),m.__dict__)
 fixture.write_text('Changed fixture.\n')
 rejected=False
 try:m.compare(before,entry(fixture))
 except ValueError:rejected=True
 assert not rejected,'guard-removal control did not expose the fault'
 fixture.write_bytes(original);fixture.chmod(before['mode']);compare(before,entry(fixture));(d/'restored.py').write_text(source)
 before_all=json.loads((ROOT/'preservation-before.json').read_text());after=snapshot();compare(before_all,after)
 result={'entriesCompared':len(after),'filesCompared':sum(e['kind']=='file' for e in after),'allPrecedingHashesModesUnchanged':True,'controls':results,'removedGuardExposesChangedFixture':True,'restoration':'original fixture bytes/mode and checker restored','blindCategory':'Custody hashes/modes do not establish semantic source completeness, database state, or runtime acceptance.'}
 (ROOT/'preservation-final.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))

if __name__=='__main__':main()

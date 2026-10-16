"""Exercise actual collector alarm wiring against a fake blocking response, no network."""
import contextlib,io,json,os,time
from pathlib import Path
from check_controls import load
ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-auth-pop-runner-closure-20261016')
SOURCE=Path(__file__).with_name('collect.py')

class Response:
 headers={};url='https://proxy.golang.org/github.com/gobuffalo/pop/v6/@v/v6.1.1.mod';status=200
 def __enter__(self):return self
 def __exit__(self,*args):pass
 def read(self,n):time.sleep(0.06);return b''

class Opener:
 def open(self,*args,**kwargs):return Response()

def check(text,d):
 m=load(text,'deadline');m.ROOT=d;(d/'public').mkdir(mode=0o700)
 timer=m.signal.setitimer;opener=m.urllib.request.build_opener
 m.signal.setitimer=lambda kind,seconds:timer(kind,0.02 if seconds else 0)
 m.urllib.request.build_opener=lambda *args:Opener()
 try:
  with contextlib.redirect_stdout(io.StringIO()):r=m.get('fake',Response.url)
 finally:m.signal.setitimer=timer;m.urllib.request.build_opener=opener
 assert r.get('error','').startswith('TimeoutError: source wall deadline guard'),'collector did not interrupt fake blocked read'
 assert not (d/'public/fake/body').exists(),'deadline body retained'

if __name__=='__main__':
 os.umask(0o077)
 (Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/openplan-auth-pop-source-20261016')/'cgroup.procs').write_text(str(os.getpid()))
 root=ROOT/'deadline-controls';root.mkdir(mode=0o700);original=SOURCE.read_text();results=[]
 for name,text,expected in [('harmless-comment',original+'\n# Harmless timer comment.\n','SURVIVED'),('alarm-not-armed',original.replace('signal.setitimer(signal.ITIMER_REAL,20)','pass'),'KILLED')]:
  d=root/name;d.mkdir(mode=0o700);(d/'collect.py').write_text(text)
  try:check(text,d);actual='SURVIVED';fault=None
  except AssertionError as e:actual='KILLED';fault=str(e)
  assert actual==expected
  restored=d/'restored';restored.mkdir(mode=0o700);(restored/'collect.py').write_text(original);check(original,restored)
  results.append({'mutation':name,'result':actual,'namedFailure':fault,'restoration':'fake blocked read interrupted'})
 (ROOT/'deadline-controls.json').write_text(json.dumps({'results':results,'blindCategory':'Fake response proves the Python alarm is armed; it does not test Internet stalls, DNS/TLS, or platform-native processes.'},indent=2)+'\n')
 print(json.dumps(results))

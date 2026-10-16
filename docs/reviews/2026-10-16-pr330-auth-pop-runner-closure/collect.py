"""Anonymous bounded GETs for the exact Pop v6.1.1 source lane only."""
import hashlib,json,os,re,signal,sys,time,urllib.parse,urllib.request
from pathlib import Path
ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-auth-pop-runner-closure-20261016')
LIMIT=2*1024*1024
TOTAL=20*1024*1024

def allowed(url):
 u=urllib.parse.urlsplit(url)
 if u.scheme!='https' or u.username or u.password or u.port or u.fragment:raise ValueError('HTTPS identity guard')
 if u.hostname=='api.github.com':ok=re.fullmatch(r'/repos/gobuffalo/pop/(git/(ref/tags/v6\.1\.1|tags/[0-9a-f]{40}|trees/[0-9a-f]{40})|commits/[0-9a-f]{40})',u.path) and u.query in ('','recursive=1')
 elif u.hostname=='raw.githubusercontent.com':ok=re.fullmatch(r'/gobuffalo/pop/[0-9a-f]{40}/[a-zA-Z0-9_./-]+',u.path) and not u.query
 elif u.hostname=='github.com':ok=re.fullmatch(r'/gobuffalo/pop/(tree/v6\.1\.1|blob/[0-9a-f]{40}/[a-zA-Z0-9_./-]+)',u.path) and not u.query
 elif u.hostname=='proxy.golang.org':ok=re.fullmatch(r'/github.com/gobuffalo/pop/v6/@v/v6\.1\.1\.(info|mod|zip)',u.path) and not u.query
 else:ok=False
 if not ok or any(p in ('..','.env','.env.local','.env.production','credentials','secrets') for p in u.path.split('/')):raise ValueError('source allowlist guard')
 return url

class Redirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,req,fp,code,msg,headers,newurl):
  allowed(newurl)
  return super().redirect_request(req,fp,code,msg,headers,newurl)

def bounded(read,maximum=LIMIT,deadline=None):
 chunks=[];size=0
 while True:
  if deadline is not None and time.monotonic()>deadline:raise ValueError('source deadline guard')
  chunk=read(min(65536,maximum+1-size))
  if not chunk:break
  size+=len(chunk)
  if size>maximum:raise ValueError('source size guard')
  chunks.append(chunk)
 return b''.join(chunks)

def safe_source(path):
 p=Path(path)
 if p.is_absolute() or '..' in p.parts or not re.fullmatch(r'[a-zA-Z0-9_./-]+',path):raise ValueError('source path guard')
 if any(x.startswith('.') or x in ('credentials','secrets') for x in p.parts):raise ValueError('source path guard')
 if p.suffix not in ('.go','.mod','.sum','.sql','.md') and p.name!='LICENSE':raise ValueError('source extension guard')
 return p

def blob(data,expected):
 actual=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
 if actual!=expected:raise ValueError('Git blob guard')
 return actual

def receipt_name(name):
 if not re.fullmatch(r'[a-zA-Z0-9_.-]+',name):raise ValueError('receipt path guard')
 return name

def check_total(previous,current):
 if previous+current>TOTAL:raise ValueError('source total guard')

def deadline_fault(signum,frame):
 raise TimeoutError("source wall deadline guard")

def get(name,url):
 allowed(url)
 receipt_name(name)
 out=ROOT/'public'/name;out.mkdir(mode=0o700)
 receipt={'url':url,'method':'GET','timeoutSeconds':20,'maxBytes':LIMIT}
 request=urllib.request.Request(url,headers={'User-Agent':'OpenPlan-Pop-source-closure','Accept':'application/vnd.github+json' if 'api.github.com' in url else '*/*'},method='GET')
 start=time.monotonic()
 previous_handler=signal.signal(signal.SIGALRM,deadline_fault)
 signal.setitimer(signal.ITIMER_REAL,20)
 try:
  with urllib.request.build_opener(Redirect()).open(request,timeout=20) as response:
   allowed(response.url)
   if int(response.headers.get('Content-Length','0'))>LIMIT:raise ValueError('source size guard')
   body=bounded(response.read,deadline=start+20)
   previous=sum(json.loads(p.read_text()).get('bytes',0) for p in (ROOT/'public').glob('*/receipt.json'))
   check_total(previous,len(body))
   receipt.update(status=response.status,bytes=len(body),sha256=hashlib.sha256(body).hexdigest(),finalUrl=response.url)
   if url.endswith('.zip'):
    # Module archive stays in memory. The selected verified source is retained separately.
    import closure
    receipt['module']=closure.module_zip(body)
   else:(out/'body').write_bytes(body)
 except Exception as e:receipt['error']=type(e).__name__+': '+str(e)
 finally:
  signal.setitimer(signal.ITIMER_REAL,0)
  signal.signal(signal.SIGALRM,previous_handler)
 receipt['elapsedSeconds']=round(time.monotonic()-start,3)
 (out/'receipt.json').write_text(json.dumps(receipt,indent=2,sort_keys=True)+'\n')
 print(json.dumps(receipt),flush=True)
 return receipt

if __name__=='__main__':
 os.umask(0o077)
 cg=Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/openplan-auth-pop-source-20261016')
 (cg/'cgroup.procs').write_text(str(os.getpid()))
 (ROOT/'public').mkdir(mode=0o700,exist_ok=True)
 get(sys.argv[1],sys.argv[2])

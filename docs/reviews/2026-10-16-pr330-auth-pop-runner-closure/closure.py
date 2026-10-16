"""Verify one pinned module archive in memory; retain hashes and selected source parity."""
import base64,hashlib,io,json,re,stat,zipfile
from pathlib import Path,PurePosixPath
ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-auth-pop-runner-closure-20261016')
PREFIX='github.com/gobuffalo/pop/v6@v6.1.1/'
EXPECTED='h1:eUDBaZcb0gYrmFnKwpuTEUA7t5ZHqNfvS4POqJYXDZY='
MOD_EXPECTED='h1:1n7jAmI1i7fxuXPZjZb0VBPQDbksRtCoFnrDV5IsvaI='
MAX_FILE=2*1024*1024
MAX_TOTAL=20*1024*1024

def h1(items):
 lines=''.join(hashlib.sha256(data).hexdigest()+'  '+name+'\n' for name,data in sorted(items.items()))
 return 'h1:'+base64.b64encode(hashlib.sha256(lines.encode()).digest()).decode()

def checked_entries(body):
 if len(body)>MAX_TOTAL:raise ValueError('archive size guard')
 items={};total=0
 with zipfile.ZipFile(io.BytesIO(body)) as z:
  for f in z.infolist():
   name=f.filename
   if not name.startswith(PREFIX) or '\\' in name or '\n' in name or '\r' in name or '..' in PurePosixPath(name).parts or name.startswith('/') or str(PurePosixPath(name))!=name:raise ValueError('archive path guard')
   if name in items:raise ValueError('archive duplicate guard')
   mode=f.external_attr>>16
   if f.is_dir() or stat.S_ISLNK(mode) or (stat.S_IFMT(mode) not in (0,stat.S_IFREG)):raise ValueError('archive type guard')
   total+=f.file_size
   if f.file_size>MAX_FILE or total>MAX_TOTAL:raise ValueError('archive expansion guard')
   with z.open(f) as s:data=s.read(MAX_FILE+1)
   items[name]=data
 return items

def verify_module(items,expected=EXPECTED,mod_expected=MOD_EXPECTED):
 actual=h1(items)
 if actual!=expected:raise ValueError('module checksum guard')
 mod=h1({'go.mod':items[PREFIX+'go.mod']})
 if mod!=mod_expected:raise ValueError('go.mod checksum guard')
 return actual,mod

def same_bytes(a,b):
 if a!=b:raise ValueError('module Git source parity guard')

def module_zip(body):
 items=checked_entries(body);actual,mod=verify_module(items)
 from collect import blob
 tree=json.loads((ROOT/'public/tree/body').read_text())
 blobs={e['path']:e for e in tree['tree'] if e['type']=='blob'}
 selected=[]
 for d in sorted((ROOT/'public').glob('pop-*')):
  p=d.name[4:];raw=(d/'body').read_bytes();data=items[PREFIX+p]
  same_bytes(data,raw)
  selected.append({'path':p,'gitBlob':blob(data,blobs[p]['sha']),'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()})
 manifest={'archiveSha256':hashlib.sha256(body).hexdigest(),'archiveBytes':len(body),'moduleH1':actual,'goModH1':mod,'fileCount':len(items),'uncompressedBytes':sum(map(len,items.values())),'selectedGitSourceParity':selected,'entries':[{'path':n,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()} for n,b in sorted(items.items())],'archiveRetained':False}
 (ROOT/'module-integrity.json').write_text(json.dumps(manifest,indent=2)+'\n')
 return {k:v for k,v in manifest.items() if k not in ('entries','selectedGitSourceParity')}

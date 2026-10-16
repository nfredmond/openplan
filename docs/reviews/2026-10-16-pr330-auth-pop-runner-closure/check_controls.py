"""Own-path synthetic controls; no network, database, or domain binary execution."""
import hashlib,importlib.util,io,json,os,time
from pathlib import Path
ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-auth-pop-runner-closure-20261016')
SOURCE=Path(__file__).with_name('collect.py')

def load(text,name):
 module=type(os)(name);exec(compile(text,str(SOURCE),'exec'),module.__dict__);return module

def checks(m):
 good='https://raw.githubusercontent.com/gobuffalo/pop/'+'a'*40+'/migrator.go'
 assert m.allowed(good)==good
 for name,url in [('foreign','https://raw.githubusercontent.com/foreign/pop/'+'a'*40+'/x.go'),('userinfo',good.replace('https://','https://token@')),('env',good.rsplit('/',1)[0]+'/.env'),('query',good+'?token=x')]:
  try:m.allowed(url)
  except ValueError:pass
  else:raise AssertionError('allowed '+name)
 assert m.bounded(io.BytesIO(b'abcd').read,4)==b'abcd'
 try:m.bounded(io.BytesIO(b'abcde').read,4)
 except ValueError:pass
 else:raise AssertionError('oversize body accepted')
 try:m.bounded(io.BytesIO(b'x').read,4,time.monotonic()-1)
 except ValueError:pass
 else:raise AssertionError('expired deadline accepted')
 assert str(m.safe_source('internal/foo.go'))=='internal/foo.go'
 for p in ['../out.go','/out.go','internal/.env','internal/key.txt']:
  try:m.safe_source(p)
  except ValueError:pass
  else:raise AssertionError('unsafe path accepted '+p)
 expected=hashlib.sha1(b'blob 1\0x').hexdigest()
 assert m.blob(b'x',expected)==expected
 try:m.blob(b'y',expected)
 except ValueError:pass
 else:raise AssertionError('wrong Git blob accepted')

if __name__=='__main__':
 os.umask(0o077);original=SOURCE.read_text();base=ROOT/'controls';base.mkdir(mode=0o700)
 variants=[('harmless-comment',original+'\n# Harmless collection-lane comment.\n','SURVIVED'),('foreign-repository',original.replace("raise ValueError('source allowlist guard')","pass"),'KILLED'),('url-identity',original.replace("raise ValueError('HTTPS identity guard')","pass"),'KILLED'),('body-bound',original.replace("raise ValueError('source size guard')","pass"),'KILLED'),('deadline',original.replace("raise ValueError('source deadline guard')","pass"),'KILLED'),('path-traversal',original.replace("raise ValueError('source path guard')","pass"),'KILLED'),('extension',original.replace("raise ValueError('source extension guard')","pass"),'KILLED'),('blob-integrity',original.replace("raise ValueError('Git blob guard')","pass"),'KILLED')]
 results=[]
 for name,text,expected in variants:
  d=base/name;d.mkdir(mode=0o700);(d/'collect.py').write_text(text)
  try:checks(load(text,name));actual='SURVIVED';reason=None
  except AssertionError as e:actual='KILLED';reason=str(e)
  assert actual==expected,(name,actual,reason)
  restored=load(original,'restored');checks(restored)
  (d/'restored.py').write_text(original)
  results.append({'name':name,'result':actual,'namedFault':reason,'restoredSha256':hashlib.sha256(original.encode()).hexdigest(),'restoredChecks':'pass'})
 assert SOURCE.read_text()==original
 (ROOT/'controls.json').write_text(json.dumps({'controls':results,'blindCategory':'Pure synthetic parser checks do not establish remote authenticity, network behavior, SQL correctness, transaction behavior, or runtime acceptance.'},indent=2)+'\n')
 print(json.dumps(results))

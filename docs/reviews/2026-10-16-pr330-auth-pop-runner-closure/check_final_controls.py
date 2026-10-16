"""Mutation controls for bounded public inputs and finite source-only derivation."""
import hashlib,io,json,os,stat,sys,zipfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parent))
import collect,closure,derive_auth
from check_controls import checks,load
ROOT=collect.ROOT

def fails(fn,reason):
 try:fn()
 except (ValueError,TimeoutError) as e:
  assert reason in str(e),(reason,str(e));return
 except Exception as e:raise AssertionError('lost named refusal '+reason+'; got '+type(e).__name__)
 raise AssertionError('accepted '+reason)

def extra_collect(m):
 checks(m)
 assert m.receipt_name('source-1.go')=='source-1.go'
 fails(lambda:m.receipt_name('../outside'),'receipt path guard')
 m.check_total(m.TOTAL-1,1)
 fails(lambda:m.check_total(m.TOTAL,1),'source total guard')
 fails(lambda:m.deadline_fault(None,None),'source wall deadline guard')

P=closure.PREFIX

def archive(entries):
 out=io.BytesIO()
 with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED) as z:
  for name,body,mode in entries:
   f=zipfile.ZipInfo(name);f.external_attr=mode<<16;f.compress_type=zipfile.ZIP_DEFLATED;z.writestr(f,body)
 return out.getvalue()

def closure_checks(m):
 good=archive([(P+'go.mod',b'module test\n',stat.S_IFREG|0o644)])
 items=m.checked_entries(good)
 assert items[P+'go.mod']==b'module test\n'
 for name,entries,reason in [('traversal',[(P+'../x.go',b'x',stat.S_IFREG)],'archive path guard'),('duplicate',[(P+'go.mod',b'x',stat.S_IFREG),(P+'go.mod',b'y',stat.S_IFREG)],'archive duplicate guard'),('symlink',[(P+'x.go',b'../x',stat.S_IFLNK)],'archive type guard'),('expansion',[(P+'x.go',b'x'*(m.MAX_FILE+1),stat.S_IFREG)],'archive expansion guard')]:
  fails(lambda entries=entries:m.checked_entries(archive(entries)),reason)
 fails(lambda:m.checked_entries(b'x'*(m.MAX_TOTAL+1)+good),'archive size guard')
 expected=m.h1(items);mod=m.h1({'go.mod':b'module test\n'})
 assert m.verify_module(items,expected,mod)==(expected,mod)
 fails(lambda:m.verify_module(items,'h1:wrong',mod),'module checksum guard')
 fails(lambda:m.verify_module(items,expected,'h1:wrong'),'go.mod checksum guard')
 m.same_bytes(b'x',b'x')
 fails(lambda:m.same_bytes(b'x',b'y'),'module Git source parity guard')

def auth_checks(m):
 assert m.render(b'{{ index .Options "Namespace" }}.x')==b'auth.x'
 fails(lambda:m.render(b'{{ other }}'),'unsupported template action guard')
 assert m.migration('00_init.up.sql')['version']=='00'
 assert m.migration('01_test.postgres.up.sql')['dialect']=='postgres'
 fails(lambda:m.migration('invalid.sql'),'migration filename guard')
 fails(lambda:m.migration('01_test.mysql.up.sql'),'finite Auth dialect guard')
 block='INSERT INTO auth.schema_migrations (version) VALUES '+','.join("('%s')"%v for v in ['1','2','3','4','5','6','7'])+';'
 assert m.seeds(block)==['1','2','3','4','5','6','7']
 fails(lambda:m.seeds('no seed block'),'PG seed block guard')
 fails(lambda:m.seeds(block.replace("('7')","('6')")),'PG seed set guard')
 assert m.installed(['1'],['00','2'])==['00','1','2']
 fails(lambda:m.installed([],['00','00']),'duplicate migration version guard')
 m.check_hash(b'x',hashlib.sha256(b'x').hexdigest())
 fails(lambda:m.check_hash(b'y',hashlib.sha256(b'x').hexdigest()),'source SHA guard')

def module(text,name,path):
 m=type(os)(name);m.__file__=str(path);exec(compile(text,str(path),'exec'),m.__dict__);return m

def main():
 os.umask(0o077)
 (Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/openplan-auth-pop-source-20261016')/'cgroup.procs').write_text(str(os.getpid()))
 root=ROOT/'controls-final';root.mkdir(mode=0o700)
 results=[]
 suites=[('collect.py',extra_collect,['source allowlist guard','HTTPS identity guard','source size guard','source deadline guard','source path guard','source extension guard','Git blob guard','receipt path guard','source total guard','source wall deadline guard']),('closure.py',closure_checks,['archive size guard','archive path guard','archive duplicate guard','archive type guard','archive expansion guard','module checksum guard','go.mod checksum guard','module Git source parity guard']),('derive_auth.py',auth_checks,['unsupported template action guard','migration filename guard','finite Auth dialect guard','PG seed block guard','PG seed set guard','duplicate migration version guard','source SHA guard'])]
 for filename,test,guards in suites:
  path=Path(__file__).with_name(filename);original=path.read_text();test(module(original,'baseline',path))
  variants=[('harmless-comment',original+'\n# Harmless source-lane comment.\n','SURVIVED')]
  for guard in guards:
   exception='TimeoutError' if guard=='source wall deadline guard' else 'ValueError'
   broken=original.replace('raise '+exception+'('+repr(guard)+')','pass').replace('raise '+exception+'("'+guard+'")','pass')
   assert broken!=original,guard
   variants.append((guard.replace(' ','-').replace('.','_'),broken,'KILLED'))
  for name,text,expected in variants:
   d=root/(filename+'-'+name);d.mkdir(mode=0o700);(d/filename).write_text(text)
   try:test(module(text,name,path));actual='SURVIVED';reason=None
   except AssertionError as e:actual='KILLED';reason=str(e)
   assert actual==expected,(filename,name,actual,reason)
   (d/'restored.py').write_text(original);test(module(original,'restored',path))
   results.append({'subject':filename,'mutation':name,'result':actual,'namedFailure':reason,'restoration':'checks pass','restoredSha256':hashlib.sha256(original.encode()).hexdigest()})
  assert path.read_text()==original
 (ROOT/'controls-final.json').write_text(json.dumps({'results':results,'blindCategory':'Synthetic Python controls do not execute Go templates, SQL, database rollback, source binaries, services, network fault injection, or a reproducible binary build.'},indent=2)+'\n')
 print(json.dumps({'controls':len(results),'survived':sum(r['result']=='SURVIVED' for r in results),'killed':sum(r['result']=='KILLED' for r in results)}))

if __name__=='__main__':main()

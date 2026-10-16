"""Derive this finite Auth input set from sealed source. No Go or SQL execution."""
import hashlib,json,os,re
from pathlib import Path
from collect import blob
from closure import PREFIX,same_bytes
ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-auth-pop-runner-closure-20261016')
PREV=Path('/home/nathaniel/.local/state/openplan/pr330-official-runner-source-closure-20261016')
FIRST=Path('/home/nathaniel/.local/state/openplan/pr330-418-official-static-source-completion-20261016')
AUTH='5acfdea63bc033b79cfb0ebb08a1d4696d942aac'
POP='fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d'
PATTERN=re.compile(r'^([0-9]+)_([^.]+)(\.[a-z0-9]+)?\.(up|down)\.(sql|fizz)$')
ACTION=re.compile(r'{{\s*index\s+\.Options\s+"Namespace"\s*}}')

def render(data):
 text=data.decode('utf-8');result=ACTION.sub('auth',text)
 if '{{' in result or '}}' in result:raise ValueError('unsupported template action guard')
 return result.encode()

def migration(name):
 match=PATTERN.fullmatch(name)
 if not match:raise ValueError('migration filename guard')
 version,label,db,direction,kind=match.groups()
 # This finite input set has all/postgres only, with no duplicate-version tie.
 db='all' if db is None else db[1:]
 if db not in ('all','postgres') or direction!='up' or kind!='sql':raise ValueError('finite Auth dialect guard')
 return {'version':version,'name':label,'dialect':db,'file':name}

def seeds(sql):
 block=re.search(r'INSERT INTO auth\.schema_migrations \(version\)\s*VALUES\s*(.*?);',sql,re.S)
 if not block:raise ValueError('PG seed block guard')
 values=re.findall(r"\('([0-9]+)'\)",block.group(1))
 if len(values)!=7 or len(set(values))!=7:raise ValueError('PG seed set guard')
 return values

def installed(initial,versions):
 if len(set(versions))!=len(versions):raise ValueError('duplicate migration version guard')
 return sorted(set(initial)|set(versions))

def check_hash(data,expected):
 if hashlib.sha256(data).hexdigest()!=expected:raise ValueError('source SHA guard')

def main():
 os.umask(0o077)
 (Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/openplan-auth-pop-source-20261016')/'cgroup.procs').write_text(str(os.getpid()))
 at={x['path']:x for x in json.loads((PREV/'public/auth-tree/body').read_text())['tree'] if x['type']=='blob'}
 pt={x['path']:x for x in json.loads((ROOT/'public/tree/body').read_text())['tree'] if x['type']=='blob'}
 module={e['path']:e for e in json.loads((ROOT/'module-integrity.json').read_text())['entries']}
 pop=[]
 for d in sorted((ROOT/'public').glob('pop-*')):
  p=d.name[4:];b=(d/'body').read_bytes();sha=hashlib.sha256(b).hexdigest()
  check_hash(b,module[PREFIX+p]['sha256'])
  pop.append({'path':p,'sha256':sha,'bytes':len(b),'gitBlob':blob(b,pt[p]['sha']),'commit':POP,'url':f'https://raw.githubusercontent.com/gobuffalo/pop/{POP}/{p}'})
 source=FIRST/'auth-03/sources/usr/local/etc/auth/migrations'
 rendered=ROOT/'rendered-auth';rendered.mkdir(mode=0o700)
 rows=[]
 for f in sorted(source.iterdir()):
  b=f.read_bytes();same_bytes(b,(PREV/('public/auth-sql-'+f.name)/'body').read_bytes())
  row=migration(f.name);result=render(b);(rendered/f.name).write_bytes(result)
  row.update(sourceSha256=hashlib.sha256(b).hexdigest(),renderedSha256=hashlib.sha256(result).hexdigest(),gitBlob=blob(b,at['migrations/'+f.name]['sha']),sourceBytes=len(b),renderedBytes=len(result),namespaceActions=len(ACTION.findall(b.decode())),questionMarks=b.count(b'?'))
  rows.append(row)
 rows.sort(key=lambda r:r['version'])
 pgpath='docker-entrypoint-initdb.d/init-scripts/00000000000001-auth-schema.sql'
 pg=(FIRST/'pg-06/sources'/pgpath).read_bytes()
 pgmeta=json.loads(Path('docs/reviews/2026-10-16-pr330-418-official-static-source-completion/source-manifest.json').read_text())['images']['pg']['files'][pgpath]
 check_hash(pg,pgmeta['sha256'])
 initial=seeds(pg.decode());versions=[r['version'] for r in rows]
 expected=installed(initial,versions)
 ddl=re.search(r'CREATE TABLE auth\.schema_migrations \(.*?\n\);',pg.decode(),re.S).group(0)+'\n'
 (ROOT/'auth-existing-history-ddl.sql').write_text('-- Static PG image source DDL, not Pop fallback DDL or installed state.\n'+ddl)
 result={'authCommit':AUTH,'popCommit':POP,'templateEngine':'Go standard text/template, no custom Funcs registration in selected path','templateInput':'*pop.ConnectionDetails; Options Namespace=auth; migration_table_name=schema_migrations','renderMethod':'Finite exact Namespace action substitution only; no Go or SQL execution','pgSource':{'path':pgpath,'sha256':hashlib.sha256(pg).hexdigest()},'initialStaticPGVersions':initial,'pendingFromStaticPG':[v for v in versions if v not in initial],'expectedInstalledVersionsConditionalOnSuccess':expected,'counts':{'sourceSql':len(rows),'pendingFromStaticPG':sum(v not in initial for v in versions),'staticPGSeeds':len(initial),'expectedInstalled':len(expected)},'migrations':rows,'noRuntimeAcceptance':True}
 (ROOT/'auth-inputs.json').write_text(json.dumps(result,indent=2)+'\n')
 (ROOT/'pop-sources.json').write_text(json.dumps({'commit':POP,'tree':json.loads((ROOT/'public/commit/body').read_text())['commit']['tree']['sha'],'sources':pop},indent=2)+'\n')
 print(json.dumps(result['counts']))

if __name__=='__main__':main()

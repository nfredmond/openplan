"""Own-path synthetic controls. No public GET, image, SQL, or service execution."""
import contextlib
import ast
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import types

HERE=Path(__file__).resolve().parent
ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-official-runner-source-closure-20261016')
OBS=[]


def load(name,text=None):
    p=HERE/(name+'.py');m=types.ModuleType(name);m.__file__=str(p)
    exec(compile(text if text is not None else p.read_text(),str(p),'exec'),m.__dict__)
    return m


def expect(name,fn,reason):
    try:fn()
    except ValueError as e:
        assert reason in str(e),(name,str(e))
        OBS.append({'name':name,'outcome':'named fault','reason':str(e)})
    else:raise AssertionError(name+' did not refuse')


def main():
    os.umask(0o077)
    out=ROOT/('controls-%02d'%(1+len(list(ROOT.glob('controls-*')))))
    out.mkdir(mode=0o700)
    saved={n:(HERE/(n+'.py')).read_bytes() for n in ['public_get','cached_specific','derive']}
    pub=load('public_get');drv=load('cached_specific');der=load('derive')
    url='https://raw.githubusercontent.com/supabase/auth/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/cmd/migrate_cmd.go'
    assert pub.allowed(url)==url
    assert load('public_get',saved['public_get'].decode()+'\n# harmless comment\n').allowed(url)==url
    OBS.append({'name':'harmless collector comment','outcome':'SURVIVED'})
    for name,bad,reason in [('HTTP scheme',url.replace('https:','http:'),'public HTTPS'),
                           ('nonofficial host',url.replace('raw.githubusercontent.com','example.com'),'outside allowlist'),
                           ('nonSupabase repository',url.replace('/supabase/','/other/'),'outside allowlist'),
                           ('environment path',url.rsplit('/',1)[0]+'/.env','outside allowlist'),
                           ('URL userinfo',url.replace('https://','https://user@'),'public HTTPS')]:
        expect(name,lambda bad=bad:pub.allowed(bad),reason)
    pub.ROOT=out; (out/'public').mkdir(mode=0o700);pub.MAX_BYTES=4
    class Response:
        status=200
        headers={}
        def __enter__(self):return self
        def __exit__(self,*a):pass
        def read(self,n):return b'abcde'[:n]
    Response.url=url
    class Opener:
        def open(self,*a,**k):return Response()
    pub.urllib.request.build_opener=lambda *a:Opener()
    bad=pub.get('overbody',url)
    assert bad['error']=='ValueError: source byte bound' and not (out/'public/overbody/body').exists()
    OBS.append({'name':'HTTP byte cap','outcome':'named fault','reason':bad['error']})
    Response.headers={'Content-Length':'5'}
    bad=pub.get('overdeclared',url)
    assert bad['error']=='ValueError: declared source size bound'
    OBS.append({'name':'HTTP declared cap','outcome':'named fault','reason':bad['error']})
    Response.headers={};Response.read=lambda self,n:b'abcd'
    good=pub.get('restored-http',url)
    assert good['sha256']==hashlib.sha256(b'abcd').hexdigest()
    OBS.append({'name':'HTTP fixture restoration','outcome':'pass'})
    expect('output traversal',lambda:pub.get('../outside',url),'receipt name')
    source=saved['public_get'].decode()
    mutant=load('public_get',source.replace("if not ok or any(p in", "if False or any(p in"))
    bad=url.replace('/supabase/','/other/')
    assert mutant.allowed(bad)==bad
    OBS.append({'name':'official repository guard removed','outcome':'KILLED','reason':'outside repository accepted when guard removed'})
    body_mutant=load('public_get',source.replace("if len(body)>MAX_BYTES:", 'if False:'))
    body_mutant.ROOT=out;body_mutant.MAX_BYTES=4
    Response.read=lambda self,n:b'abcde'[:n]
    rec=body_mutant.get('body-cap-mutant',url)
    assert rec.get('bytes')==5 and 'error' not in rec
    OBS.append({'name':'HTTP body guard removed','outcome':'KILLED','reason':'fifth byte retained when cap guard removed'})
    Response.read=lambda self,n:b'abcd'
    # Prior pure archive oracle is read, not edited or invoked through its main.
    prior=Path('/home/nathaniel/.t3/worktrees/openplan/t3-f66fb95c/docs/reviews/2026-10-16-pr330-418-official-static-source-completion')
    spec=importlib.util.spec_from_file_location('prior_parser',prior/'collect.py')
    parser=importlib.util.module_from_spec(spec);spec.loader.exec_module(parser)
    spec=importlib.util.spec_from_file_location('prior_oracle',prior/'check_controls.py')
    oracle=importlib.util.module_from_spec(spec);spec.loader.exec_module(oracle)
    parser.apply_layer=drv.apply_layer;oracle.oracle(parser)
    cap=out/'capacity';cap.mkdir(mode=0o700)
    for k,v in [('memory.max','1073741824'),('memory.swap.max','0'),('cpu.max','50000 100000')]: (cap/k).write_text(v)
    tree=ast.parse(saved['cached_specific'].decode())
    pred=next(n.test for n in ast.walk(tree) if isinstance(n,ast.If) and any(isinstance(b,ast.Raise) and isinstance(b.exc,ast.Call) and b.exc.args and isinstance(b.exc.args[0],ast.Constant) and b.exc.args[0].value=='source runner capacity differs' for b in n.body))
    evaluate=lambda:eval(compile(ast.Expression(pred),'capacity-predicate','eval'),{'CGROUP':cap})
    assert not evaluate()
    (cap/'cpu.max').write_text('max 100000');assert evaluate()
    (cap/'cpu.max').write_text('50000 100000');assert not evaluate()
    OBS.append({'name':'CPU capacity predicate fault and restoration','outcome':'named fault','reason':'unlimited CPU is rejected by the exact parsed predicate'})
    for old,new,reason in [
        (' or ancestors&replacement','', 'unselected ancestor replacement resurrected source'),
        ('path in roots or ancestors&roots','False', 'whiteout resurrected lower file'),
        ("ancestors&opaque or '' in opaque",'False','opaque directory resurrected lower file')]:
        source=saved['cached_specific'].decode();assert source.count(old)==1
        mutant=load('cached_specific',source.replace(old,new));parser.apply_layer=mutant.apply_layer
        try:oracle.oracle(parser)
        except AssertionError as e:assert str(e)==reason
        else:raise AssertionError('merge mutation survived')
        OBS.append({'name':reason,'outcome':'KILLED'})
    parser.apply_layer=drv.apply_layer;oracle.oracle(parser)
    # Static Go buildinfo fixture. Raw module bytes never enter retained output.
    def varstring(b):
        n=len(b);out=b''
        while n>=128:out+=bytes([(n&127)|128]);n>>=7
        return out+bytes([n])+b
    header=b'\xff Go buildinf:'+bytes([8,2])+b'\0'*16
    data=header+varstring(b'go-fixture')+varstring(b'mod\tgithub.com/supabase/auth\t(devel)\t\nbuild\tSECRET_EXAMPLE=do-not-retain\nbuild\tGOOS=linux\n')
    result=drv.build_metadata(data)
    assert result['goVersion']=='go-fixture' and 'do-not-retain' not in json.dumps(result)
    expect('missing buildinfo',lambda:drv.build_metadata(b'no buildinfo'),'inline Go buildinfo absent')
    expect('oversized varstring',lambda:drv.varstring(b'\xff'*10,0),'varint bound')
    expect('short varstring',lambda:drv.varstring(b'\x05ab',0),'string bound')
    raw=b'owned static source\n';expected=der.blob(raw)
    fixture=out/'source-fixture';fixture.write_bytes(raw)
    der.check_blob(fixture.read_bytes(),expected)
    fixture.write_bytes(raw+b' ')
    expect('official source byte change',lambda:der.check_blob(fixture.read_bytes(),expected),'Git blob bytes differ')
    fixture.write_bytes(raw);der.check_blob(fixture.read_bytes(),expected)
    text=(ROOT/'public/cli-apps_cli-go_pkg_migration_history.go/body').read_text()
    ddl=der.history_ddl(text)
    assert ddl.splitlines()[0].startswith('CREATE SCHEMA') and "SET lock_timeout" not in ddl
    # Check compatibility with the unchanged parent's DDL lexer, without SQL.
    import sys
    sys.path.insert(0,str(prior.parent/'2026-10-16-pr330-418-bootstrap'))
    spec=importlib.util.spec_from_file_location('parent_prepare_readonly',prior.parent/'2026-10-16-pr330-418-bootstrap/prepare.py')
    parent=importlib.util.module_from_spec(spec);spec.loader.exec_module(parent)
    assert parent.history_ddl(ddl).strip()==ddl.strip()
    try:parent.history_ddl("SET lock_timeout='4s';\n"+ddl)
    except RuntimeError as e:assert 'non-DDL operation' in str(e)
    else:raise AssertionError('parent DDL guard accepted session setup')
    OBS.append({'name':'parent history lexer compatibility','outcome':'pass','reason':'four DDL statements accepted; mixed session SET refused for non-DDL reason'})
    assert der.history_ddl(text+'\n// harmless source comment\n')==ddl
    OBS.append({'name':'harmless official source comment','outcome':'SURVIVED'})
    expect('missing DDL constant',lambda:der.history_ddl(text.replace('CREATE_VERSION_TABLE     =','RENAMED_TABLE            =')),'history constant absent')
    expect('duplicate DDL constant',lambda:der.history_ddl(text+'\nCREATE_VERSION_SCHEMA = "duplicate"\n'),'duplicate official constant')
    mutant=load('derive',saved['derive'].decode().replace("if blob(data)!=expected:", 'if False:'))
    try:
        mutant.check_blob(raw+b' ',expected)
    except ValueError:raise AssertionError('mutation failed to remove blob refusal')
    OBS.append({'name':'blob-integrity guard removed','outcome':'KILLED','reason':'altered bytes accepted when guard removed'})
    assert fixture.read_bytes()==raw
    assert all((HERE/(n+'.py')).read_bytes()==b for n,b in saved.items())
    OBS.append({'name':'original source and fixture bytes restored','outcome':'pass'})
    evidence={'observations':OBS,'hashes':{n:hashlib.sha256(b).hexdigest() for n,b in saved.items()},
              'blindCategories':['synthetic GET responses are not TLS/server authenticity tests','static import edges do not execute JS, dependencies, native addons, sockets or workers','Go build metadata and embedded SQL presence are not a reproducible binary build','DDL extraction does not parse or execute SQL']}
    (out/'evidence.json').write_text(json.dumps(evidence,indent=2)+'\n')
    print(json.dumps({'trial':out.name,'observations':len(OBS),'evidence':evidence},indent=2))


if __name__=='__main__':main()

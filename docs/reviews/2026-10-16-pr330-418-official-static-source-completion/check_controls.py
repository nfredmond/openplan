"""Synthetic archive controls only. These do not operate Docker or SQL."""
import contextlib
import ast
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import types

HERE = Path(__file__).resolve().parent
SOURCE = HERE/'collect.py'
ROOT = Path('/home/nathaniel/.local/state/openplan/pr330-418-official-static-source-completion-20261016')
observations = []


def module(source):
    result = types.ModuleType('collector_control')
    result.__file__ = str(SOURCE)
    exec(compile(source, str(SOURCE), 'exec'), result.__dict__)
    return result


def tar(entries):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode='w') as archive:
        for path, kind, contents in entries:
            item = tarfile.TarInfo(path)
            item.mode = 0o755 if kind == '5' else 0o644
            item.type = kind.encode()
            if kind in ('1','2'):
                item.linkname = contents
                archive.addfile(item)
            else:
                blob = contents.encode()
                item.size = len(blob)
                archive.addfile(item, io.BytesIO(blob))
    return data.getvalue()


def truth(condition, reason):
    if not condition:
        raise AssertionError(reason)


def oracle(m):
    lower = m.parse_layer(io.BytesIO(tar([
        ('etc/postgresql/a.conf','0','lower'),
        ('etc/postgresql/hidden.conf','0','hidden'),
        ('etc/postgresql/opaque/old.conf','0','old'),
        ('etc/postgresql/target.conf','0','target'),
        ('etc/migrations','2','../docker-entrypoint-initdb.d'),
        ('docker-entrypoint-initdb.d','5',''),
    ])), 'pg')
    upper = m.parse_layer(io.BytesIO(tar([
        ('etc/postgresql/.wh.hidden.conf','0',''),
        ('etc/postgresql/opaque/.wh..wh..opq','0',''),
        ('etc/postgresql/opaque/new.conf','0','new'),
        ('etc/postgresql/a.conf','0','upper'),
        ('etc/postgresql/alias.conf','2','target.conf'),
    ])), 'pg')
    state = {}
    m.apply_layer(state,lower)
    m.apply_layer(state,upper)
    truth(state['etc/postgresql/a.conf']['data'] == b'upper', 'upper layer replacement lost')
    truth('etc/postgresql/hidden.conf' not in state, 'whiteout resurrected lower file')
    truth('etc/postgresql/opaque/old.conf' not in state, 'opaque directory resurrected lower file')
    truth(state['etc/postgresql/opaque/new.conf']['data'] == b'new', 'opaque directory deleted same-layer file')
    truth(m.resolve(state,'etc/postgresql/alias.conf')['resolved']=='etc/postgresql/target.conf', 'symlink target resolution changed')
    truth(m.resolve(state,'etc/migrations')['exists'], 'ancestor-relative symlink target lost')
    truth(not m.resolve(state,'etc/postgresql.schema.sql')['exists'], 'absent template fabricated')
    truth(not m.selected('pg','var/lib/postgresql/data/base/1/123'), 'database row file selected')
    truth(not m.selected('pg','etc/postgresql/server.key'), 'key file selected')
    truth(not m.selected('storage','app/.env'), 'environment file selected')
    replacement = m.parse_layer(io.BytesIO(tar([('etc/postgresql','0','replacement')])), 'pg')
    m.apply_layer(state,replacement)
    truth('etc/postgresql/a.conf' not in state,'unselected ancestor replacement resurrected source')


def rejected(name, fn, message):
    try:
        fn()
    except (ValueError, tarfile.ReadError) as error:
        truth(message in str(error), name+' failed for unrelated reason: '+str(error))
        observations.append({'name':name,'outcome':'expected refusal','reason':str(error)})
    else:
        raise AssertionError(name+' did not refuse')


def export_fixture(m, fault=None):
    lower = tar([('etc/postgresql/a.conf','0','lower')])
    upper = tar([('etc/postgresql/a.conf','0','upper')])
    diffs = ['sha256:'+m.digest(layer) for layer in (lower,upper)]
    cfg = json.dumps({'rootfs':{'diff_ids':diffs},'config':{'Env':['PGDATA=/var/lib/postgresql/data','IGNORED=not-retained']}}).encode()
    cfg_path = 'blobs/sha256/'+m.digest(cfg)
    layer_paths = ['blobs/sha256/'+m.digest(layer) for layer in (lower,upper)]
    descriptor = {'schemaVersion':2,'config':{'digest':'sha256:'+m.digest(cfg)},
                  'layers':[{'digest':'sha256:'+m.digest(layer)} for layer in (lower,upper)]}
    if fault == 'manifest-config':
        descriptor['config']['digest'] = 'sha256:'+'0'*64
    if fault == 'manifest-layer':
        descriptor['layers'][0]['digest'] = 'sha256:'+'0'*64
    desc = json.dumps(descriptor).encode()
    image = 'sha256:'+m.digest(desc)
    metadata = {'id':image,'tags':['synthetic:control'],'architecture':'amd64','layers':diffs}
    manifest = [{'Config':cfg_path,'Layers':layer_paths.copy()}]
    if fault == 'inspect-id':
        metadata['id'] = 'sha256:'+'0'*64
    if fault == 'inspect-diff':
        metadata['layers'] = ['sha256:'+'0'*64]*2
    if fault == 'layer-diff':
        # Change the configuration's diffID while preserving config and manifest hashes.
        c = json.loads(cfg)
        c['rootfs']['diff_ids'][0] = 'sha256:'+'0'*64
        cfg = json.dumps(c).encode()
        cfg_path = 'blobs/sha256/'+m.digest(cfg)
        descriptor['config']['digest'] = 'sha256:'+m.digest(cfg)
        desc = json.dumps(descriptor).encode()
        image = 'sha256:'+m.digest(desc)
        metadata.update(id=image,layers=c['rootfs']['diff_ids'])
        manifest[0]['Config'] = cfg_path
    if fault == 'missing-layer':
        manifest[0]['Layers'].append('absent/layer.tar')
        descriptor['layers'].append({'digest':'sha256:'+m.digest(b'')})
        desc = json.dumps(descriptor).encode()
        image = 'sha256:'+m.digest(desc)
        metadata['id'] = image
        metadata['layers'] = diffs+['sha256:'+m.digest(b'')]
        c=json.loads(cfg); c['rootfs']['diff_ids']=metadata['layers']; cfg=json.dumps(c).encode()
        cfg_path='blobs/sha256/'+m.digest(cfg); manifest[0]['Config']=cfg_path
        descriptor['config']['digest']='sha256:'+m.digest(cfg); desc=json.dumps(descriptor).encode()
        image='sha256:'+m.digest(desc); metadata['id']=image
    entries = [('manifest.json','0',json.dumps(manifest if fault != 'manifest-count' else [])),
               (cfg_path,'0',cfg.decode()),('blobs/sha256/'+m.digest(desc),'0',desc.decode())]
    if fault == 'unbound-image':
        entries = entries[:-1]
    if fault == 'ambiguous-platform':
        index={'schemaVersion':2,'manifests':[{'digest':'sha256:'+m.digest(desc),'platform':{'architecture':'amd64'}}]*2}
        index_blob=json.dumps(index).encode()
        image='sha256:'+m.digest(index_blob); metadata['id']=image
        entries.append(('blobs/sha256/'+m.digest(index_blob),'0',index_blob.decode()))
    if fault == 'json-bound':
        entries.append(('oversized.json','0','"'+'a'*(4*1024*1024)+'"'))
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive,mode='w') as out:
        for path,kind,content in entries:
            b=content.encode(); item=tarfile.TarInfo(path); item.size=len(b); out.addfile(item,io.BytesIO(b))
        for index,(path,b) in enumerate(zip(layer_paths,(lower,upper))):
            if fault=='blob-digest' and index==0:
                path='blobs/sha256/'+'f'*64
            item=tarfile.TarInfo(path); item.size=len(b); out.addfile(item,io.BytesIO(b))
    return image,metadata,archive.getvalue()


def synthetic_capture(m, out, name, fault=None):
    image,metadata,blob=export_fixture(m,fault)
    child=types.SimpleNamespace(stdout=io.BytesIO(blob),wait=lambda timeout:0,terminate=lambda:None)
    fake=types.SimpleNamespace(check_output=lambda argv:json.dumps(metadata).encode(),Popen=lambda *a,**k:child,PIPE=-1)
    saved=m.subprocess
    m.subprocess=fake
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            m.capture('pg',image,out/name)
    finally:
        m.subprocess=saved


def main():
    os.umask(0o077)
    original = SOURCE.read_bytes()
    source = original.decode()
    out = ROOT/('controls-%02d' % (1+len(list(ROOT.glob('controls-*')))))
    out.mkdir(mode=0o700)
    (out/'collector-original.py').write_bytes(original)
    m = module(source)
    oracle(m)
    observations.append({'name':'synthetic layered baseline','outcome':'pass'})
    synthetic_capture(m,out,'synthetic-export-baseline')
    for fault,reason in [('inspect-id','image ID mismatch'),('blob-digest','blob digest mismatch'),
                         ('manifest-count','expected single image manifest'),('manifest-config','image manifest/config mismatch'),
                         ('manifest-layer','image manifest/layer mismatch'),('inspect-diff','inspect/config diffID mismatch'),
                         ('layer-diff','layer diffID mismatch'),('missing-layer','missing manifest layer'),
                         ('unbound-image','unbound image identity'),('ambiguous-platform','ambiguous platform manifest'),
                         ('json-bound','JSON metadata bound')]:
        rejected(fault,lambda fault=fault:synthetic_capture(m,out,'fault-'+fault,fault),reason)
    # Deliberate no-op proves the harness can report a survivor.
    oracle(module(source+'\n# harmless control comment\n'))
    synthetic_capture(module(source+'\n# harmless control comment\n'),out,'synthetic-export-harmless')
    observations.append({'name':'harmless source comment','outcome':'SURVIVED'})
    for fault,reason in [('inspect-id','image ID mismatch'),('manifest-count','expected single image manifest'),
                         ('manifest-config','image manifest/config mismatch'),('manifest-layer','image manifest/layer mismatch'),
                         ('inspect-diff','inspect/config diffID mismatch'),('layer-diff','layer diffID mismatch'),
                         ('missing-layer','missing manifest layer'),('unbound-image','unbound image identity'),
                         ('ambiguous-platform','ambiguous platform manifest'),('json-bound','JSON metadata bound')]:
        old='raise ValueError('+repr(reason)+')'
        truth(source.count(old)==1,'identity guard mutation target not unique')
        mutant=module(source.replace(old,'pass'))
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                rejected('mutant-'+fault,lambda:synthetic_capture(mutant,out,'mutant-'+fault,fault),reason)
        except (AssertionError,KeyError,TypeError,IndexError) as error:
            observations.append({'name':reason+' guard removed','outcome':'KILLED',
                                 'reason':'named refusal no longer observed: '+type(error).__name__})
        else:
            raise AssertionError('disabled guard still produced same named refusal')
    mutations = [
        ('whiteout deletion removed', 'if key == victim or key.startswith(victim+\'/\'):', 'if False:', 'whiteout resurrected lower file'),
        ('opaque deletion removed', "if key.startswith(prefix) and key != parent:", 'if False:', 'opaque directory resurrected lower file'),
        ('symlink resolution removed', "if node and node['type'] in ('1', '2'):", 'if False:', 'symlink target resolution changed'),
        ('row-file allowlist bypassed', "if kind == 'pg':", "if path.startswith('var/lib/postgresql/data/'):\n        return True\n    if kind == 'pg':", 'database row file selected'),
        ('ancestor metadata discarded', "            node = {'type':item.type.decode('ascii'), 'mode':item.mode, 'link':item.linkname,", "            if item.isfile() and not selected(kind,path):\n                continue\n            node = {'type':item.type.decode('ascii'), 'mode':item.mode, 'link':item.linkname,", 'unselected ancestor replacement resurrected source'),
    ]
    for name, old, new, reason in mutations:
        truth(source.count(old)==1, 'mutation target must be unique')
        mutant = source.replace(old,new)
        (out/(name.replace(' ','-')+'.py')).write_text(mutant)
        try:
            oracle(module(mutant))
        except AssertionError as error:
            truth(str(error)==reason, 'mutation failed for unrelated reason')
            observations.append({'name':name,'outcome':'KILLED','reason':str(error)})
        else:
            raise AssertionError(name+' survived')
    checksum_mutant=source.replace("if is_blob and path.rsplit('/',1)[1] != sha:", 'if False:')
    truth(checksum_mutant != source,'checksum mutation absent')
    try:
        synthetic_capture(module(checksum_mutant),out,'checksum-behavior-mutant','blob-digest')
    except KeyError:
        # Without early digest refusal, the corrupt path reaches manifest binding.
        observations.append({'name':'blob checksum guard removed','outcome':'KILLED','reason':'corrupt blob reached manifest binding instead of digest refusal'})
    except ValueError as error:
        truth(str(error)!='blob digest mismatch','mutant did not remove checksum check')
        observations.append({'name':'blob checksum guard removed','outcome':'KILLED','reason':str(error)})
    else:
        raise AssertionError('corrupt blob silently accepted')
    rejected('absolute member path', lambda:m.normalized('/etc/postgresql/a.conf'), 'unsafe archive path')
    rejected('parent traversal member', lambda:m.normalized('etc/../a.conf'), 'unsafe archive path')
    rejected('escaping image link', lambda:m.resolve({'a':{'type':'2','link':'../../outside','mode':511}},'a'), 'link escapes image root')
    rejected('cyclic image link', lambda:m.resolve({'a':{'type':'2','link':'a','mode':511}},'a'), 'image symlink cycle')
    rejected('unknown source kind', lambda:m.selected('unknown','a'), 'unknown source kind')
    saved = m.MAX_FILE
    m.MAX_FILE = 2
    rejected('oversized source',lambda:m.parse_layer(io.BytesIO(tar([('etc/postgresql/a.conf','0','abc')])), 'pg'), 'source file bound')
    m.MAX_FILE = saved
    saved = m.MAX_TOTAL
    m.MAX_TOTAL = 2
    rejected('layer source budget',lambda:m.parse_layer(io.BytesIO(tar([('etc/postgresql/a.conf','0','abc')])), 'pg'), 'layer source byte bound')
    m.MAX_TOTAL = saved
    m.MAX_TOTAL = 6
    rejected('archive source budget',lambda:synthetic_capture(m,out,'fault-archive-budget'),'archive source byte bound')
    m.MAX_TOTAL = saved
    bounded=module(source.replace('if count > 500000:', 'if count > 1:'))
    rejected('layer member budget at scaled boundary',lambda:bounded.parse_layer(io.BytesIO(tar([
        ('etc/postgresql/a.conf','0','a'),('etc/postgresql/b.conf','0','b')])), 'pg'),'layer member bound')
    rejected('truncated source stream',lambda:m.parse_layer(io.BytesIO(tar([
        ('etc/postgresql/a.conf','0','a'*1024)])[:600]), 'pg'),'unexpected end of data')
    original_limit = m.private_json
    fixture = out/'exclusive.json'
    m.private_json(fixture, {'source':'synthetic'})
    try:
        m.private_json(fixture, {'overwrite':True})
    except FileExistsError:
        observations.append({'name':'exclusive receipt refuses overwrite','outcome':'expected refusal'})
    else:
        raise AssertionError('receipt overwritten')
    cgroup_fixture=out/'cgroup-predicate-fixture'
    cgroup_fixture.mkdir(mode=0o700)
    (cgroup_fixture/'memory.max').write_text('1073741824')
    (cgroup_fixture/'memory.swap.max').write_text('0')
    def boundary_predicate(text):
        tree=ast.parse(text)
        condition=next(n.test for n in ast.walk(tree) if isinstance(n,ast.If) and
            any(isinstance(b,ast.Raise) and isinstance(b.exc,ast.Call) and b.exc.args and
                isinstance(b.exc.args[0],ast.Constant) and b.exc.args[0].value=='runner cgroup boundary' for b in n.body))
        return eval(compile(ast.Expression(condition),'collector-cgroup-predicate','eval'),{'CGROUP':cgroup_fixture})
    truth(not boundary_predicate(source),'valid capped predicate refused')
    (cgroup_fixture/'memory.swap.max').write_text('1')
    truth(boundary_predicate(source),'nonzero swap predicate accepted')
    mutant=source.replace(" or (CGROUP/'memory.swap.max').read_text().strip() != '0'",'')
    truth(not boundary_predicate(mutant),'swap mutation did not remove refusal')
    (cgroup_fixture/'memory.swap.max').write_text('0')
    (cgroup_fixture/'memory.max').write_text('max')
    truth(boundary_predicate(source),'unlimited memory predicate accepted')
    (cgroup_fixture/'memory.max').write_text('1073741824')
    truth(not boundary_predicate(source),'cgroup fixture not restored')
    observations.append({'name':'cgroup predicate fault and restoration','outcome':'KILLED',
                         'reason':'exact parsed CLI predicate refuses unlimited memory and nonzero swap; removing swap term loses refusal'})
    # Actual owned stream tamper and byte restoration.
    before = fixture.read_bytes()
    fixture.write_bytes(before+b' ')
    truth(m.digest(fixture.read_bytes()) != m.digest(before), 'custody alteration invisible')
    fixture.write_bytes(before)
    truth(fixture.read_bytes()==before, 'stream bytes not restored')
    oracle(module(source))
    truth(SOURCE.read_bytes()==original, 'collector bytes not restored')
    observations.append({'name':'source and stream restoration','outcome':'pass','sourceSha256':m.digest(original)})
    evidence = {'schema':'openplan.official-static-parser-controls.v1','observations':observations,
                'blindCategories':['synthetic parser controls do not prove Docker export authenticity',
                                   'no native operating, SQL, service, or installation acceptance',
                                   'member budget uses a scaled threshold; cgroup fault controls exercise the parsed predicate in private files, not allocation or Docker daemon memory',
                                   'no registry signature or remote tag verification; local image digest and byte provenance only'],
                'collectorSha256':hashlib.sha256(original).hexdigest()}
    m.private_json(out/'evidence.json', evidence)
    print(json.dumps(evidence,indent=2))


if __name__ == '__main__':
    main()

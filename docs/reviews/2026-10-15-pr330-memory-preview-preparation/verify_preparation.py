"""Private fixture controls only. Never call app mains, Docker, or database APIs."""
import ast
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import types
import uuid

HERE = Path(__file__).resolve().parent
PRIVATE = Path('/home/nathaniel/.local/state/openplan/pr330-memory-preview-20261015')
FIXTURES = PRIVATE/'fixtures'
SOURCE = (HERE/'memory_storage.py').read_bytes()


def module(source=SOURCE):
    m = types.ModuleType('memory_storage_fixture')
    exec(compile(source,'private-memory-storage-specimen.py','exec'),m.__dict__)
    return m


def fixture(m):
    root=FIXTURES/uuid.uuid4().hex;root.mkdir(mode=0o700)
    work=root/'work';work.mkdir(mode=0o700)
    (work/'candidate/openplan').mkdir(parents=True,mode=0o700)
    (work/'candidate/openplan/source.txt').write_text('stand-in source\n')
    (work/'candidate/openplan/BUILD_ID.sample').write_text('stand-in, never an application build\n')
    (work/'build-failure.log').write_text('stand-in failure output\n')
    destination=root/'archive';destination.mkdir(mode=0o700)
    m.ROOT=work;m.DURABLE=root
    return root,work,destination


def good_archive(m):
    root,work,dest=fixture(m)
    (work/'candidate/openplan/node_modules').symlink_to(m.DEPS)
    manifest=m.capture(work,dest,{'head':m.HEAD,'appTree':m.TREE},'successful')
    return root,work,dest,manifest


def case(m, reason):
    mount={'target':'/dev/shm','fstype':'tmpfs','options':'rw,nosuid,nodev'}
    if reason=='memory-mount-census':
        m.subprocess=types.SimpleNamespace(run=lambda *a,**k:types.SimpleNamespace(
            stdout=json.dumps({'filesystems':[mount,mount]}).encode()))
        m.capacity_check=lambda *a,**k:{}
        return m.observe_capacity()
    if reason=='memory-mount':
        mount['fstype']='ext4';return m.mount_check(mount)
    if reason=='memory-execution':
        mount['options']+=',noexec';return m.mount_check(mount)
    if reason=='memory-mount-flags':
        mount['options']='rw,nodev';return m.mount_check(mount)
    if reason=='original-headroom-floor':
        return m.capacity_check(20*m.GiB,7*m.GiB,20*m.GiB)
    if reason=='memory-total-budget':
        return m.capacity_check(10*m.GiB,20*m.GiB,20*m.GiB)
    if reason=='durable-archive-budget':
        return m.capacity_check(20*m.GiB,20*m.GiB,m.GiB)
    if reason=='archive-actual-capacity':
        return m.archive_space({'x':{'bytes':m.GiB}},m.GiB)
    if reason=='archive-identity':
        return m.identity_check({'head':'0'*40,'appTree':m.TREE})
    if reason in {'archive-root','archive-link','archive-special-file','archive-outcome','archive-destination'}:
        root,work,dest=fixture(m)
        if reason=='archive-root':
            link=root/'link';link.symlink_to(work);return m.inventory(link)
        if reason=='archive-link':
            (work/'unowned-link').symlink_to('/etc/passwd');return m.inventory(work)
        if reason=='archive-special-file':
            os.mkfifo(work/'pipe')
            original=m.sha
            # Keep an intentionally removed type guard from blocking on a FIFO.
            # Actual filesystem type remains the subject of this control.
            m.sha=lambda path:original(path) if path.is_file() else '0'*64
            return m.inventory(work)
        if reason=='archive-outcome':
            return m.capture(work,dest,{'head':m.HEAD,'appTree':m.TREE},'assumed-complete')
        dest.chmod(0o755)
        return m.capture(work,dest,{'head':m.HEAD,'appTree':m.TREE},'successful')
    if reason=='archive-source-race':
        root,work,dest=fixture(m);original=m.inventory;calls=0
        def drifting(path):
            nonlocal calls
            calls+=1;value=original(path)
            if calls==2:
                value['build-failure.log']['sha256']='0'*64
            return value
        m.inventory=drifting
        return m.capture(work,dest,{'head':m.HEAD,'appTree':m.TREE},'successful')
    root,work,dest,manifest=good_archive(m)
    archive=dest/'build.tar.gz'
    if reason=='archive-private':
        archive.chmod(0o644)
    elif reason=='archive-hash':
        manifest['archiveSha256']='0'*64
    elif reason in {'archive-member','archive-content','archive-census','archive-member-kind'}:
        with tarfile.open(archive,'r:gz') as stream:
            members=[(x,stream.extractfile(x).read() if x.isfile() else None) for x in stream]
        if reason=='archive-member':
            members.append(members[-1])
        elif reason=='archive-content':
            manifest['entries']['build-failure.log']['sha256']='0'*64
        elif reason=='archive-census':
            members=members[:-1]
        else:
            entry=next(x[0] for x in members if x[0].issym())
            entry.type=tarfile.FIFOTYPE
        with tarfile.open(archive,'w:gz') as stream:
            for entry,data in members:
                stream.addfile(entry,io.BytesIO(data) if data is not None else None)
        manifest['archiveSha256']=m.sha(archive)
    elif reason in {'archive-success-required','archive-candidate-drift'}:
        renamed=root/'build-record';dest.rename(renamed)
        if reason=='archive-success-required':
            manifest['outcome']='failed-or-incomplete'
            (renamed/'archive-ready.json').write_text(json.dumps(manifest))
        else:
            (work/'candidate/openplan/source.txt').write_text('changed')
        return m.startup_archive()
    return m.verify_archive(archive,manifest)


def refusal(m,reason):
    try:
        case(m,reason)
    except ValueError as e:
        assert str(e)==reason, 'wrong-refusal:'+reason+':'+str(e)
        return
    raise AssertionError('missing-refusal:'+reason)


def disable_reason(source, reason):
    tree=ast.parse(source)
    nodes=[n for n in ast.walk(tree) if isinstance(n,ast.Call) and
           isinstance(n.func,ast.Name) and n.func.id=='require' and
           isinstance(n.args[-1],ast.Constant) and n.args[-1].value==reason]
    assert len(nodes)==1, 'mutation-anchor:'+reason
    class Replace(ast.NodeTransformer):
        def visit_Call(self,n):
            if n is nodes[0]:
                return ast.copy_location(ast.Constant(None),n)
            return self.generic_visit(n)
    return ast.unparse(ast.fix_missing_locations(Replace().visit(tree))).encode()


def cgroup():
    path=Path('/sys/fs/cgroup')/Path('/proc/self/cgroup').read_text().split('0::',1)[1].strip().lstrip('/')
    return {n:(path/n).read_text().strip() for n in
            ['memory.max','memory.swap.max','memory.swap.current','cpu.max','memory.events','memory.peak']}


def main():
    os.umask(0o077)
    before=cgroup()
    assert before['memory.max']==str(512*1024**2) and before['memory.swap.max']=='0'
    q,p=map(int,before['cpu.max'].split());assert 0<q<=p//2
    reasons=sorted({n.args[-1].value for n in ast.walk(ast.parse(SOURCE)) if isinstance(n,ast.Call)
        and isinstance(n.func,ast.Name) and n.func.id=='require' and isinstance(n.args[-1],ast.Constant)})
    specimen=FIXTURES/'memory-specimen.py';specimen.write_bytes(SOURCE)
    records=[]
    try:
        harmless=SOURCE+b'\n# harmless private comment\n'
        specimen.write_bytes(harmless)
        for reason in reasons:
            refusal(module(specimen.read_bytes()),reason)
        records.append({'case':'harmless-comment','result':'survived','guardCount':len(reasons)})
        for reason in reasons:
            specimen.write_bytes(SOURCE)
            refusal(module(specimen.read_bytes()),reason)
            specimen.write_bytes(disable_reason(SOURCE,reason))
            try:
                refusal(module(specimen.read_bytes()),reason)
            except AssertionError as e:
                assert str(e)=='missing-refusal:'+reason
                records.append({'case':reason,'fault':'guard removed','result':'intended assertion failure'})
            else:
                raise AssertionError('guard mutation survived:'+reason)
            finally:
                specimen.write_bytes(SOURCE)
            assert specimen.read_bytes()==SOURCE
        m=module();root,work,dest=fixture(m)
        manifest=m.capture(work,dest,{'head':m.HEAD,'appTree':m.TREE},'failed-or-incomplete')
        m.verify_archive(dest/'build.tar.gz',manifest)
        records.append({'case':'failed-stand-in-output','result':'archived and content compared'})
        try:
            m.capture(work,dest,manifest['identity'],'failed-or-incomplete')
        except FileExistsError:
            records.append({'case':'write-once','result':'exclusive intent refuses overwrite'})
        else:
            raise AssertionError('write-once accepted replacement')
    finally:
        specimen.write_bytes(SOURCE)
    result={'preparedOnly':True,'controls':records,'sourceSHA256':hashlib.sha256(SOURCE).hexdigest(),
            'exactRestoration':specimen.read_bytes()==SOURCE,'resourcesBefore':before,'resourcesAfter':cgroup(),
            'blindCategories':['synthetic capacity inputs','no real tmpfs candidate or application output',
                'no database/service/browser operation','archive readback does not test recovery or installation']}
    name='controls-'+uuid.uuid4().hex+'.json'
    (PRIVATE/'records'/name).write_text(json.dumps(result,indent=2)+'\n')
    (HERE/'controls.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({'controls':len(records),'restored':result['exactRestoration'],'record':name}))


if __name__=='__main__':
    main()

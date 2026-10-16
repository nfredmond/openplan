"""Read exact local records and compare pins. Does not import subject code."""
import ast, collections, difflib, hashlib, json, os, subprocess
from pathlib import Path

ROOT=Path('/home/nathaniel/.local/state/openplan/pr330-418-keeper-r4-independent-20261016')
AUTHOR=Path('/home/nathaniel/.t3/worktrees/openplan/t3-e52fa824')
PACKET=AUTHOR/'docs/reviews/2026-10-16-pr330-418-keeper-custody-correction'
PRIVATE=ROOT.parent/'pr330-418-bootstrap-20261016-r4'
REVIEW3=Path('/home/nathaniel/.t3/worktrees/openplan/t3-eaa5d242/docs/reviews/2026-10-16-pr330-418-bootstrap-r3-independent')
R3PRIVATE=ROOT.parent/'pr330-418-bootstrap-r3-independent-20261016'
CANDIDATE='5aa27d3068621de88ec5a35d68ddbae84930484d'
os.umask(0o077)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def save(name,value):
    with (ROOT/name).open('x') as stream:
        json.dump(value,stream,indent=2,sort_keys=True);stream.write('\n');stream.flush();os.fsync(stream.fileno())
def exact_public(directory,commit):
    relative='docs/reviews/'+directory.name+'/'
    raw=(directory/'SHA256SUMS').read_bytes()
    assert raw==subprocess.check_output(['/usr/bin/git','-C',str(directory),'show',commit+':'+relative+'SHA256SUMS'])
    pins={}
    for line in raw.decode().splitlines():
        digest,name=line.split('  ',1);content=(directory/name).read_bytes()
        assert sha(content)==digest,name
        assert content==subprocess.check_output(['/usr/bin/git','-C',str(directory),'show',commit+':'+relative+name]),name
        pins[name]=digest
    return {'files':len(pins),'pins':pins,'sealSha256':sha(raw),'commit':commit}
def custody(directory,name,digest):
    raw=(directory/name).read_bytes();assert sha(raw)==digest
    data=json.loads(raw)
    for path,item in data['files'].items():
        p=directory/path;assert not p.is_symlink()
        assert p.stat().st_mode&0o777==item['mode'] and sha(p.read_bytes())==item['sha256'],path
    return {'entries':len(data['files']),'sha256':sha(raw)}
result={'candidate':CANDIDATE,'public':exact_public(PACKET,CANDIDATE),
    'precedingReviewPublic':exact_public(REVIEW3,'32479caa211cf49140d5bbb136568bb10a2ace40'),
    'privateCustody':custody(PRIVATE,'custody-final.json','d9292403cc4817e7a414d4f1ab4bbfe79b7fe60db60b0e50adfa4f950a8cc6cc'),
    'precedingReviewCustody':custody(R3PRIVATE,'review-private-custody.json','0d2027fd1bd919477388bb128b40df8909e6d5c8910c594a43004c45356b3925')}
manifest_raw=(PRIVATE/'manifest.json').read_bytes();assert sha(manifest_raw)=='edb1981cf9dfde95254c53a7d606f27f636564600981285ce625a9c1f59ea905'
manifest=json.loads(manifest_raw)
for name,digest in manifest['files'].items():assert sha((PRIVATE/name).read_bytes())==digest,name
for name,digest in manifest['packetFiles'].items():assert sha((PACKET/name).read_bytes())==digest,name
old=json.loads((ROOT.parent/'pr330-418-bootstrap-20261016-r3/manifest.json').read_bytes())
changed=[name for name,digest in old['files'].items() if manifest['files'].get(name)!=digest]
removed=sorted(set(old['files'])-set(manifest['files']));added=sorted(set(manifest['files'])-set(old['files']))
assert changed==removed==[] and len(added)==27
profile=json.loads((PRIVATE/'source-bindings.json').read_bytes())
assert sha((PRIVATE/'source-bindings.json').read_bytes())==manifest['sourceBindingsSha256']
old_profile=json.loads((ROOT.parent/'pr330-418-bootstrap-20261016-r3/source-bindings.json').read_bytes())
semantic=lambda p:{k:v for k,v in p.items() if k not in ['files','sourceFiles','round4']}
assert semantic(profile)==semantic(old_profile)
result['inputs']={'manifestSha256':sha(manifest_raw),'count':len(manifest['files']),'packetFiles':len(manifest['packetFiles']),
    'unchangedR3':len(old['files']),'added':added,'changed':changed,'removed':removed,'semanticBindingsUnchanged':True}
failure_raw=(PRIVATE/'controls/trial-01/failure.json').read_bytes()
assert sha(failure_raw)=='05306342aa9a4bdc771dd7ccc324581e99a6d22b1007419560df7529fe391fed'
failed=json.loads(failure_raw);final=json.loads((PRIVATE/'controls/trial-02/result.json').read_bytes())
assert len(failed['controls'])==117 and final['controls'][:117]==failed['controls']
assert final['reusedCompletedControls']==117 and final['newControlCount']==18 and len(final['controls'])==135
assert failed['failureType']=='AttributeError' and failed['reason']=="'types.SimpleNamespace' object has no attribute 'PIPE'"
snapshot=PRIVATE/'failed-controls-01-source';intent=json.loads((PRIVATE/'test-units/controls-01/intent.json').read_bytes())
adaptations={}
for name,digest in intent['packetFiles'].items():
    raw=(snapshot/name).read_bytes();assert sha(raw)==digest,name
    adapted=raw
    if name=='pure_manager.py':adapted=raw.replace(b"PACKET/'r4_checks.py'",b"PACKET/'r4_resume.py'")
    if name=='r4_keeper_checks.py':
        text=raw.decode().replace('SimpleNamespace(Popen=launch,TimeoutExpired=subprocess.TimeoutExpired)',
            'SimpleNamespace(Popen=launch,TimeoutExpired=subprocess.TimeoutExpired,PIPE=subprocess.PIPE)')
        text=text.replace('def run(root,results,fail,profile,files):','def run(root,results,fail,profile,files,resume_keeper_only=False):')
        lo=text.index('    count,semantic_hash=continuity(profile,files)',text.index('def run('))
        hi=text.index("    folder=root/'keeper-startup-custody'",lo)
        adapted=(text[:lo]+'    if not resume_keeper_only:\n'+''.join('    '+line for line in text[lo:hi].splitlines(keepends=True))+text[hi:]).encode()
    assert adapted==(PACKET/name).read_bytes(),name
    adaptations[name]={'before':digest,'current':sha(adapted),'changed':raw!=adapted}
before=ast.parse((snapshot/'r4_keeper_checks.py').read_bytes());after=ast.parse((PACKET/'r4_keeper_checks.py').read_bytes())
continuity=lambda tree:ast.dump(next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='continuity'))
assert continuity(before)==continuity(after)
counts=dict(collections.Counter(row['result'] for row in final['controls']))
assert counts=={'SURVIVED':7,'REFUSED':73,'NAMED_ASSERTION_FAILURE':31,'MATCH':24}
result['authorControls']={'failedSha256':sha(failure_raw),'failedType':failed['failureType'],'failedReason':failed['reason'],
    'failedCampaignRemainsFailed':True,'copied':113,'reused':117,'new':18,'count':135,'counts':counts,
    'continuityASTExact':True,'sourceSnapshots':adaptations,'finalSha256':sha((PRIVATE/'controls/trial-02/result.json').read_bytes())}
diffs={}
old_packet=AUTHOR/'docs/reviews/2026-10-16-pr330-418-bootstrap-oid-timeout-corrections'
for p in old_packet.iterdir():
    if p.suffix not in ['.py','.sh']:continue
    new=PACKET/p.name.replace('r3_','r4_')
    if not new.exists():continue
    normalized=p.read_text().replace('r3_','r4_').replace('-r3','-r4').replace('bootstrap-oid-timeout-corrections','keeper-custody-correction')
    diffs[new.name]=''.join(difflib.unified_diff(normalized.splitlines(True),new.read_text().splitlines(True),fromfile='normalized R3',tofile='R4'))
assert not diffs['r4_controller.py']
old_services=ast.parse((old_packet/'r3_services.py').read_text().replace('r3_','r4_'));new_services=ast.parse((PACKET/'r4_services.py').read_bytes())
def without_constructor(tree):
    cls=next(n for n in tree.body if isinstance(n,ast.ClassDef) and n.name=='Keeper')
    cls.body=[n for n in cls.body if not (isinstance(n,ast.FunctionDef) and n.name=='__init__')]
    return ast.dump(tree)
assert without_constructor(old_services)==without_constructor(new_services)
result['sourceDiffs']=diffs
result['ordinaryKeeperAndRunUnchanged']=True
result['absentRuntimeFiles']=[name for name in ['admission.json','plan.json','postgres.env','postgrest.env','connection.json','pgpass','runs'] if not (PRIVATE/name).exists()]
assert len(result['absentRuntimeFiles'])==7
result['appTree']=subprocess.check_output(['/usr/bin/git','-C',str(AUTHOR),'rev-parse',CANDIDATE+':openplan']).decode().strip()
assert result['appTree']=='bed283ab0c937ead65378a2e9d26c177ceee6938'
save('metadata-inspection.json',result)
print(json.dumps({k:v for k,v in result.items() if k not in ['sourceDiffs','authorControls','public','precedingReviewPublic']},indent=2))

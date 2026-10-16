"""Offline source seals, copied controls, and inert keeper setup replay."""
import hashlib, json, os, subprocess, sys, time
from pathlib import Path
from types import SimpleNamespace

ROOT=Path(__file__).resolve().parent
SUBJECT=ROOT/'subject'
AUTHOR=Path('/home/nathaniel/.t3/worktrees/openplan/t3-e52fa824')
PACKET=AUTHOR/'docs/reviews/2026-10-16-pr330-418-bootstrap-oid-timeout-corrections'
PRIVATE=ROOT.parent/'pr330-418-bootstrap-20261016-r3'
COMMIT='a9e1c56efecd20be69c105f7c6309acaf2a16728'
os.umask(0o077)
sys.path.insert(0,str(SUBJECT))
def sha(raw):return hashlib.sha256(raw).hexdigest()
def save(name,value):
    with (ROOT/'evidence'/name).open('x') as out:
        json.dump(value,out,indent=2,sort_keys=True);out.write('\n');out.flush();os.fsync(out.fileno())
    fd=os.open(ROOT/'evidence',os.O_DIRECTORY)
    try:os.fsync(fd)
    finally:os.close(fd)

# Read exact public Git identities and all author custody entries. No runtime inventory.
public={}
for line in (PACKET/'SHA256SUMS').read_text().splitlines():
    digest,name=line.split('  ',1)
    raw=(PACKET/name).read_bytes()
    exact=subprocess.check_output(['/usr/bin/git','-C',str(AUTHOR),'show',COMMIT+':docs/reviews/'+PACKET.name+'/'+name])
    assert raw==exact and sha(raw)==digest,name
    public[name]=digest
seal=subprocess.check_output(['/usr/bin/git','-C',str(AUTHOR),'show',COMMIT+':docs/reviews/'+PACKET.name+'/SHA256SUMS'])
assert seal==(PACKET/'SHA256SUMS').read_bytes()
custody_raw=(PRIVATE/'custody-final.json').read_bytes()
assert sha(custody_raw)=='b50ba8827900e1fe58c6a35759a276d96146e8284a8ae484f07cda3175c625b9'
custody=json.loads(custody_raw)
for name,item in custody['files'].items():
    p=PRIVATE/name
    assert not p.is_symlink() and p.stat().st_mode&0o777==item['mode'] and sha(p.read_bytes())==item['sha256'],name
manifest_raw=(PRIVATE/'manifest.json').read_bytes()
assert sha(manifest_raw)=='281e38a2e665e324ced60f6b10254e7ab8efd7151b4eb575570745a8192f1d3f'
manifest=json.loads(manifest_raw)
for name,digest in manifest['files'].items():assert sha((PRIVATE/name).read_bytes())==digest,name
for name,digest in manifest['packetFiles'].items():assert sha((PACKET/name).read_bytes())==digest,name
for name in ['admission.json','plan.json','runs','connection.json','pgpass','postgres.env','postgrest.env']:
    assert not (PRIVATE/name).exists(),name
import r3_prepare as prepare
profile,files=prepare.derived_inputs()
assert {('inputs/'+name):sha(raw) for name,raw in files.items()}==manifest['files']
assert sha(prepare.canonical(profile))==manifest['sourceBindingsSha256']
prior=json.loads((ROOT.parent/'pr330-418-bootstrap-20261016-r2/manifest.json').read_bytes())
changed=[name for name,digest in prior['files'].items() if manifest['files'].get(name)!=digest]
added=sorted(set(manifest['files'])-set(prior['files']))
save('source-audit.json',{'candidate':COMMIT,'publicFiles':len(public),'publicSealSha256':sha(seal),
 'privateCustodyEntries':len(custody['files']),'inputCount':len(files),'packetFiles':len(manifest['packetFiles']),
 'rederivedIdentical':True,'changed':changed,'added':added,'manifestSha256':sha(manifest_raw),
 'sourceBindingsSha256':manifest['sourceBindingsSha256'],'runtimeInventory':False,'nativeAcceptance':False})

# Run the existing 113-observation protocol once against path-adapted copies.
completed=subprocess.run(['/usr/bin/python3','-B',str(SUBJECT/'r3_checks.py')],capture_output=True,timeout=90)
(ROOT/'controls.stdout').write_bytes(completed.stdout);(ROOT/'controls.stderr').write_bytes(completed.stderr)
save('controls-terminal.json',{'exit':completed.returncode,'stdoutSha256':sha(completed.stdout),'stderrSha256':sha(completed.stderr)})
assert completed.returncode==0,completed.stderr.decode()

# Reproduce the keeper's actual setup handler using only an inert owned child.
import r3_controller as controller
import r3_services as services
source=(SUBJECT/'r3_services.py').read_text()
results=[]
def namespace(text):
    scope={'__name__':'independent_keeper_copy','__file__':str(SUBJECT/'r3_services.py')}
    exec(compile(text,'<independent keeper copy>','exec'),scope)
    return scope
def replay(case,text,missing=False):
    folder=ROOT/'evidence'/case;folder.mkdir(mode=0o700)
    run=object.__new__(controller.Run);run.root=folder;run.stage='storage-migrations'
    run.journal=folder/'journal.jsonl';run.admission={'expiresEpoch':time.time()+10}
    run.psql_active=0;run.psql_total=0
    scope=namespace(text);seen=[]
    def popen(*args,**kwargs):
        p=subprocess.Popen(*args,**kwargs);seen.append(p)
        p.wait(timeout=2)
        return p
    def broken_selector():raise OSError('named keeper postspawn setup fault')
    scope['subprocess']=SimpleNamespace(Popen=popen,PIPE=subprocess.PIPE)
    scope['selectors']=SimpleNamespace(DefaultSelector=broken_selector)
    body="import sys\nprint('known keeper stdout',flush=True)\nprint('known keeper stderr',file=sys.stderr,flush=True)\nsys.exit(7)\n"
    child=folder/'inert-child.py';child.write_text(body)
    argv=[str(folder/'absent-owned-executable')] if missing else ['/usr/bin/python3','-B',str(child)]
    try:scope['Keeper'](run,argv,{'PATH':'/usr/bin:/bin'})
    except OSError as error:failure=type(error).__name__
    else:raise AssertionError('keeper named setup fault did not occur')
    events=[json.loads(line) for line in run.journal.read_text().splitlines()]
    remaining={}
    try:
        for p in seen:
            remaining={'stdout':p.stdout.read().decode(),'stderr':p.stderr.read().decode()}
    finally:
        for p in seen:
            for stream in [p.stdin,p.stdout,p.stderr]:stream.close()
    result={'case':case,'failure':failure,'events':events,'retainedStdout':(folder/'keeper.stdout').read_text(),
      'retainedStderr':(folder/'keeper.stderr').read_text(),'undrainedActualPipes':remaining,'activeSlots':run.psql_active,
      'nativeOperation':False,'blind':'inert process only; no SQL dispatch, database or backend outcome'}
    results.append(result)
    return result
try:
    baseline=replay('keeper-setup-baseline',source)
    harmless=replay('keeper-setup-harmless','# harmless source annotation\n'+source)
    no_pid=replay('keeper-startup-no-pid',source,True)
finally:
    assert (SUBJECT/'r3_services.py').read_text()==source
restored=replay('keeper-setup-restored',source)
for result in [baseline,harmless,restored]:
    terminal=result['events'][-1]
    assert terminal['event']=='keeper-startup-terminal-failure' and terminal['exit']==7 and result['activeSlots']==0
    assert result['retainedStdout']==result['retainedStderr']==''
    assert result['undrainedActualPipes']=={'stdout':'known keeper stdout\n','stderr':'known keeper stderr\n'}
    assert 'stdoutSha256' not in terminal and 'stderrSha256' not in terminal
save('keeper-replay.json',{'results':results,'harmless':'SURVIVED','finallyRestored':True,'sourceSha256':sha(source.encode()),
 'newGuard':False,'finding':'keeper setup handler omits output drain and terminal stream hashes'})

direction=subprocess.run(['/usr/bin/npm','run','product:direction:check'],cwd='/home/nathaniel/.t3/worktrees/openplan/t3-eaa5d242/openplan',capture_output=True,timeout=30)
(ROOT/'direction.stdout').write_bytes(direction.stdout);(ROOT/'direction.stderr').write_bytes(direction.stderr)
save('direction-terminal.json',{'exit':direction.returncode,'stdoutSha256':sha(direction.stdout),'stderrSha256':sha(direction.stderr)})
assert direction.returncode==0,direction.stderr.decode()
save('complete.json',{'controlsExit':completed.returncode,'directionExit':direction.returncode,'keeperReplayCases':len(results),
 'nativeAcceptance':False,'nativeAdmission':False,'oneControlSuite':True})
print(json.dumps({'sourceFiles':len(files),'controls':113,'keeperSetupFinding':True,'directionExit':direction.returncode}))

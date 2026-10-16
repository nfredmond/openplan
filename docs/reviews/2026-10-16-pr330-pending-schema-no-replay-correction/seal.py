#!/usr/bin/env python3
"""Seal the unadmitted r2 candidate and report retained pure evidence."""
import json
import os
from pathlib import Path
import sys
from run_checks import inventory, ROOT, CORRECTION, PACKET, sha

sys.path.insert(0,str(PACKET))
from prepare import json_bytes, write

assert not (ROOT/'admission.json').exists() and not list((ROOT/'runs').iterdir())
old = inventory()
manifest = json.loads((ROOT/'manifest.json').read_text())
for name,digest in manifest['files'].items(): assert sha((ROOT/name).read_bytes()) == digest,name
sdk_path = ROOT/'checks/sdk-02/sdk-controls.json'
sdk = json.loads(sdk_path.read_text())
for name,digest in sdk['sourcePins'].items(): assert sha((PACKET/name).read_bytes()) == digest,name
assert sdk['networkCalls'] == 0 and sdk['runtimeExecuted'] is False
assert len(sdk['controls']) == 9
assert [item['verdict'] for item in sdk['controls']].count('SURVIVED') == 2
assert [item['verdict'] for item in sdk['controls']].count('NAMED_ASSERTION_FAILED') == 7
donor = Path('/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules')
for name,digest in manifest['dependencySourceBindings'].items(): assert sha((donor/name).read_bytes()) == digest,name
old_manifest = (ROOT/'manifest.json').read_bytes()
write(ROOT/'checks/manifest-before-final-seal.json',old_manifest)
manifest['packetFiles'] = {p.name:sha(p.read_bytes()) for p in sorted(PACKET.iterdir())
  if p.is_file() and p.suffix in ['.py','.mjs','.ts','.mts','.sh']}
manifest['correctionFiles'] = {p.name:sha(p.read_bytes()) for p in sorted(CORRECTION.iterdir())
  if p.is_file() and p.suffix in ['.py','.mjs','.sh']}
assert manifest['schema'] == 'openplan.pending-schema-native-preparation.v2'
with (ROOT/'manifest.json').open('wb') as stream:
    stream.write(json_bytes(manifest))
    stream.flush()
    os.fsync(stream.fileno())
fd = os.open(ROOT,os.O_DIRECTORY)
try: os.fsync(fd)
finally: os.close(fd)
after = json_bytes(old)
write(ROOT/'old-private-after.json',after)
assert after == (ROOT/'old-private-before.json').read_bytes()
for p in [ROOT,*ROOT.rglob('*')]:
    assert not p.is_symlink()
    assert p.stat().st_mode&0o777 == (0o700 if p.is_dir() else 0o600),str(p)
receipts = {}
for name in ['prepare-01','sdk-01','sdk-02','pure-01','pure-02','adapter-01','adapter-02']:
    path = ROOT/'checks'/(name+'.private.receipt.json')
    value = json.loads(path.read_text())
    assert value['exit'] == 0 and value['oldEntriesUnchanged'] == len(old)
    receipts[str(path.relative_to(ROOT))] = sha(path.read_bytes())
baseline = next(v for v in sdk['observations'] if v['label'] == 'baseline')
rejected = next(v for v in sdk['observations'] if v['label'] == 'rejected-read')
http = next(v for v in sdk['observations'] if v['label'] == 'named-503')
mutation = next(v for v in sdk['controls'] if v['name'] == 'sdk-retry-enabled')
retry = next(v for v in mutation['observations'] if v['label'] == 'rejected-read')
record = {'status':'CORRECTED_SOURCE_CANDIDATE_REQUIRES_NEW_INDEPENDENT_REVIEW',
  'rejectedCandidate':'0e8bdfd7ffe0bc3cb3339df684570c7413a92c14',
  'independentRejection':'375b3fe029373ebc7af5a47eaa060ac49db95788','finding':'P2-1',
  'sourceCommit':manifest['sourceCommit'],'appTree':manifest['appTree'],'baselineCommit':manifest['baselineCommit'],
  'privateRoot':str(ROOT),'manifestSha256':sha((ROOT/'manifest.json').read_bytes()),
  'runtimeExecuted':False,'networkCalls':0,'sqlExecuted':False,'routeOrVitestImport':False,
  'compilerBuildFullSuite':False,'nestedDelegation':False,'admissionPresent':False,'stageCount':0,
  'oldPrivateEntriesUnchanged':len(old),'oldPrivateInventorySha256':sha(after),
  'oldAdmissionAbsent':True,'oldStageCount':0,
  'sdkControls':{'baselineDispatches':baseline['externalDispatches'],
    'rejectedReadDispatches':rejected['externalDispatches'],'http503Dispatches':http['externalDispatches'],
    'harmlessSurvivors':2,'namedFaultFailures':7,'restoration':'finally plus restored full checks',
    'sdkRetryMutant':{'observerAttempts':retry['state']['attempts'],'externalDispatches':retry['externalDispatches'],
      'secondaryObserverRefusal':True,'independentReplayBypass':False},
    'controlOutcomes':[{'name':v['name'],'verdict':v['verdict'],'assertion':v.get('assertion')} for v in sdk['controls']]},
  'privateEvidence':{**receipts,str(sdk_path.relative_to(ROOT)):sha(sdk_path.read_bytes()),
    'pure-controls-02.json':sha((ROOT/'pure-controls-02.json').read_bytes()),
    'checks/adapter-02/adapter-controls.json':sha((ROOT/'checks/adapter-02/adapter-controls.json').read_bytes()),
    'old-private-before.json':sha((ROOT/'old-private-before.json').read_bytes()),
    'old-private-after.json':sha(after)},
  'runtimeCodePins':manifest['packetFiles'],'correctionCodePins':manifest['correctionFiles'],
  'dependencySourcePins':manifest['dependencySourceBindings'],
  'blinds':['fresh independent source review','genuine installed 418 bootstrap','SQL validity/execution',
    'Vitest/route imports','native PostgREST errors/fallback/failed narrowed read','native route mutation kills',
    'native ACL restoration','actual artifact/report persistence','real Auth/Storage/browser/390px/PDF/hosted',
    'whole installation/scientific/human acceptance']}
(CORRECTION/'evidence.json').write_bytes(json_bytes(record))
write(ROOT/'SEALED_CANDIDATE.json',json_bytes(record))
print(json.dumps({'output':'SEALED_CANDIDATE.json','sha256':sha(json_bytes(record)),
  'manifestSha256':record['manifestSha256'],'oldEntriesUnchanged':len(old),'runtimeExecuted':False}))

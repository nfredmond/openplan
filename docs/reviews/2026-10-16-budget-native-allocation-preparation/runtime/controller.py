#!/usr/bin/python3
"""One root-admitted allocation only. Import performs no external operation."""
import json
import os
from pathlib import Path
import re
import sys
import time

import journal as j
import policy as p
import sql as s

HERE = Path(__file__).resolve().parent
REPO = Path('/home/nathaniel/.t3/worktrees/openplan/t3-fab3cf74')
MIGRATIONS = REPO/'openplan/supabase/migrations'
ROOT = Path('/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1')
PACKET = Path('/home/nathaniel/.t3/worktrees/openplan/t3-e4106cfb/docs/reviews/2026-10-16-budget-native-allocation-preparation')
OBSERVE = Path('/home/nathaniel/.local/state/openplan/budget-catalog-settings-correction-20261016/runtime-v2/stages/observe')
DECISION = Path('/home/nathaniel/.local/state/openplan/budget-native-observe-root-decision-20261016')
SCOPE = Path('/home/nathaniel/.local/state/openplan/budget-catalog-settings-correction-20261016/capture-v2/capture-attempt/original-scope.json')


def file_sha(path):
    return p.digest(path.read_bytes())


def check_file(path, pin):
    info = path.lstat()
    p.require(path.is_file() and not path.is_symlink(), 'source-regular')
    actual = {'sha256':file_sha(path),'bytes':info.st_size,'mode':info.st_mode & 0o777,
              'uid':info.st_uid,'gid':info.st_gid}
    for key,value in pin.items():
        if key == 'mode' and type(value) is str:
            value = int(value,8)
        p.same(value, actual.get(key), 'source-pin-'+key+':'+str(path))


def source_seal():
    capsule = json.loads((PACKET/'source-capsule.json').read_bytes(), object_pairs_hook=p.unique_object)
    for name,pin in capsule['references'].items():
        check_file(Path(name),pin)
    donor = json.loads(Path(capsule['donorCapsule']).read_bytes())
    for name,pin in donor['source'].items():
        check_file(REPO/name,pin)
    for name,pin in capsule['runtime'].items():
        check_file(PACKET/'runtime'/name,pin)
        check_file(HERE/name,pin)
    for name,pin in capsule['outer'].items():
        check_file(PACKET/name,pin)
        check_file(ROOT.parent/name,pin)
    for name,pin in capsule['bindings'].items():
        check_file(PACKET/name,pin)
        check_file(ROOT/name,pin)
    return file_sha(PACKET/'source-capsule.json')


def predecessor():
    complete = j.read(OBSERVE/'complete.json')
    terminal = j.read(OBSERVE/'manager-terminal.json')
    observation = j.read(OBSERVE/'observation.json')
    p.same('observe', complete.get('stage'), 'predecessor-stage')
    p.same('complete', complete.get('status'), 'predecessor-complete')
    p.same('terminal-success', terminal.get('status'), 'predecessor-manager-terminal')
    p.same(complete['invocation'], terminal.get('invocation'), 'predecessor-manager-invocation')
    p.same(True, observation.get('targetAbsent'), 'predecessor-absence-at-census')
    p.same_scope(j.read(SCOPE), observation['originalScope'], 'predecessor-full-original-scope')
    p.same(p.SCOPE_SHA, file_sha(SCOPE), 'original-scope-captured-sha')
    manifest = j.read(DECISION/'native-proof-manifest.json')
    p.same(103, manifest.get('count'), 'predecessor-proof-count')
    p.same(103, len(manifest['files']), 'predecessor-proof-file-count')
    for name,pin in manifest['files'].items():
        check_file(Path(name),pin)
    return observation


def ready(stage, now=None):
    p.same('allocate', stage, 'allocation-only-stage')
    j.private(ROOT,True)
    package = source_seal()
    plan = j.read(ROOT/'plan.json')
    contract = j.read(ROOT/'allocation-input.contract.json')
    p.same(p.SOURCE,plan.get('source'),'plan-source')
    p.same(p.APP,plan.get('app'),'plan-app')
    p.same(p.TARGET,plan.get('target'),'plan-target')
    p.same('UNALLOCATED_NOT_AVAILABLE_UNADMITTED',plan.get('proposalStatus'),'plan-status')
    p.same(422,len(plan['versions']),'plan-source-422')
    donor = json.loads(Path(plan['donorCapsule']).read_bytes())
    versions = [Path(name).name.split('_')[0] for name in sorted(donor['source'])
                if name.startswith('openplan/supabase/migrations/')]
    p.same(versions,plan['versions'],'plan-exact-source-versions')
    p.same(file_sha(HERE/'sql.py'),contract.get('sqlSourceSHA256'),'contract-exact-sql')
    p.same('ACTUAL_POSITIVE_CREATE_ACK_OID_ONLY',contract.get('targetOIDSlot'),'contract-typed-oid-slot')
    parent = predecessor()
    for folder in ('admissions','reviews','windows','publications','stages'):
        j.private(ROOT/folder,True)
    admission = j.read(ROOT/'admissions/allocate.json')
    p.admission(admission,stage,package,file_sha(ROOT/'plan.json'),file_sha(OBSERVE/'complete.json'),
                int(time.time()) if now is None else now)
    p.same(file_sha(ROOT/'allocation-input.contract.json'), admission['inputSHA256'], 'admitted-input-contract')
    p.same(file_sha(DECISION/'acceptance.json'),admission.get('observeAcceptanceSHA256'),'admitted-actual-observe-acceptance')
    p.same(file_sha(DECISION/'native-proof-manifest.json'),admission.get('observeProofSHA256'),'admitted-observe-proof')
    for folder,suffix,key in [('reviews','.md','reviewSHA256'),('windows','.json','windowSHA256'),('publications','.json','publicationSHA256')]:
        path = ROOT/folder/('allocate'+suffix)
        j.private(path)
        p.same(admission[key],file_sha(path),'actual-root-record-'+key)
    for folder in ('windows','publications'):
        row = j.read(ROOT/folder/'allocate.json')
        for key in ('stage','source','app','target','exclusive','nativeOperationGranted','notBefore','notAfter',
                    'inputSHA256','packageSHA256','planSHA256','predecessorSHA256','uid','unitName'):
            p.same(admission[key],row.get(key),'root-record-join-'+key)
    p.same(os.getuid(),admission['uid'],'admission-local-uid')
    p.same(p.ALLOCATE_UNIT,admission.get('unitName'),'admission-one-unit')
    p.same(p.CATALOG,admission.get('catalogIdentity'),'admission-exact-maintenance-identity')
    p.same(p.SCOPE_SHA,admission.get('originalScopeSHA256'),'admission-full-scope-sha')
    p.same('PROSPECTIVE_LIBC_C_TEMPLATE0_V1',admission.get('oracle'),'admission-selected-oracle')
    return plan,admission,parent


class Controller:
    def __init__(self,plan,admission,parent,path):
        self.plan,self.a,self.parent,self.path = plan,admission,parent,path
        self.t = j.Transport(path)
        self.scope = j.read(SCOPE)
        self.actual_oid = None
        self.returned_oid = None

    def inspect(self):
        template = '{"Id":{{json .Id}},"Image":{{json .Image}},"Name":{{json .Name}},"Project":{{json (index .Config.Labels "com.supabase.cli.project")}},"NetworkID":{{json (index .NetworkSettings.Networks "'+p.NETWORK+'" ).NetworkID}},"Running":{{json .State.Running}},"Paused":{{json .State.Paused}},"Restarting":{{json .State.Restarting}}}'
        row = p.envelopes(self.t.run(['/usr/bin/docker','inspect','--format',template,p.CONTAINER],limit=65536),1)[0]
        p.container(row)

    def phase(self,name,payload,database,count):
        # Store the final exact dynamic payload, hash and positive OID before Popen.
        j.write(self.path/(name+'-input.sql'),payload)
        j.record(self.path/(name+'-input.json'),{'phase':name,'database':database,
            'inputSHA256':p.digest(payload),'bytes':len(payload),'targetOid':self.actual_oid,
            'oidAuthority':'ACTUAL_VALIDATED_ACK_ONLY' if self.actual_oid is not None else 'NO_TARGET_OID',
            'retry':'FORBIDDEN'})
        self.inspect()
        raw = self.t.run(p.argv('sql',database),payload,timeout=90,limit=1048576)
        values = p.envelopes(raw,count)
        j.record(self.path/(name+'-response.json'),{'values':values,'request':self.t.last_path.name,
            'custody':j.request_custody(self.t.last_path),'inputSHA256':p.digest(payload)})
        return values

    def catalog_row(self,row,phase,extra=()):
        p.fields(row,('phase','identity','profile','scope','names')+tuple(extra),'catalog-phase-fields')
        p.same(phase,row['phase'],'catalog-phase-name')
        p.identity(row['identity'],p.CATALOG,'postgres')
        p.profile(row['profile'])
        p.same_scope(self.scope,row['scope'],'protected-complete-original-scope')
        p.names(row['names'],self.scope,after=phase=='after')

    def run(self):
        source_seal()
        self.t.run(['/usr/bin/git','-C',str(REPO),'merge-base','--is-ancestor',p.SOURCE,'HEAD'],limit=4096)
        value = self.t.run(['/usr/bin/git','-C',str(REPO),'rev-parse','HEAD:openplan'],limit=4096).decode().strip()
        p.same(p.APP,value,'actual-git-binding')
        self.t.run(['/usr/bin/git','-C',str(REPO),'diff','--quiet','HEAD','--','openplan'],limit=4096)
        self.inspect()
        j.credential_absence(self.t)
        before = self.phase('before',s.before(p.CATALOG),'postgres',1)[0]
        self.catalog_row(before,'before')
        p.same_scope(self.parent['originalScope'],before['scope'],'allocation-observed-full-scope')
        pre,ack = self.phase('create',s.create(p.CATALOG,before),'postgres',2)
        candidate = ack.get('properties',{}).get('oid') if type(ack) is dict and type(ack.get('properties')) is dict else None
        if type(candidate) is int and 0 < candidate <= 4294967295:
            self.returned_oid = candidate  # Evidence only; never target argv authority.
        self.actual_oid = p.acknowledgement(pre,ack,before)
        j.record(self.path/'create-ack.json',{'oid':self.actual_oid,'before':pre,'after':ack,
            'responseSHA256':file_sha(self.path/'create-response.json'),
            'managerAckSHA256':file_sha(self.path/'manager-ack.json'),'retry':'FORBIDDEN'})
        target = self.phase('target',s.target(self.actual_oid),p.TARGET,1)[0]
        p.fields(target,('phase','identity','properties','inventory','pgCatalogOid'),'target-envelope-fields')
        p.same('target',target['phase'],'target-phase')
        p.identity(target['identity'],dict(p.CATALOG,oid=self.actual_oid),p.TARGET)
        p.require(target['identity']['pid'] != ack['identity']['pid'],'independent-target-readback-backend')
        p.properties(target['properties'],self.actual_oid,before['profile'])
        p.same(ack['properties'],target['properties'],'ack-target-properties-exact')
        p.inventory(target['inventory'],before['profile'],target['pgCatalogOid'])
        after = self.phase('after',s.after(p.CATALOG),'postgres',1)[0]
        self.catalog_row(after,'after',('properties',))
        p.same(before['profile'],after['profile'],'final-complete-profile')
        p.properties(after['properties'],self.actual_oid,before['profile'])
        p.same(target['properties'],after['properties'],'target-final-properties-exact')
        p.same(14,self.t.index,'allocation-fourteen-requests')
        j.verify_manager_ack(self.path,p.ALLOCATE_UNIT,self.a['managerEntry'],300)
        p.same(self.a['packageSHA256'],source_seal(),'final-source-exact')
        j.record(self.path/'target.json',target)
        j.record(self.path/'complete.json',{'stage':'allocate','status':'complete','source':p.SOURCE,'app':p.APP,
            'target':p.TARGET,'targetOid':self.actual_oid,'invocation':self.a['invocation'],
            'entry':self.a['managerEntry'],'managerAckSHA256':file_sha(self.path/'manager-ack.json'),
            'createAckSHA256':file_sha(self.path/'create-ack.json'),'targetSHA256':file_sha(self.path/'target.json'),
            'admissionSHA256':file_sha(ROOT/'admissions/allocate.json'),'originalScopeSHA256':p.SCOPE_SHA,
            'claim':'Allocation and declared empty inventory only; no restore, caller or whole-installation proof.',
            'successorGranted':False})


def main():
    os.umask(0o077)
    p.same(['--run','allocate'],sys.argv[1:],'fixed-allocation-entry')
    plan,admission,parent = ready('allocate')
    invocation = os.environ.get('INVOCATION_ID','')
    p.require(re.fullmatch('[a-f0-9]{32}',invocation) is not None,'actual-manager-invocation')
    entry = j.self_identity()
    p.resource(entry['resources'])
    p.same(os.getuid(),admission['uid'],'actual-entry-uid')
    admission = dict(admission,invocation=invocation)
    path = j.begin(ROOT/'stages','allocate',{'stage':'allocate','target':p.TARGET,'admission':admission,
        'admissionSHA256':file_sha(ROOT/'admissions/allocate.json'),'packageSHA256':source_seal(),
        'uid':os.getuid(),'controllerPID':os.getpid(),'resources':entry['resources'],
        'retry':'FORBIDDEN','unknownOutcome':'FENCE_NAME_AND_ANY_KNOWN_OID_NO_SUCCESSOR'})
    controller = Controller(plan,admission,parent,path)
    try:
        bound = j.manager_ack(controller.t,path,p.ALLOCATE_UNIT,admission['uid'],300)
        p.same(entry,bound,'manager-entry-stable')
        p.same(invocation,bound['invocation'],'manager-real-invocation')
        admission['managerEntry'] = bound
        controller.run()
    except BaseException as error:
        j.record(path/'failure.json',{'errorType':type(error).__name__,'status':'FENCED_NO_REPLAY',
            'target':p.TARGET,'knownTargetOid':controller.actual_oid,'candidateReturnedOid':controller.returned_oid,
            'candidateAuthority':False,'backendDeath':'UNASSESSED',
            'createOutcome':'UNKNOWN_OR_REFUSED_INSPECT_RAW_RECEIPTS','successorGranted':False})
        raise


if __name__ == '__main__':
    try:
        main()
    except BaseException:
        print('REFUSED: preserve attempt and known name/OID; no replay',file=sys.stderr)
        raise SystemExit(1)

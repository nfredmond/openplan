#!/usr/bin/python3
"""Emit new r4 review bindings and SQL artifacts. Never dispatch native work."""
import hashlib
import json
import os
from pathlib import Path
import sys

REPO=Path('/home/nathaniel/.t3/worktrees/openplan/t3-ac91cc52')
SOURCE=REPO/'docs/reviews/2026-10-16-a0-usage-limit-native-wrapper'
ROOT=Path('/home/nathaniel/.local/state/openplan/a0-usage-limit-native-wrapper-20261016-r4')
OLD=Path('/home/nathaniel/.local/state/openplan/a0-usage-limit-native-wrapper-20261016')
REVIEW=Path('/home/nathaniel/.t3/worktrees/openplan/t3-73218528/docs/reviews/2026-10-16-a0-native-wrapper-r3-independent')
REVIEW_PRIVATE=Path('/home/nathaniel/.local/state/openplan/a0-native-wrapper-r3-independent-20261016')
RUNTIME=['controller.py','cases.py','fixture.py','journal.py','policy.py','run_stage.sh',
         'sql/assertions.sql','sql/post_rollback.sql','sql/shadows.sql']


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write(path,value):
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    with path.open('x') as stream:
        json.dump(value,stream,indent=2);stream.write('\n')
    path.chmod(0o600)


def inventory(root):
    result={}
    for path in [root,*sorted(root.rglob('*'))]:
        assert not path.is_symlink(),str(path)
        value={'kind':'directory' if path.is_dir() else 'file','mode':oct(path.stat().st_mode&0o777)}
        if path.is_file():value.update(bytes=path.stat().st_size,sha256=sha(path))
        result[str(path.relative_to(root))]=value
    return result


def bindings(destination,subject):
    destination.mkdir(mode=0o700,parents=True,exist_ok=True)
    pins=json.loads((OLD.parent/(OLD.name+'-r3')/'bindings/source-pins.json').read_text())
    pins.update(wrapperBaseCommit='53e17b03b48e07a564346487adb55aadd93c2632',
                findingsReviewCommit='7468c58b8c84c860dbaf3a484d7c7e274a480e48',
                correctionSeedCommit='9c9c755b7c5b0ed7af94c950b3a7fd602583a993')
    for name in ['REVIEW.md','evidence-pins.json']:
        pins['files'][str(REVIEW/name)]=sha(REVIEW/name)
    review=json.loads((REVIEW/'evidence-pins.json').read_text())
    for name,expected in review['selectedPrivateEvidence'].items():
        assert sha(REVIEW_PRIVATE/name)==expected,name
        pins['files'][str(REVIEW_PRIVATE/name)]=expected
    for label in ['r3-failure', 'parent-failure', 'native-diagnostic', 'root-diagnostic-report']:
        protected=Path(json.loads((ROOT/'protected-roots.json').read_text())[label])
        for name,value in json.loads((ROOT/(label+'-before.json')).read_text()).items():
            if value['kind']=='file':pins['files'][str(protected/name)]=value['sha256']
    seed=REPO/'docs/reviews/2026-10-16-a0-native-oid-correction/STATUS.md'
    pins['files'][str(seed)]=sha(seed)
    write(destination/'source-pins.json',pins)
    write(destination/'preceding-helper-pins.json',json.loads((SOURCE/'preceding-helper-pins.json').read_text()))
    sys.path.insert(0,str(subject))
    import controller,cases
    plan=json.loads((ROOT/'plan.json').read_text())
    write(destination/'inventory.json',{'stages':controller.STAGES,'cases':cases.CASES,'nativeMutations':cases.MUTATIONS,
          'races':controller.RACES,'nativeStagesExecuted':0,'rootAloneAdmitsAllocatesExecutes':True})
    write(destination/'proposed-target.json',{'database':plan['database'],'allocated':False,'planSHA256':sha(ROOT/'plan.json')})
    example=json.loads((SOURCE/'admission.example.json').read_text())
    example['notice']='PREPARED R4 PLACEHOLDER. NEW independent review and root admission required. Nulls are not usable admission.'
    write(destination/'admission.example.json',example)
    package={'files':{name:sha(subject/name) for name in RUNTIME},
             'bindings':{p.name:sha(p) for p in sorted(destination.glob('*.json'))},
             'wrapperBaseCommit':pins['wrapperBaseCommit'],'findingsReviewCommit':pins['findingsReviewCommit'],
             'correctionSeedCommit':pins['correctionSeedCommit'],
             'newAdmissionReview':'MISSING: obtain NEW independent review of the corrected candidate'}
    write(destination/'package-pins.json',package)


def emit_sql(destination,subject):
    destination.mkdir(mode=0o700,parents=True,exist_ok=True)
    sys.path.insert(0,str(subject))
    import controller,cases,fixture
    plan=json.loads((ROOT/'plan.json').read_text())
    files={}
    def emit(name,text):
        path=destination/name
        with path.open('x') as stream:
            stream.write('-- PREPARATION ONLY. Controller prepends actual root-admitted native identity.\n'+text+'\n')
        path.chmod(0o600);files[name]={'bytes':path.stat().st_size,'sha256':sha(path)}
    emit('fixture.sql','BEGIN; '+controller.BOUNDS+' SET LOCAL ROLE postgres;\n'+fixture.seed(plan)+'\nCOMMIT;')
    for name in cases.CASES:
        text='BEGIN; '+controller.BOUNDS+'\n'
        if name=='shadow':text+=(subject/'sql/shadows.sql').read_text()+'\n'
        text+='SET LOCAL ROLE service_role;\n'+(subject/'sql/assertions.sql').read_text()+'\n'+cases.body(name,plan)+'\nROLLBACK;\n'+(subject/'sql/post_rollback.sql').read_text()
        emit('case-'+name+'.sql',text)
    for name in cases.MUTATIONS:
        text=cases.mutation_sql(name,(REPO/controller.SQL18).read_text())
        emit('mutation-'+name+'.sql','BEGIN; '+controller.BOUNDS+' SET LOCAL ROLE postgres;\n'+text+'\n-- Controller adds named assertion and restoration checks.\nROLLBACK;')
    write(destination/'pins.json',{'files':files,'planSHA256':sha(ROOT/'plan.json'),
          'parsedByPostgres':False,'executed':False,'authority':'Controller builds actual admitted inputs; artifacts grant no admission.'})


def initialize():
    import secrets, uuid
    roots={
        'original':str(OLD), 'r2':str(OLD.parent/(OLD.name+'-r2')),
        'r3':str(OLD.parent/(OLD.name+'-r3')),
        'original-review':str(OLD.parent/'a0-usage-limit-native-wrapper-independent-20261016'),
        'r2-review':str(OLD.parent/'a0-native-wrapper-r2-independent-20261016'),
        'r3-review':str(REVIEW_PRIVATE),
        'r3-failure':str(OLD.parent/(OLD.name+'-r3')/'stages/observe'),
        'parent-failure':str(OLD.parent/'a0-native-wrapper-parent-operation-20261016/observe'),
        'native-diagnostic':str(OLD.parent/'a0-native-oid-readonly-diagnostic-20261016'),
        'root-diagnostic-report':str(Path('/home/nathaniel/.local/state/openplan/a0-native-oid-correction-20261016/docs/reviews/2026-10-16-a0-native-oid-correction')),
    }
    write(ROOT/'protected-roots.json',roots)
    for name,path in roots.items():write(ROOT/(name+'-before.json'),inventory(Path(path)))
    plan=json.loads((Path(roots['r3'])/'plan.json').read_text())
    plan['database']='openplan_a0_limit_'+secrets.token_hex(12)
    plan['fixture']={name:str(uuid.uuid4()) for name in plan['fixture']}
    plan['tokenHash']=hashlib.sha256(secrets.token_bytes(32)).hexdigest()
    write(ROOT/'plan.json',plan)
    write(ROOT/'assignment.json',{'assignedCheckout':str(REPO),'branch':'t3/a0-native-oid-r4-preparation',
        'initialCommit':'05dd3e8da4a4572437f06e771b0a2477873e681f',
        'ancestryVerifiedBeforeLocalFF':True,'localFFSeed':'9c9c755b7c5b0ed7af94c950b3a7fd602583a993',
        'r4RootAbsentAtAssignment':True,'nativeStagesAdmitted':0})


def main():
    os.umask(0o077)
    assert not (ROOT/'admissions').exists() and not (ROOT/'stages').exists()
    initialize()
    for name,root in json.loads((ROOT/'protected-roots.json').read_text()).items():
        assert inventory(Path(root))==json.loads((ROOT/(name+'-before.json')).read_text()),name+' private root changed'
    templates=ROOT/'templates';templates.mkdir(mode=0o700)
    for name in RUNTIME:
        target=templates/name;target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        with target.open('xb') as stream:stream.write((SOURCE/name).read_bytes())
        target.chmod(0o700 if name=='run_stage.sh' else 0o600)
    bindings(ROOT/'bindings',templates)
    emit_sql(ROOT/'prepared-sql',templates)
    print('Prepared r4 bindings and 56 SQL artifacts. No native transport.')


if __name__=='__main__':main()

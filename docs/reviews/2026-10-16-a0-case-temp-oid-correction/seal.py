#!/usr/bin/python3
"""Seal finished preparation evidence after every TEST unit has terminated."""
import json
import os
from pathlib import Path

import prepare


def emit(path,value):
    data=(json.dumps(value,indent=2)+'\n').encode()
    if path.exists():
        assert path.read_bytes()==data,'seal-continuation-existing-bytes-differ:'+str(path)
        return
    prepare.write(path,value)


def main():
    os.umask(0o077)
    root=prepare.ROOT;public=Path(__file__).parent
    assert not (root/'admissions').exists() and not (root/'stages').exists()
    # This is metadata collection after terminal units, not a test campaign.
    for mode in ['direction','prepare','controls','oid','uid','case02','final']:
        assert json.loads((root/('test-unit-'+mode)/'exit.json').read_text())['exitCode']==0
        assert json.loads((root/(mode+'-exit.json')).read_text())['exitCode']==0
    for label,path in json.loads((root/'protected-roots.json').read_text()).items():
        assert prepare.inventory(Path(path))==json.loads((root/(label+'-before.json')).read_text()),label
    helpers=root/'preparation-helpers-final';helpers.mkdir(mode=0o700)
    for path in sorted(public.glob('*.py')):
        with (helpers/path.name).open('xb') as stream:stream.write(path.read_bytes())
    final=json.loads((root/'final-trial-01/result.json').read_text())
    for name in ['source-pins.json','package-pins.json','preceding-helper-pins.json','inventory.json','proposed-target.json','admission.example.json']:
        emit(public/name,json.loads((root/'bindings'/name).read_text()))
    emit(public/'prepared-sql-pins.json',json.loads((root/'prepared-sql/pins.json').read_text()))
    emit(public/'preservation.json',final['preservation'])
    emit(public/'checks.json',final)
    units={}
    for mode in ['prepare','direction','case','case02','controls','oid','uid','final']:
        units[mode]={'terminal':json.loads((root/('test-unit-'+mode)/'exit.json').read_text()),
            'parent':json.loads((root/(mode+'-parent.json')).read_text()),
            'unitStreamSHA256':prepare.sha(root/('test-unit-'+mode)/'stderr.log')}
    emit(public/'test-units.json',{'units':units,'successfulUnits':7,'retainedFailedUnits':1,
        'flockReleased':'All R5 units terminal. Root confirms no compiler-lock holder and transfers next window to Money.',
        'furtherLockTakingChecks':False})
    emit(public/'controls.json',{
        'case':json.loads((root/'case-controls-result.json').read_text()),
        'caseScenarios':json.loads((root/'case-controls-trial-02/baseline/state/result.json').read_text()),
        'composition':json.loads((root/'controls-trial-01/result.json').read_text()),
        'oid':json.loads((root/'oid-controls-trial-01/result.json').read_text()),
        'uid':json.loads((root/'uid-campaign/result.json').read_text()),
        'managerFailure':json.loads((root/'manager-failure/result.json').read_text()),
        'inventory':json.loads((root/'final-trial-01/inventory-controls.json').read_text()),
        'runner':json.loads((root/'final-trial-01/runner-controls.json').read_text())})
    manifest={}
    for path in sorted(root.rglob('*')):
        assert not path.is_symlink(),str(path)
        if path.is_file():
            assert path.stat().st_mode&0o777 in [0o600,0o700],str(path)
            manifest[str(path.relative_to(root))]={'sha256':prepare.sha(path),'bytes':path.stat().st_size,'mode':oct(path.stat().st_mode&0o777)}
        else:assert path.stat().st_mode&0o777==0o700,str(path)
    emit(root/'preparation-private-pins.json',manifest)
    selected=['plan.json','bindings/package-pins.json','bindings/source-pins.json','prepared-sql/pins.json',
        'controls-trial-01/result.json','oid-controls-trial-01/result.json','uid-campaign/result.json',
        'manager-failure/result.json','final-trial-01/result.json','case-exit.json','case-controls-failed01-driver.py','case-controls-result.json','case-controls-trial-02/baseline/state/result.json',
        *[mode+'-exit.json' for mode in ['direction','prepare','controls','oid','uid','case02','final']]]
    emit(public/'evidence-pins.json',{
        'privateRoot':str(root),'privateManifest':{'path':'preparation-private-pins.json',
            'sha256':prepare.sha(root/'preparation-private-pins.json'),'entries':len(manifest)},
        'public':{str(p.relative_to(public)):{'sha256':prepare.sha(p),'bytes':p.stat().st_size} for p in sorted(public.rglob('*')) if p.is_file()},
        'selectedPrivateEvidence':{name:prepare.sha(root/name) for name in selected},
        'runtimePackageSHA256':final['packageSHA256'],'planSHA256':final['planSHA256'],
        'sourceSeedCommit':'9c9c755b7c5b0ed7af94c950b3a7fd602583a993',
        'responseBaseCommit':'e71352b8c4d8befcb5ec370ce6130db4e76879c5',
        'findingsReviewCommit':'6c12e7efc7c5682d551f6d845c55a7ce23f4f4f8',
        'reviewPrerequisite':'NEW independent exact-candidate review required',
        'nativeStagesAdmitted':0,'wrapperAcceptance':False,
        'retainedSealFailure':'seal-permission-normalization.json; own new metadata only; no runtime/test rerun'})
    print(json.dumps({'privateFilesPinned':len(manifest),'packageSHA256':final['packageSHA256'],
        'planSHA256':final['planSHA256'],'nativeStagesAdmitted':0}))


if __name__=='__main__':main()

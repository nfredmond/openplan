#!/usr/bin/env python3
"""Small pure controls. They do not exercise PostgREST, SQL or route imports."""
import ast
import copy
import json
from pathlib import Path
from controller import PROTECTED, PGRST_IMAGE, validate
from prepare import APP_TREE, BASE, PACKET, PG_IMAGE, PRIVATE, SOURCE, fixture_sql, mutate, sha, write, json_bytes


def main():
    findings = []
    digest = '1'*64
    admission = {'schema':'openplan.pending-schema-native-admission.v2','parentAuthorized':True,
      'expiresEpoch':200,'manifestSha256':digest,'sourceCommit':SOURCE,'appTree':APP_TREE,
      'baselineCommit':BASE,'independentReviewCommit':'2'*40,
      'target':{'pgContainerId':'3'*64,'pgrstContainerId':'4'*64,'pgImage':PG_IMAGE,
        'pgrstImage':PGRST_IMAGE,'pgrstVersion':'14.15','database':'openplan_pr330_pending_schema_123456abcdef',
        'oid':12345,'systemIdentifier':'1234567890','restPort':31999},
      'capacity':{'postgresMemoryBytes':1073741824,'postgresSwapBytes':0,'postgresCpu':0.5,
        'postgrestMemoryBytes':536870912,'postgrestSwapBytes':0,'postgrestCpu':0.5,
        'runnerHeapBytes':1073741824,'exclusive':True},
      'bootstrap':{'method':'official-cached-platform-plus-418','receiptSha256':digest,
        'platformInventorySha256':digest,'migrationHistorySha256':digest,'staticSourcesSha256':digest,
        'reviewed':True,'copiedProtectedData':False,'ran419Or420':False}}
    config = {'pgDatabase':admission['target']['database'],'pgHost':'127.0.0.1','pgUser':'supabase_admin',
      'pgPort':31998,'supabaseUrl':'http://127.0.0.1:31999','anonKey':'synthetic-pure-control',
      'actorJwt':'synthetic-pure-control','serviceJwt':'synthetic-pure-control'}
    manifest = {'pgImage':PG_IMAGE,'bootstrapReceiptRequired':True}
    validate(admission,config,manifest,digest,now=100)
    harmless = copy.deepcopy(admission)
    harmless['comment'] = 'Pure harmless comment changes no admission facts.'
    validate(harmless,config,manifest,digest,now=100)
    findings.append({'control':'harmless admission comment','verdict':'SURVIVED'})
    faults = [
      ('authorization absent',('parentAuthorized',),False,'Parent runtime authorization missing'),
      ('r1 admission',('schema',),'openplan.pending-schema-native-admission.v1','Admission schema differs'),
      ('expired',('expiresEpoch',),99,'Admission expired'),
      ('wrong app',('appTree',),'0'*40,'Candidate binding differs'),
      ('protected cluster',('target','pgContainerId'),PROTECTED,'Protected cluster refused'),
      ('wrong image',('target','pgImage'),'sha256:'+'0'*64,'Image pin differs'),
      ('protected OID',('target','oid'),6056500,'Protected or absent OID'),
      ('missing bootstrap review',('bootstrap','reviewed'),False,'Bootstrap review missing'),
      ('copied protected data',('bootstrap','copiedProtectedData'),True,'Protected data copying refused'),
      ('419 downgrade',('bootstrap','ran419Or420'),True,'419/420 downgrade refused'),
      ('memory cap absent',('capacity',),{},'Capacity admission differs'),
      ('failed review',('independentReviewCommit',),'375b3fe029373ebc7af5a47eaa060ac49db95788','Failed or self-reviewed r1 candidate cannot admit r2'),
    ]
    for name,keys,value,reason in faults:
        broken = copy.deepcopy(admission)
        obj = broken
        for key in keys[:-1]: obj = obj[key]
        obj[keys[-1]] = value
        try: validate(broken,config,manifest,digest,now=100)
        except RuntimeError as error:
            assert str(error) == reason,(name,str(error))
            findings.append({'control':name,'verdict':'REFUSED','reason':reason})
        else: raise AssertionError('Guard survived fault: '+name)
    external = config | {'supabaseUrl':'http://example.invalid:31999'}
    try: validate(admission,external,manifest,digest,now=100)
    except RuntimeError as error:
        assert str(error) == 'REST target differs'
        findings.append({'control':'external transport','verdict':'REFUSED','reason':str(error)})
    else: raise AssertionError('External REST accepted')
    # Check this checker actually detects a removed guard without calling execute().
    original = (PACKET/'controller.py').read_text()
    changed = original.replace("require(target.get('pgContainerId') != PROTECTED, 'Protected cluster refused')",'pass # removed protected-cluster guard')
    assert changed != original
    namespace = {'__name__':'pure_mutant'}
    exec(compile(changed,'<private-pure-controller-mutant>','exec'),namespace)
    broken = copy.deepcopy(admission)
    broken['target']['pgContainerId'] = PROTECTED
    namespace['validate'](broken,config,manifest,digest,now=100)
    findings.append({'control':'removed protected cluster guard','verdict':'DETECTED_GUARD_SURVIVOR',
      'meaning':'the protected-cluster rejection check fails with this guard removed'})
    for label,line,keys,value,reason in [
      ('r2 schema',"require(admission.get('schema') == 'openplan.pending-schema-native-admission.v2', 'Admission schema differs')",
       ['schema'],'openplan.pending-schema-native-admission.v1','Admission schema differs'),
      ('failed r1 review',"require(admission['independentReviewCommit'] not in ['375b3fe029373ebc7af5a47eaa060ac49db95788',\n      '0e8bdfd7ffe0bc3cb3339df684570c7413a92c14'],'Failed or self-reviewed r1 candidate cannot admit r2')",
       ['independentReviewCommit'],'375b3fe029373ebc7af5a47eaa060ac49db95788','Failed or self-reviewed r1 candidate cannot admit r2'),
    ]:
        changed = original.replace(line,'pass # pure fault: guard removed')
        assert changed != original,label
        namespace = {'__name__':'pure_guard_mutant'}
        broken = copy.deepcopy(admission)
        broken[keys[0]] = value
        try:
            exec(compile(changed,'<pure-guard-mutant>','exec'),namespace)
            namespace['validate'](broken,config,manifest,digest,now=100)
            findings.append({'control':'removed '+label+' guard','verdict':'DETECTED_GUARD_SURVIVOR','expectedRejection':reason})
        finally:
            try: validate(broken,config,manifest,digest,now=100)
            except RuntimeError as error: assert str(error) == reason
            else: raise AssertionError('Restored '+label+' guard failed')
            assert (PACKET/'controller.py').read_text() == original
    fixture = json.loads((PRIVATE/'fixture.json').read_text())
    sql = fixture_sql(fixture)
    assert sql == (PRIVATE/'sql/fixtures.sql').read_text()
    assert 'estimated_cost_recorded_at' in sql
    assert 'CREATE ROLE' not in sql and 'CREATE FUNCTION' not in sql
    assert 'TRUNCATE' not in sql and 'DELETE' not in sql
    assert sql.count("'project_geography'") == 6 and sql.count("'project_overview'") == 6
    source = (PRIVATE/'candidate/original.ts').read_text()
    assert mutate(source,'harmless').endswith(source)
    assert mutate(source,'disabled').count('if (true) break; // disable recognized fallback') == 1
    assert 'updated_at, native_transport_unknown_column, place_source' in mutate(source,'unrelated')
    for path in PACKET.glob('*.py'): ast.parse(path.read_text(),filename=str(path))
    for path in PRIVATE.rglob('*'):
        if path.is_symlink(): continue
        assert path.stat().st_mode & 0o777 == (0o700 if path.is_dir() else 0o600),str(path)
    findings.append({'control':'restored original bytes','verdict':'MATCH','sha256':sha(source.encode())})
    report = {'scope':'pure preparation checks only','controls':findings,'runtimeExecuted':False,
      'blinds':['native SQL parsing and execution','route/module import','actual permission error',
        'runtime source mutation kill','Auth','Storage','browser','whole installation']}
    number = 1
    while (PRIVATE/f'pure-controls-{number:02d}.json').exists(): number += 1
    write(PRIVATE/f'pure-controls-{number:02d}.json',json_bytes(report))
    print(json.dumps({'pureControls':len(findings),'runtimeExecuted':False,'receiptSha256':sha(json_bytes(report))}))


if __name__ == '__main__':
    main()

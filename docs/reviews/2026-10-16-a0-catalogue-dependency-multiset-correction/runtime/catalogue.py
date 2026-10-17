"""One held read-only catalogue entrypoint. No seed/RLS/provider selector exists."""
import json
import os
from pathlib import Path
import re
import sys
import time
import catalogue_policy as p
import catalogue_transport as j

HERE=Path(__file__).resolve().parent
ROOT=p.ROOT
AUDIT_SHA='9cf510784a241c47c744686a5d0833d3d5ba4f8c2ad435ff5b64cb7147a74cfc'
MAP_SHA='5cbab573022aacd137848e6149bd2804a4e44fa1ad3ee3eba1b7f2d1d27411e8'
RAW_MAP_SHA='2298b93c21f645780879875df6fd2d9a089e0465afba61b1500163794ffa0ffc'
COMPLETE_SHA='deb28617e0003958c5ec169f9fac998bc27a580000fe5b727f3b3d708f866fe3'
MANAGER_SHA='37da148fc3be1230c95a31be4a62517c05d69c3084dfad1df81caf879139b00c'
ADMISSION_SHA='720717f0801cee7aa54fb94e8fca20ad24c576a12df0b50f7cf024b2fc6222db'
SCOPE_SHA='450162489323f8e76e68614e7411001098892984e38d265ae6f2ed2e03bc7371'
SCOPE_QUERY_SHA='9e48b2c25b85c313681d3e93df470a9e7840f2b7bcf931686a714595a2d4eb23'
STAGE=p.PREDECESSOR/'stages/apply18'


def read(path):return p.loads(Path(path).read_bytes())


def pinned(path,descriptor):
    path=Path(path);info=path.lstat()
    p.require(path.is_file() and not path.is_symlink() and info.st_uid==os.getuid(),'external-file-custody')
    raw=path.read_bytes()
    p.same(descriptor['sha256'],p.digest(raw),'external-byte-pin')
    p.same(descriptor['bytes'],len(raw),'external-byte-length')
    for key,actual in [('mode',info.st_mode&0o777),('uid',info.st_uid),('gid',info.st_gid)]:
        if key in descriptor:p.same(descriptor[key],actual,'external-'+key)
    return raw


def authority(bindings):
    for name,descriptor in bindings['external'].items():pinned(name,descriptor)
    for path,expected in [(p.DECISION/'retained-audit-result.json',AUDIT_SHA),(p.DECISION/'actual-post18-map.json',MAP_SHA),
        (STAGE/'controller/request-025/stdout.bin',RAW_MAP_SHA),(STAGE/'complete.json',COMPLETE_SHA),
        (STAGE/'manager-terminal.json',MANAGER_SHA),(p.PREDECESSOR/'admissions/apply18.json',ADMISSION_SHA)]:
        p.same(expected,p.digest(pinned(path,bindings['external'][str(path)])),'accepted18-authority-pin')
    audit=read(p.DECISION/'retained-audit-result.json')
    for name,descriptor in audit['inputs'].items():
        # The source SQL uses its separately pinned original UTF8 copy. All other
        # actual receipt bytes stay external, with no rewritten stage identity.
        if name==bindings['originalSourceSQL18']:continue
        p.equal(descriptor,{k:bindings['external'][name][k] for k in descriptor},'actual18-audit-input-binding')
    p.same('accepted-narrow-native18',audit['status'],'actual18-root-acceptance')
    p.same('one start-job identity event, not work completion',audit['journalIdentityTier'],'actual18-start-identity-tier')
    derived=read(p.DECISION/'actual-post18-map.json')
    p.same(str(STAGE/'controller/request-025'),derived['sourceRequest'],'post18-source-request')
    p.same(RAW_MAP_SHA,derived['sourceStdoutSHA256'],'post18-raw-provenance')
    p.equal(read(STAGE/'controller/request-025/stdout.bin'),derived['snapshot'],'post18-derived-full-map')
    p.full_map(derived['snapshot'],derived['snapshot'])
    history=read(STAGE/'history.json')
    p.same(421,history['count'],'accepted421-count');p.same('20261017000018',history['latest'],'accepted421-latest')
    p.same('06aeada820d5094f986d8989f160a2bc',history['digest'],'accepted421-digest')
    definitions=read(STAGE/'controller/request-027/stdout.bin')
    p.equal(read(STAGE/'definitions.json'),definitions,'accepted027-saved')
    raw=Path(bindings['sourceSQL18']).read_bytes()
    p.same('655e625878b3e62f332a7f17d6e126879813cc2bf881ca745593978d8eed6559',p.digest(raw),'source18-bytehash')
    p.same(9284,len(raw),'source18-byte-length')
    scope=read(ROOT.with_name('a0-post18-catalogue-namespace-correction-20261016')/'protected-scope-query-design.json')
    p.same(SCOPE_QUERY_SHA,p.digest(scope['proposedQuery'].encode()),'scope-source-query')
    p.same(SCOPE_SHA,scope['expectedScopeSHA256'],'scope-original-oracle')
    source_scope=(STAGE/'controller/request-011/stdout.bin').read_bytes()
    p.require(source_scope.endswith(b'\n') and not source_scope.endswith(b'\n\n'),'scope-one-final-lf')
    p.same(SCOPE_SHA,p.digest(source_scope[:-1]),'scope-original-bytes')
    return {'map':derived['snapshot'],'history':history,'definitions':definitions,
        'exact':read(STAGE/'exact-history.json'),'source':raw,'scopeQuery':scope['proposedQuery']}


def ready():
    path=ROOT/'catalogue-admission.json'
    p.require(path.is_file(),'MISSINGROOTADMISSION')
    j.private(ROOT,True);j.private(path)
    admission=read(path);bindings=read(ROOT/'catalogue-bindings.json')
    p.same(p.digest((ROOT/'catalogue-bindings.json').read_bytes()),admission.get('bindingsSHA256'),'admission-bindings')
    expected={'schema':1,'stage':'catalogue','target':p.TARGET,'oid':p.OID,'systemIdentifier':p.SYSTEM,
        'source':p.SOURCE,'app':p.APP,'connector':p.CONNECTOR,'unit':p.UNIT,'uid':os.getuid(),
        'nativeOperationGranted':True,'exclusive':True,'memoryBytes':536870912,'swapBytes':0,'cpuPercent':50,'tasksMax':64,'runtimeSeconds':p.RUNTIME}
    for key,value in expected.items():p.same(value,admission.get(key),'admission-'+key)
    now=int(time.time());start=admission.get('notBefore');end=admission.get('notAfter')
    p.require(type(start) is int and type(end) is int and start<=now<end and 0<end-start<=300,'admission-window')
    for name,key in [('source-review.md','sourceReviewSHA256'),('operation-review.md','operationReviewSHA256')]:
        j.private(ROOT/name);p.same(p.digest((ROOT/name).read_bytes()),admission.get(key),'admission-review-'+name)
    for name,sha in bindings['runtime'].items():
        j.private(HERE/name);p.same(sha,p.digest((HERE/name).read_bytes()),'new-runtime-pin')
    for name,pin in bindings['frozenDesign'].items():
        p.same(pin['sha256'],p.digest(Path(name).read_bytes()),'frozen-design-pin')
    source=read(p.PREDECESSOR/'bindings/source-pins.json')['files']
    p.same(421,sum(x.startswith('openplan/supabase/migrations/') for x in source),'all421-source-pins')
    for name,sha in source.items():
        file=p.SOURCE_REPO/name;p.require(file.is_file() and not file.is_symlink(),'source-file-kind')
        p.same(sha,p.digest(file.read_bytes()),'pinned-source-file')
    expected=authority(bindings)
    return admission,bindings,expected


def envelope_query(expected,include_catalogue,plan):
    scope=expected['scopeQuery'].strip()
    p.require(scope.endswith(' AS retained_scope_sha256;'),'scope-fixed-shape')
    scope_expr=scope[len('SELECT '):-len(' AS retained_scope_sha256;')]
    fields=["'map',"+p.map_sql(expected['map']),"'inventory',"+p.INVENTORY_SQL,"'history',"+p.HISTORY_SQL,
        "'exact',"+p.EXACT_SQL,"'functions',"+p.functions_sql(expected['definitions']),"'scope',"+scope_expr]
    if include_catalogue:
        fields += ["'catalogue',"+p.catalogue_sql(expected['definitions']),"'absence',"+absence_sql(plan)]
    return ('SELECT pg_catalog.json_build_object('+','.join(fields)+');\nROLLBACK;\n').encode()


def absence_sql(plan):
    i=plan['fixture']
    for key in ['actor','otherActor','workspace','project','connection','request','turn','attempt']:
        p.require(type(i[key]) is str and re.fullmatch('[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}',i[key]),'fixed-plan-uuid')
    h=plan['tokenHash'];p.require(type(h) is str and re.fullmatch('[a-f0-9]{64}',h),'fixed-synthetic-token')
    checks=[]
    def check(label,relation,predicate):
        checks.append("SELECT "+p.hextext(label)+" AS label,NOT EXISTS(SELECT 1 FROM "+relation+' WHERE '+predicate+') AS absent')
    check('actors','auth.users','id IN ('+','.join(p.hextext(i[k])+'::pg_catalog.uuid' for k in ['actor','otherActor'])+') OR pg_catalog.lower(email) IN ('+','.join(p.hextext(i[k]+'@example.invalid') for k in ['actor','otherActor'])+')')
    slugs=['a0-'+i['workspace']]+[i[k]+'-'+i[k][:8] for k in ['actor','otherActor']]
    check('workspaces','public.workspaces','id='+p.hextext(i['workspace'])+'::pg_catalog.uuid OR slug IN ('+','.join(p.hextext(x) for x in slugs)+')')
    check('project','public.projects','id='+p.hextext(i['project'])+'::pg_catalog.uuid')
    check('connection','public.assistant_provider_connections','id='+p.hextext(i['connection'])+'::pg_catalog.uuid OR token_hash='+p.hextext(h))
    check('turn','public.assistant_provider_turns','id='+p.hextext(i['turn'])+'::pg_catalog.uuid OR (user_id='+p.hextext(i['actor'])+'::pg_catalog.uuid AND request_id='+p.hextext(i['request'])+'::pg_catalog.uuid)')
    check('member','public.workspace_members','workspace_id='+p.hextext(i['workspace'])+'::pg_catalog.uuid AND user_id='+p.hextext(i['actor'])+'::pg_catalog.uuid')
    return '(SELECT pg_catalog.json_object_agg(label,absent) FROM ('+' UNION ALL '.join(checks)+') requested_absence)'


def validate(value,expected,include_catalogue):
    fields={'map','inventory','history','exact','functions','scope'}|({'catalogue','absence'} if include_catalogue else set())
    p.same(fields,set(value),'capture-envelope-fields')
    p.full_map(expected['map'],value['map']);p.inventory(value['inventory'],expected['map'])
    p.equal(expected['history'],value['history'],'full421-history')
    p.equal(expected['exact'],value['exact'],'exact-original18-history')
    p.equal(expected['definitions'],value['functions'],'full-actual027-functions')
    p.same(SCOPE_SHA,value['scope'],'original-protected-scope')
    if include_catalogue:
        p.validate_catalogue(value['catalogue'],expected['map'],value['inventory'],expected['definitions'])
        p.equal({k:True for k in ['actors','workspaces','project','connection','turn','member']},value['absence'],'requested-absence')
    return value


def capture(admission,bindings,expected,attempt):
    transport=j.Transport(attempt)
    entry=j.manager_ack(transport,attempt,p.UNIT,admission['uid'],p.RUNTIME)
    inspected=p.loads(transport.run(p.inspect_argv(),timeout=10,limit=65536));p.container(inspected)
    j.credential_absence(transport)
    plan=read(p.PREDECESSOR/'plan.json')
    prelude=p.PRELUDE.encode()
    outputs=[];identities=[]
    for include_catalogue in [False,True,False]:
        def ack(row):
            p.identity(row);identities.append(row);return row
        raw=transport.run(p.sql_argv(),prelude,timeout=45,limit=p.STDOUT_MAX,
            ack=ack,dependent=envelope_query(expected,include_catalogue,plan))
        lines=raw.splitlines();p.same(2,len(lines),'capture-two-phase-rows')
        value=validate(p.loads(lines[1]),expected,include_catalogue);outputs.append(value)
    p.equal(outputs[0]['inventory'],outputs[1]['inventory'],'current-inventory-before-catalogue')
    p.equal(outputs[0]['inventory'],outputs[2]['inventory'],'current-inventory-before-after')
    # This compares current inventory only, never an invented prior physical oracle.
    p.equal({k:v for k,v in identities[0].items() if k!='pid'},
            {k:v for k,v in identities[2].items() if k!='pid'},'current-backend-identity-stability')
    final=p.loads(transport.run(p.inspect_argv(),timeout=10,limit=65536));p.container(final);p.equal(inspected,final,'container-before-after')
    j.verify_manager_ack(attempt,p.UNIT,entry,p.RUNTIME)
    j.record(attempt/'before.json',outputs[0])
    j.record(attempt/'catalogue.json',outputs[1])
    j.record(attempt/'verification.json',outputs[2])
    j.record(attempt/'complete.json',{'stage':'catalogue','status':'capture-complete','source':p.SOURCE,'app':p.APP,
        'sourceClosureComplete':False,'fixtureLaunchable':False,'priorPhysicalKindOrOIDEquivalence':'UNPROVED',
        'unresolvedFunctionOIDs':[x['oid'] for x in outputs[1]['catalogue']['functions']['rows'] if not x['reviewed']],
        'claim':'READ ONLY current catalogue observations only. Root must accept structural/source/permission findings separately.'})


def main():
    os.umask(0o077)
    p.same(['--capture-once'],sys.argv[1:],'catalogue-fixed-entry')
    admission,bindings,expected=ready()
    attempt=j.begin(ROOT,'catalogue-attempt',{'stage':'catalogue','admissionSHA256':p.digest((ROOT/'catalogue-admission.json').read_bytes()),'retry':'FORBIDDEN'})
    try:capture(admission,bindings,expected,attempt)
    except BaseException as error:
        j.record(attempt/'failure.json',{'type':type(error).__name__,'status':'FENCED_NO_REPLAY','backend':'UNKNOWN'})
        raise


if __name__=='__main__':
    try:main()
    except BaseException:
        print('REFUSED: preserve owned catalogue receipts; no replay',file=sys.stderr)
        raise SystemExit(1)

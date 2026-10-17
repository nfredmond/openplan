"""One held read-only catalogue entrypoint. No seed/RLS/provider selector exists."""
import json
import math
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
AMENDMENT_RECORD_PIN={'bytes': 17760, 'sha256': 'baa3c0895d6a6170728c9042538be91d316f38880b961dbf11100cee6af715a6', 'mode': 384, 'uid': 1000, 'gid': 1000}
AMENDMENT_INPUTS={
    '/home/nathaniel/.local/state/openplan/a0-native18-continuation-20261016/stages/apply18/controller/request-011/input.bin':{'bytes': 1152, 'sha256': '98e8946f654ebb28744a7bcc9f616d83d941763c90a175084c593ff75a1e5295', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/a0-native18-continuation-20261016/stages/apply18/controller/request-011/stdout.bin':{'bytes': 85048, 'sha256': 'e2915fb33d95ead898968356773c47e78157ab3b8333d32d7f9223c31e086ba6', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/a0-post18-catalogue-namespace-correction-20261016/protected-scope-query-design.json':{'bytes': 2349, 'sha256': 'f5f5f9f4e1b35e9ef5b85e40edde6ca64990a32a3adbb858e7ed1baaa1ab9cf8', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/a0-post18-fixture-preparation-20261016/protected-scope-query-design.json':{'bytes': 1864, 'sha256': 'e33d8811e2c8f17c8719ca2de2e083efb327cbc4840302a5a59e314b77d43a27', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-allocation-root-decision-20261016/ACCEPTANCE.json':{'bytes': 1400, 'sha256': 'c58b677eb4043a4b8969dbc5187a9e176b84be70e0447065738b6695ccd3b897', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-allocation-root-decision-20261016/NATIVE_AUDIT.json':{'bytes': 7551, 'sha256': '7231f7fed96e9202b83f3c905f8416a6a12280a99aa318e2f9236564bad2d20b', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-allocation-root-decision-20261016/NATIVE_PROOF_MANIFEST.json':{'bytes': 41437, 'sha256': '6ed4e8dd64a1a0956d6facab1b874fb71cfa0fae244e6bb94729c9925aa70079', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-010/input.bin':{'bytes': 151641, 'sha256': 'ca2e2f70ac17c044a01ec2483e1fe61ced6c5350c7892800019786bc3f2640c6', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-010/intent.json':{'bytes': 764, 'sha256': 'df05d329300ce71835fc54a01bfbc14bac3821f19b69611e0eeab2e5c832153f', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-010/returned-process.json':{'bytes': 45, 'sha256': 'd8c57d0cb2436751d5bfc0db15ac8b40da80e9ac951025f7e40feb78d8c6b3fc', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-010/stderr.bin':{'bytes': 0, 'sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-010/stdout.bin':{'bytes': 151115, 'sha256': 'bc86317c3fbfc12bfa9ad2ec12556b62f10cc2dde3da04074cfe40d17e8525ff', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-010/terminal.json':{'bytes': 421, 'sha256': 'f87609bfadb248fd1d6fd1c52fec30cad822e58d572984a9e351a833ea4d98cd', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-012/input.bin':{'bytes': 5052, 'sha256': '18a5162fa1394a4c71c124da599afbd75134c79929c5a86329f063e73f5f39a3', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-012/intent.json':{'bytes': 803, 'sha256': '5085c5250c3c280e8449c20dffb8f034902d13de4b00f99d111d8e511573d767', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-012/returned-process.json':{'bytes': 45, 'sha256': 'ca7e307dfa8e9c717dbffdf162a8eb076a6f1ac49aff424c24e1113d76254972', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-012/stderr.bin':{'bytes': 0, 'sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-012/stdout.bin':{'bytes': 2149, 'sha256': 'a2bf65254c682522b09a4796d0b78b18e33aac82fbb7d13da2cd29e5406a2a1a', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-012/terminal.json':{'bytes': 416, 'sha256': '27f68e2406f0108a25c3c7638835e8be904df3172fc2721a02945a33d942378c', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-014/input.bin':{'bytes': 6648, 'sha256': '938f78f8f0b7201e1986a41e496351f85307c0608e61dd13574c60dec7705e0e', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-014/intent.json':{'bytes': 764, 'sha256': '7f72ead72e24c167faea8bd19eee0a12c4878c638df17cd21bed5195cad4cf48', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-014/returned-process.json':{'bytes': 45, 'sha256': '5f5a5d9c8debfcbafdc4b9256529039a2ee3d319e805c16c41e5cdfa274c00e7', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-014/stderr.bin':{'bytes': 0, 'sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-014/stdout.bin':{'bytes': 150786, 'sha256': 'c6952474a9d9b6f3d567fcd4bab53934e6fd899bade78a127098198e10876b4b', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate/request-014/terminal.json':{'bytes': 421, 'sha256': '41c333b8fc7e9f708f3fb9855d3f19e13fb10bd5cc60ecccf70b03105217ee67', 'mode': 384, 'uid': 1000, 'gid': 1000},
    '/home/nathaniel/.local/state/openplan/a0-multiset-native-operation-root-review-20261017/scope-assessment-source-review-01/SOURCE_DISPOSITION_01.json':{'bytes': 2349, 'sha256': '2ef8b4859f9490ea8ccd5fc6d83f8536280167617ddb3bd6dbe2f0a5fb669e99', 'mode': 384, 'uid': 1000, 'gid': 1000},
}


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




def derive_scope_amendment(bindings):
    # Rebuild the one-allocation expectation from fixed retained data. No query,
    # response baseline, producer import or full-scope artifact is involved.
    def need(value,label):p.require(value,'scope-amendment-'+label)
    def same(expected,actual,label):p.equal(expected,actual,'scope-amendment-'+label)
    def floating(text):
        value=float(text);need(math.isfinite(value),'json-finite-float');return value
    def pairs(items):
        result={}
        for key,value in items:
            need(key not in result,'json-duplicate-key');result[key]=value
        return result
    def nonfinite(_):raise ValueError('scope-amendment-json-nonfinite')
    def strict(raw):return json.loads(raw,object_pairs_hook=pairs,parse_float=floating,parse_constant=nonfinite)
    def compact(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')
    def uint(value,label):need(type(value) is int and 0<value<=4294967295,label)
    def scalar_count(value):
        if type(value) is dict:return sum(scalar_count(x) for x in value.values())
        if type(value) is list:return sum(scalar_count(x) for x in value)
        return 1
    base=ROOT.parent
    old_dir=base/'a0-native18-continuation-20261016/stages/apply18/controller/request-011'
    original_design=base/'a0-post18-fixture-preparation-20261016/protected-scope-query-design.json'
    qualified_design=base/'a0-post18-catalogue-namespace-correction-20261016/protected-scope-query-design.json'
    budget_root=base/'budget-allocation-root-decision-20261016'
    budget_stage=base/'budget-native-allocation-preparation-20261016/runtime-allocation-v1/stages/allocate'
    record_path=ROOT/'scope-amendment-record.json'
    same(AMENDMENT_RECORD_PIN,bindings['external'].get(str(record_path)),'record-binding')
    info=record_path.lstat()
    need(record_path.is_file() and not record_path.is_symlink() and info.st_uid==1000 and info.st_gid==1000 and info.st_mode&0o777==0o600,'record-private')
    need(0<info.st_size<=65536,'record-byte-bound')
    with record_path.open('rb') as stream:
        before=os.fstat(stream.fileno());record_raw=stream.read(65537);after=os.fstat(stream.fileno())
    need((info.st_dev,info.st_ino,info.st_size)==(before.st_dev,before.st_ino,before.st_size)==(after.st_dev,after.st_ino,after.st_size)
        and len(record_raw)==info.st_size,'record-read-stability')
    p.same(AMENDMENT_RECORD_PIN['sha256'],p.digest(record_raw),'scope-amendment-record-hash-before-json')
    same(AMENDMENT_RECORD_PIN,{'bytes':len(record_raw),'sha256':p.digest(record_raw),'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid},'record-descriptor')
    record=strict(record_raw)
    need(type(record) is dict and set(record)=={'schema','version','tier','derivationMethod','coordinateSystem','protectedA0','provenance',
        'originalScope','querySource','acceptedAllocation','insertion','expectedScope','preservation','claimLimits'},'record-fourteen-members')
    same(304,scalar_count(record),'record-304-leaves')
    inputs={};descriptors={}
    for name,pin in AMENDMENT_INPUTS.items():
        same(pin,bindings['external'].get(name),'fixed-input-binding')
        path=Path(name);need(path.lstat().st_size<=1048576,'input-byte-bound')
        value=pinned(path,pin);inputs[name]=value;actual=path.lstat()
        descriptors[name]={'bytes':len(value),'sha256':p.digest(value),'mode':actual.st_mode&0o777,'uid':actual.st_uid,'gid':actual.st_gid}
        same(pin,descriptors[name],'input-descriptor-stability')
    same(26,len(inputs),'fixed-input-count')
    def data(path):return strict(inputs[str(path)])
    raw=inputs[str(old_dir/'stdout.bin')]
    need(raw.endswith(b'\n') and not raw.endswith(b'\n\n'),'one-final-lf')
    value=raw[:-1];same(SCOPE_SHA,p.digest(value),'old450162-bytes')
    old=strict(value);order=['databases','roles','memberships','globalSettings'];row_order=['name','oid','owner','acl','config']
    need(type(old) is dict and list(old)==order,'old-component-order')
    rows=old['databases'];need(type(rows) is list and len(rows)==615,'old-row-count')
    names=[]
    for row in rows:
        need(type(row) is dict and list(row)==row_order,'old-row-fields')
        need(type(row['name']) is str and row['name'].isascii(),'old-name-ascii');names.append(row['name'])
        for field in ['oid','owner']:
            text=row[field];need(type(text) is str and re.fullmatch('[1-9][0-9]*',text) is not None and int(text)<=4294967295,'old-oid-string')
    need(len(set(names))==615 and names==sorted(names),'old-name-order')
    for key in order[1:]:need(type(old[key]) is str and re.fullmatch('[a-f0-9]{32}',old[key]) is not None,'old-component-fingerprint-type')
    text=value.decode('utf-8');decoder=json.JSONDecoder(object_pairs_hook=pairs,parse_float=floating,parse_constant=nonfinite)
    def skip(at):
        while at<len(text) and text[at] in ' \t\r\n':at+=1
        return at
    def span(start,end):
        a=len(text[:start].encode('utf-8'));b=len(text[:end].encode('utf-8'))
        return {'start':a,'end':b,'bytes':b-a,'sha256':p.digest(value[a:b])}
    at=skip(0);need(text[at]=='{','old-object-open');at+=1;components={};component_chars={}
    for index,key in enumerate(order):
        at=skip(at);found,end=decoder.raw_decode(text,at);same(key,found,'old-component-scan-key')
        at=skip(end);need(text[at]==':','old-component-colon');start=skip(at+1)
        decoded,end=decoder.raw_decode(text,start);same(old[key],decoded,'old-component-scan-value')
        components[key]=span(start,end);component_chars[key]=(start,end);at=skip(end)
        need(text[at]==(',' if index<3 else '}'),'old-component-delimiter');at+=1
    need(skip(at)==len(text),'old-object-tail')
    at=component_chars['databases'][0];need(text[at]=='[','old-array-open');at+=1;row_spans=[]
    for index,row in enumerate(rows):
        start=skip(at);decoded,end=decoder.raw_decode(text,start);same(row,decoded,'old-row-scan-value');row_spans.append(span(start,end))
        at=skip(end);need(text[at]==(',' if index<614 else ']'),'old-row-delimiter');at+=1
    need(at==component_chars['databases'][1],'old-array-end')
    original_input=inputs[str(old_dir/'input.bin')];lines=original_input.decode('utf-8').splitlines()
    need(len(lines)==2 and lines[1].startswith('SELECT ') and lines[1].endswith(';'),'original-input-shape')
    inner=lines[1][7:-1];qualified=inner;contexts=[('json_build_object(',2),('json_agg(',2),('to_jsonb(',4),('md5(',6),('string_agg(',3),
        ('FROM pg_db_role_setting ',2),('FROM pg_database ',1),('FROM pg_authid ',1),('FROM pg_auth_members ',1)]
    for token,count in contexts:
        same(count,qualified.count(token),'query-context-count')
        qualified=qualified.replace(token,token.replace('FROM ','FROM pg_catalog.') if token.startswith('FROM ') else 'pg_catalog.'+token)
    def wrap(body):return "SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(("+body+")::pg_catalog.text,'UTF8')),'hex') AS retained_scope_sha256;"
    first=data(original_design);second=data(qualified_design)
    same(wrap(inner),first['proposedQuery'],'original-query-construction');same(wrap(qualified),second['proposedQuery'],'qualified-query-construction')
    for design in [first,second]:
        same(SCOPE_SHA,design['expectedScopeSHA256'],'query-old450162-oracle')
        same(design['proposedQuerySHA256'],p.digest(design['proposedQuery'].encode('utf-8')),'wrapped-query-bytehash')
    same(SCOPE_QUERY_SHA,p.digest(wrap(qualified).encode('utf-8')),'qualified-query-old-pin')
    acceptance=data(budget_root/'ACCEPTANCE.json');audit=data(budget_root/'NATIVE_AUDIT.json');manifest=data(budget_root/'NATIVE_PROOF_MANIFEST.json')
    same('ACCEPTED_ONE_ALLOCATION_AND_DECLARED_EMPTY_INVENTORY_ONLY',acceptance['status'],'budget-acceptance-tier')
    same(p.digest(inputs[str(budget_root/'NATIVE_AUDIT.json')]),acceptance['auditSHA256'],'budget-accepted-audit')
    same(acceptance['invocation'],audit['actualInvocation'],'budget-invocation-join')
    same(131,len(manifest['files']),'budget-manifest-count');same(131,manifest['count'],'budget-manifest-declared-count')
    same(descriptors[str(budget_root/'ACCEPTANCE.json')],manifest['files'].get(str(budget_root/'ACCEPTANCE.json')),'budget-manifest-acceptance')
    need(type(audit['requests']) is list and len(audit['requests'])==14,'budget-audit-count');same(14,audit['requestCount'],'budget-audit-declared-count')
    audits={item['request']:item for item in audit['requests']};same(14,len(audits),'budget-audit-unique')
    selected={};properties=[];identities={};helpers=[];backends=[]
    for number,phases in [('010',['create-before','create-ack']),('012',['target']),('014',['after'])]:
        directory=budget_stage/('request-'+number)
        for name in ['input.bin','intent.json','returned-process.json','stdout.bin','stderr.bin','terminal.json']:
            path=str(directory/name);same(descriptors[path],manifest['files'].get(path),'budget-manifest-selected')
        intent=data(directory/'intent.json');terminal=data(directory/'terminal.json');returned=data(directory/'returned-process.json');accepted=audits['request-'+number]
        input_raw=inputs[str(directory/'input.bin')];stdout=inputs[str(directory/'stdout.bin')];stderr=inputs[str(directory/'stderr.bin')]
        same(None,intent['inputFile'],'budget-intent-inline');same('native',intent['purpose'],'budget-intent-purpose');same('FORBIDDEN',intent['retry'],'budget-intent-no-retry')
        same(p.digest(input_raw),intent['inputSHA256'],'budget-input-intent');same(intent['inputSHA256'],accepted['inputSHA256'],'budget-input-audit')
        same(p.digest(inputs[str(directory/'intent.json')]),accepted['intentSHA256'],'budget-intent-audit')
        same(p.digest(inputs[str(directory/'terminal.json')]),accepted['terminalSHA256'],'budget-terminal-audit')
        same(audit['controllerPID'],intent['controllerPID'],'budget-controller-audit');uint(intent['controllerPID'],'budget-controller-type')
        same(0,terminal['returncode'],'budget-terminal-zero');same(None,terminal['errorType'],'budget-terminal-no-error');same('terminal',terminal['classification'],'budget-terminal-class')
        same(intent['timeout'],terminal['timeoutSeconds'],'budget-timeout-join')
        need(type(terminal['elapsedSeconds']) in (int,float) and math.isfinite(terminal['elapsedSeconds']) and 0<=terminal['elapsedSeconds']<=intent['timeout'],'budget-elapsed')
        for label,stream in [('stdout',stdout),('stderr',stderr)]:
            same(len(stream),terminal[label+'Bytes'],'budget-stream-length');same(len(stream),terminal['observed'+label.capitalize()+'Bytes'],'budget-stream-observed')
            same(p.digest(stream),terminal[label+'SHA256'],'budget-stream-hash')
        same(b'',stderr,'budget-empty-stderr');same(len(stdout),accepted['stdoutBytes'],'budget-stdout-audit-length');same(p.digest(stdout),accepted['stdoutSHA256'],'budget-stdout-audit-hash')
        same(accepted['pid'],returned['pid'],'budget-returned-audit');uint(returned['pid'],'budget-helper-type');helpers.append(returned['pid'])
        need(returned['pid']!=intent['controllerPID'],'budget-helper-distinct')
        stdout_lines=stdout.splitlines();same(len(phases),len(stdout_lines),'budget-phase-count');decoded=[strict(line) for line in stdout_lines]
        same(phases,[item['phase'] for item in decoded],'budget-phase-order');ids=[item['identity'] for item in decoded];identities[number]=ids
        for identity in ids:
            for key in ['oid','pid','currentOid','sessionOid','postgresOid']:uint(identity[key],'budget-identity-positive')
            same(p.SYSTEM,identity['systemIdentifier'],'budget-system');same('supabase_admin',identity['sessionRole'],'budget-session');same('supabase_admin',identity['currentRole'],'budget-current')
            same(True,identity['adminSuperuser'],'budget-admin');same(False,identity['postgresSuperuser'],'budget-postgres')
            same(identity['sessionOid'],identity['currentOid'],'budget-role-oid-join')
        if number=='010':same(ids[0],ids[1],'budget-same-backend-create-ack')
        expected_db=acceptance['target'] if number=='012' else 'postgres';expected_oid=acceptance['actualOid'] if number=='012' else 5
        for identity in ids:same(expected_db,identity['database'],'budget-database-route');same(expected_oid,identity['oid'],'budget-database-oid')
        properties.append(decoded[-1]['properties']);backends.append(ids[-1]['pid'])
        selected[number]={'requestDirectory':str(directory),'phases':phases,'helperPID':returned['pid'],'controllerPID':intent['controllerPID'],
            'backendPIDs':[item['pid'] for item in ids],'identityCanonicalSHA256':[p.digest(compact(item)) for item in ids],
            'inputSHA256':p.digest(input_raw),'intentSHA256':p.digest(inputs[str(directory/'intent.json')]),'terminalSHA256':p.digest(inputs[str(directory/'terminal.json')]),
            'stdoutBytes':len(stdout),'stdoutSHA256':p.digest(stdout),'stderrBytes':len(stderr),'stderrSHA256':p.digest(stderr)}
    need(len(set(helpers))==3 and len(set(backends))==3,'budget-independent-processes')
    same(properties[0],properties[1],'budget-target-properties');same(properties[0],properties[2],'budget-maintenance-properties');prop=properties[0]
    need(type(prop) is dict and len(prop)==20,'budget-full-property-fields')
    same('openplan_budget_native_9c47bd610f2a49e8a35c706d',prop['database'],'budget-fixed-name');same(acceptance['target'],prop['database'],'budget-accepted-name')
    uint(prop['oid'],'budget-target-oid-type');uint(prop['ownerOid'],'budget-owner-oid-type')
    same(6243567,prop['oid'],'budget-fixed-oid');same(16384,prop['ownerOid'],'budget-fixed-owner');same(acceptance['actualOid'],prop['oid'],'budget-accepted-oid')
    same(p.SYSTEM,acceptance['systemIdentifier'],'budget-accepted-system');same(None,prop['acl'],'budget-null-acl');same(0,prop['settings']['rows'],'budget-zero-settings')
    need(prop['database'] not in names,'new-name-absent')
    projected={'name':prop['database'],'oid':str(prop['oid']),'owner':str(prop['ownerOid']),'acl':None,'config':None}
    def render(row):return ('{"name" : '+json.dumps(row['name'],ensure_ascii=True)+', "oid" : "'+row['oid']+'", "owner" : "'+row['owner']+'", "acl" : null, "config" : null}').encode('ascii')
    templates=0
    for row,location in zip(rows,row_spans):
        if row['acl'] is None and row['config'] is None:
            same(value[location['start']:location['end']],render(row),'old-null-wire-template');templates+=1
    same(601,templates,'old-null-template-count')
    index=sum(name<prop['database'] for name in names);same(519,index,'insertion-index');offset=row_spans[index]['start'];same(71275,offset,'insertion-offset')
    same(b', ',value[offset-2:offset],'insertion-existing-separator');same(b'{',value[offset:offset+1],'insertion-existing-row')
    row_raw=render(projected);same(129,len(row_raw),'new-row-byte-length');insert=row_raw+b', ';same(131,len(insert),'insert-byte-length')
    prefix=value[:offset];suffix=value[offset:];candidate=prefix+insert+suffix;candidate_decoded=strict(candidate)
    same(85178,len(candidate),'candidate-byte-length');same(616,len(candidate_decoded['databases']),'candidate-row-count')
    recovered=candidate[:offset]+candidate[offset+len(insert):]
    same(value,recovered,'reversible-all-old-bytes')
    recovered_rows=candidate_decoded['databases'][:index]+candidate_decoded['databases'][index+1:]
    same(rows,recovered_rows,'reversible-all-old-typed-rows');same(projected,candidate_decoded['databases'][index],'new-projected-row')
    other=True
    for key in order[1:]:
        location=components[key];same(value[location['start']:location['end']],candidate[location['start']+len(insert):location['end']+len(insert)],'other-component-bytes')
        same(old[key],candidate_decoded[key],'other-component-value')
    same(order,list(candidate_decoded),'candidate-component-domain')
    derived={
        'schema':'OPENPLAN_A0_PROTECTED_SCOPE_ONE_ALLOCATION_AMENDMENT_V1','version':1,
        'tier':'SOURCE_AMENDMENT_METADATA_ONLY_NOT_OPERATING_AUTHORITY',
        'derivationMethod':'ORIGINAL_BYTES_PLUS_ONE_ACCEPTED_ALLOCATION_ASCII_INSERTION_V1',
        'coordinateSystem':'ZERO_BASED_HALF_OPEN_UTF8_BYTES_OF_ORIGINAL_VALUE_AFTER_EXACTLY_ONE_FINAL_LF_REMOVAL',
        'protectedA0':{'source':p.SOURCE,'app':p.APP,'connector':p.CONNECTOR,'migrations':421,'target':p.TARGET,'targetOID':p.OID,'systemIdentifier':p.SYSTEM},
        'provenance':descriptors,
        'originalScope':{'rawPath':str(old_dir/'stdout.bin'),'rawBytes':len(raw),'rawSHA256':p.digest(raw),'finalLFBytesRemoved':1,'valueBytes':len(value),
            'valueSHA256':p.digest(value),'databaseRows':len(rows),'componentOrder':order,'databaseRowFieldOrder':row_order,'componentSpans':components},
        'querySource':{'originalInputPath':str(old_dir/'input.bin'),'originalInputSHA256':p.digest(original_input),'originalDesignPath':str(original_design),
            'originalWrappedQuerySHA256':p.digest(wrap(inner).encode('utf-8')),'originalInnerExpressionBytes':len(inner.encode('utf-8')),'originalInnerExpressionSHA256':p.digest(inner.encode('utf-8')),
            'qualifiedDesignPath':str(qualified_design),'qualifiedWrappedQuerySHA256':p.digest(wrap(qualified).encode('utf-8')),
            'qualifiedInnerExpressionBytes':len(qualified.encode('utf-8')),'qualifiedInnerExpressionSHA256':p.digest(qualified.encode('utf-8')),
            'qualificationInsertions':sum(count for _,count in contexts),'namespace':'pg_catalog, public, pg_temp','SQLExecutedForThisRecord':False},
        'acceptedAllocation':{'acceptancePath':str(budget_root/'ACCEPTANCE.json'),'acceptanceStatus':acceptance['status'],'source':acceptance['source'],'app':acceptance['app'],
            'migrations':acceptance['migrations'],'invocationID':acceptance['invocation'],'database':prop['database'],'oid':prop['oid'],'ownerOID':prop['ownerOid'],
            'systemIdentifier':acceptance['systemIdentifier'],'rawACL':prop['acl'],'settingsRows':prop['settings']['rows'],'fullTypedPropertiesKeys':sorted(prop),
            'fullTypedPropertiesCanonicalSHA256':p.digest(compact(prop)),'canonicalMetadataMethod':'STRICT_JSON_TYPES_SORTED_KEYS_COMPACT_ASCII_NO_NONFINITE_V1','selectedCustody':selected},
        'insertion':{'databaseIndex':index,'byteOffset':offset,'projectedRow':projected,'rowBytes':len(row_raw),'rowSHA256':p.digest(row_raw),'separatorASCII':', ',
            'placement':'NEW_ROW_THEN_COMMA_SPACE_BEFORE_UNCHANGED_EXISTING_ROW','insertedBytes':len(insert),'insertionSHA256':p.digest(insert),
            'originalPrefix':{'start':0,'end':offset,'bytes':len(prefix),'sha256':p.digest(prefix)},
            'originalSuffix':{'start':offset,'end':len(value),'bytes':len(suffix),'sha256':p.digest(suffix)}},
        'expectedScope':{'databaseRows':len(candidate_decoded['databases']),'valueBytes':len(candidate),'valueSHA256':p.digest(candidate)},
        'preservation':{'allOriginalValueBytesRecoveredAfterExactInsertionDeletion':recovered==value,
            'allOriginalTypedRowsRecoveredAfterNewRowDeletion':p.typed(recovered_rows,rows),'scopeDomainUnchanged':list(candidate_decoded)==order,
            'otherComponentsByteIdentical':other,'qualifiedScopeQueryUnchanged':wrap(qualified)==second['proposedQuery']},
        'claimLimits':{'sourceClosureComplete':False,'fixtureLaunchable':False,'operatingAuthority':False,'nativeAcceptance':False,'currentComponentCapture':False,
            'eventAttribution':False,'backendDeath':'UNASSESSED','allThreeNativeFailuresRemainFenced':True,'fullScopePreimagePersisted':False,
            'failedCaptureIsDerivationInput':False,'rendererAndCollationNativeParityProved':False,'globallyAtomicThreeRR':False}}
    p.equal(derived,record,'scope-amendment-complete-typed-record')
    return derived['expectedScope']['valueSHA256']


def authority(bindings):
    for name,descriptor in bindings['external'].items():
        if name!=str(ROOT/'scope-amendment-record.json'):pinned(name,descriptor)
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
    amended_scope=derive_scope_amendment(bindings)
    return {'map':derived['snapshot'],'history':history,'definitions':definitions,
        'exact':read(STAGE/'exact-history.json'),'source':raw,'scopeQuery':scope['proposedQuery'],'scopeSHA256':amended_scope}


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
    p.same(expected['scopeSHA256'],value['scope'],'amended-protected-scope')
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

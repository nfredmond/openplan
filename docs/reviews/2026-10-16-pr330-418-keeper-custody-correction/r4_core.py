"""Pure, pinned bootstrap inputs. Importing this module performs no operation."""
import hashlib
import json
import os
from pathlib import Path
import re

PACKET = Path(__file__).resolve().parent
REPO = PACKET.parents[2]
PRIVATE = Path('/home/nathaniel/.local/state/openplan/pr330-418-bootstrap-20261016-r4')
LOCK = PRIVATE.parent / 'compiler-repair-checks-20261015.lock'
SOURCE = '607ee0895a79457181eda1d2ebbda1de4f2a4d40'
APP_TREE = 'bed283ab0c937ead65378a2e9d26c177ceee6938'
BASE = 'b259d73e56d22d4935ef2789874cf69901786b33'
PG_IMAGE = 'sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f'
REST_IMAGE = 'sha256:2f8e7b656f09db697a8875177694b417b35cb76c21370de07fc54e711e902326'
PROTECTED = 'a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce'
OIDS = [6056500,6072103,6087679,6118831,6150036,6181197]
STAGES = ['network-create','postgres-create','postgres-start','postgres-initial-check','auth-migrations','storage-migrations','platform-check','database-create',
          'application-migrations','baseline-check','credentials','postgrest-create',
          'postgrest-start','handoff']
CAPACITY = {'postgresMemoryBytes':1073741824,'postgresSwapBytes':0,'postgresCpu':0.5,
            'postgrestMemoryBytes':536870912,'postgrestSwapBytes':0,'postgrestCpu':0.5,
            'runnerHeapBytes':1073741824,'exclusive':True}



def require(value, reason):
    if not value:
        raise RuntimeError(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def canonical(value):
    return (json.dumps(value,indent=2,sort_keys=True)+'\n').encode()


def fsync_dir(path):
    fd = os.open(path,os.O_RDONLY|os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)


def write(path, data):
    path = Path(path)
    raw = data.encode() if isinstance(data,str) else data
    with path.open('xb') as stream:
        os.chmod(path,0o600)
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
    fsync_dir(path.parent)


def private_directory(path):
    path = Path(path)
    require(path.is_absolute() and '..' not in path.parts and path.is_relative_to(PRIVATE),
            'private directory escapes owned root')
    current = PRIVATE
    require(current.is_dir() and not current.is_symlink() and current.stat().st_mode & 0o777 == 0o700,
            'private root permissions differ')
    for part in path.relative_to(PRIVATE).parts:
        current /= part
        current.mkdir(mode=0o700,exist_ok=True)
        require(current.is_dir() and not current.is_symlink() and current.stat().st_uid == os.getuid()
                and current.stat().st_mode & 0o777 == 0o700,'private directory permissions differ')
    fsync_dir(path.parent)


def private_file(path):
    path = Path(path)
    require(path.is_absolute() and '..' not in path.parts and path.is_relative_to(PRIVATE),
            'private path escapes owned root')
    for parent in [path,*path.parents]:
        require(not parent.is_symlink(),'private path has symlink ancestor')
        if parent == PRIVATE: break
    require(path.is_file() and not path.is_symlink(), 'private file missing or symlinked: '+path.name)
    require(path.stat().st_uid == os.getuid() and path.stat().st_mode & 0o777 == 0o600,
            'private file ownership/mode differs: '+path.name)
    return path.read_bytes()


def private_json(path):
    return json.loads(private_file(path))


def full_id(value):
    return isinstance(value,str) and re.fullmatch('[a-f0-9]{64}',value) is not None and value != PROTECTED


def target_ok(target):
    require(re.fullmatch('openplan_pr330_pending_schema_[a-f0-9]{12,32}',target.get('database','')),
            'owned database prefix differs')
    suffix = target['database'].split('_')[-1]
    for key, prefix in [('network','op330_net_'),('postgres','op330_pg_'),('postgrest','op330_rest_')]:
        require(target.get(key) == prefix+suffix,'unique resource name differs: '+key)
    for key in ['pgPort','restPort']:
        require(type(target.get(key)) is int and 1024 < target[key] < 65536,'fresh port invalid')
    require(target['pgPort'] != target['restPort'],'listener collision')
    require(target['pgPort'] not in [29944] and target['restPort'] not in [29944],'old helper port refused')


def source_gate(profile):
    require(profile.get('schema') == 'openplan.418-bootstrap-mechanical-source-bindings.v2','mechanical source schema differs')
    require(profile.get('construction') == 'declared-custom-psql-reference-fixture','custom reference fixture declaration absent')
    require(not any(k in profile for k in ['completeOfficialTree','authStorageIncluded','defaultEntrypointBootstrapsAll']),
            'completeness boolean is not a source seal')
    require(profile.get('pgImage') == PG_IMAGE,'PG source image differs')
    require(profile.get('httpR2') == {'approval':'b46bf186881b79a97da5ce46b764b66c68b57f2f',
      'manifestSha256':'e1d18eaa10189d2dc5f89705626df171977f7faa77949d73e6bd1d7b9bc75724'},'corrected HTTP r2 binding differs')
    require(profile.get('sourceFiles') and profile.get('files') == profile['sourceFiles'],'mechanical source hash set differs')
    require(len(profile.get('auth',{}).get('migrations',[])) == 70 and len(profile.get('storage',[])) == 61,
            'service source count differs')
    require(profile.get('storagePolicy') == {'DB_INSTALL_ROLES':False,'DB_ALLOW_MIGRATION_REFRESH':False,
      'DB_MIGRATIONS_FREEZE_AT':None,'databaseAccessMethod':'heap','multiTenant':False,'icebergShards':[],
      'vectorBucketProvider':'s3'},'custom Storage source choices differ')
    versions = [r['version'] for r in profile['auth']['migrations']]
    require(len(set(versions)) == 70 and versions == sorted(versions) and versions[0] == '00',
            'Auth string order/zero binding differs')
    require(profile.get('authVersions') == profile['auth']['expectedInstalledVersionsConditionalOnSuccess']
            and profile.get('storageVersions') == list(range(61)),'conditional history aliases differ')
    for name,digest in profile['sourceFiles'].items():
        require(not Path(name).is_absolute() and '..' not in Path(name).parts and
                re.fullmatch('[a-f0-9]{64}',digest),'source path/hash invalid')


def validate_admission(a, stage, manifest_sha, plan_sha, now):
    require(a.get('schema') == 'openplan.418-bootstrap-admission.v2','admission schema differs')
    require(a.get('parentAuthorized') is True,'parent runtime authorization absent')
    require(a.get('construction') == 'declared-custom-psql-reference-fixture' and a.get('customDifferencesReviewed') is True,'custom differences review absent')
    require(a.get('stage') == stage and stage in STAGES,'one explicit stage required')
    require(type(a.get('expiresEpoch')) in [int,float] and now < a['expiresEpoch'] <= now+1800,
            'admission expiration outside 30 minutes')
    require(a.get('manifestSha256') == manifest_sha and a.get('planSha256') == plan_sha,'input seal differs')
    require(re.fullmatch('[a-f0-9]{40}',a.get('independentReviewCommit','')),'independent review absent')
    require(a.get('capacity') == CAPACITY,'resource admission differs')
    require(a.get('runnerBoundary') == {'memoryBytes':1073741824,'swapBytes':0},'runner boundary absent')
    require(a.get('targetExclusionsReviewed') is True,'target exclusion review absent')
    require(set(a.get('excludedOids',[])) >= set(OIDS),'protected OID exclusions incomplete')
    require(PROTECTED in a.get('excludedContainerIds',[]),'protected cluster exclusion absent')
    require(a.get('excludedServices') == ['source417','native419','hosted','demo','old215','V6','frozenf0'],
            'protected service exclusions incomplete')
    for key in ['freshInventorySha256','sourceBindingsSha256','expectedPriorReceiptSha256','nonce']:
        require(re.fullmatch('[a-f0-9]{64}',a.get(key,'')),'admission digest absent: '+key)
    require(a.get('sourceCommit') == SOURCE and a.get('appTree') == APP_TREE and a.get('baselineCommit') == BASE,
            'source binding differs')


def command_plan(target, root=PRIVATE):
    target_ok(target)
    mount = f'type=bind,src={root}/pgdata,dst=/var/lib/postgresql/data'
    labels = ['--label','openplan.pr330.owned='+target['database']]
    return {
      'network-create':['/usr/bin/docker','network','create','--internal',*labels,target['network']],
      'postgres-create':['/usr/bin/docker','create','--pull=never','--name',target['postgres'],*labels,
        '--network',target['network'],'--network-alias','db','--memory','1073741824',
        '--memory-swap','1073741824','--cpus','0.5','--pids-limit','128',
        '--publish',f"127.0.0.1:{target['pgPort']}:5432",'--mount',mount,
        '--env-file',str(root/'postgres.env'),PG_IMAGE,'postgres','-D','/etc/postgresql'],
      'postgrest-create':['/usr/bin/docker','create','--pull=never','--name',target['postgrest'],*labels,
        '--network',target['network'],'--memory','536870912','--memory-swap','536870912',
        '--cpus','0.5','--pids-limit','128','--publish',f"127.0.0.1:{target['restPort']}:3000",
        '--env-file',str(root/'postgrest.env'),REST_IMAGE],
      'postgres-start':['/usr/bin/docker','start','<returned-postgres-full-id>'],
      'postgrest-start':['/usr/bin/docker','start','<returned-postgrest-full-id>'],
      'platform-check':['/usr/bin/psql','-X','-q','-A','-t','--no-password','-v','ON_ERROR_STOP=1',
                        '-f',str(root/'inputs/sql/platform.sql')],
      'postgres-initial-check':{'sql':str(root/'inputs/sql/initialized-pg.sql'),'noHistoryDDLOrFallback':True},
      'auth-migrations':{'runner':'declared-custom-psql-reference-fixture','files':70,'versionType':'exact string','maximumConnections':1,'maximumPsqlProcesses':71},
      'storage-migrations':{'runner':'declared-custom-psql-reference-fixture','ids':list(range(61)),'maximumConnections':2,'maximumPsqlProcesses':62,'installRoles':False,'refreshHistory':False,'statementTimeoutMs':43200000},
      'database-create':{'source':'fresh official bootstrap postgres in the new cluster only',
                         'template':'postgres','owner':'postgres','name':target['database']},
      'credentials':{'role':'authenticator','sql':'private generated ALTER ROLE password only',
                      'roleAttributesChanged':False},
      'application-migrations':{'runnerRole':'postgres','inventoryRole':'supabase_admin',
        'orderedCount':418,'manifest':str(root/'inputs/baseline418-migrations.tsv'),
        'each':['target guard','SET ROLE postgres','exact migration SQL','successful history record',
                'per-migration native history/ownership receipt'], 'automaticReplay':False},
      'baseline-check':{'sql':str(root/'inputs/sql/preflight.sql'),'exactCount':418,'latest':'20261017000015'},
      'handoff':{'files':['connection.json','pgpass','bootstrap-receipt.json',
                          'bootstrap-staticSources.json','bootstrap-platformInventory.json'],
                 'destination':'parent copies sealed files after review; controller never writes sibling harness root'},
    }

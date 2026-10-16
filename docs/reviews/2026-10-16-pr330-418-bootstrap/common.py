"""Pure, pinned bootstrap inputs. Importing this module performs no operation."""
import hashlib
import json
import os
from pathlib import Path
import re

PACKET = Path(__file__).resolve().parent
REPO = PACKET.parents[2]
PRIVATE = Path('/home/nathaniel/.local/state/openplan/pr330-418-bootstrap-20261016')
PREVIOUS = PRIVATE.parent / 'pr330-pending-schema-preparation-20261016'
CAPTURE = PRIVATE.parent / 'pr330-418-bootstrap-static-inputs-20261016'
LOCK = PRIVATE.parent / 'compiler-repair-checks-20261015.lock'
HEAD = '0e8bdfd7ffe0bc3cb3339df684570c7413a92c14'
SOURCE = '607ee0895a79457181eda1d2ebbda1de4f2a4d40'
APP_TREE = 'bed283ab0c937ead65378a2e9d26c177ceee6938'
BASE = 'b259d73e56d22d4935ef2789874cf69901786b33'
PG_IMAGE = 'sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f'
REST_IMAGE = 'sha256:2f8e7b656f09db697a8875177694b417b35cb76c21370de07fc54e711e902326'
PROTECTED = 'a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce'
OIDS = [6056500,6072103,6087679,6118831,6150036,6181197]
STAGES = ['network-create','postgres-create','postgres-start','platform-check','database-create',
          'application-migrations','baseline-check','credentials','postgrest-create',
          'postgrest-start','handoff']
CAPACITY = {'postgresMemoryBytes':1073741824,'postgresSwapBytes':0,'postgresCpu':0.5,
            'postgrestMemoryBytes':536870912,'postgrestSwapBytes':0,'postgrestCpu':0.5,
            'runnerHeapBytes':1073741824,'exclusive':True}
MISSING = [
 '/usr/local/bin/docker-entrypoint.sh (resolved executable and symlink metadata)',
 '/etc/migrations/** or proven symlink to captured /docker-entrypoint-initdb.d',
 '/etc/postgresql.schema.sql (or recorded absence)',
 '/etc/postgresql/postgresql.conf and pg_hba.conf templates and their includes',
 'cached official Auth and Storage service migration inputs, runner code, execution order and image/version bindings',
 'cached Supabase CLI source: app migration runner role and schema_migrations DDL/recording',
]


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
    # These are evidence requirements, not a claim that the missing phases exist.
    require(profile.get('schema') == 'openplan.418-official-bootstrap-source-profile.v1','source profile absent')
    require(profile.get('image') == PG_IMAGE,'source profile image differs')
    require(profile.get('completeOfficialTree') is True,'incomplete official source tree')
    require(profile.get('authStorageIncluded') is True,'Auth/Storage bootstrap ingredients missing')
    require(profile.get('postSetupDemotesPostgres') is True,'postgres demotion source missing')
    require(profile.get('applicationRole') == 'postgres','application role must be postgres')
    require(profile.get('inventoryRole') == 'supabase_admin','inventory role differs')
    require(profile.get('runnerEvidence') and profile.get('historyEvidence') and profile.get('entrypointEvidence'),
            'official runner/history/entrypoint source references missing')
    require(profile.get('authVersion') and profile.get('storageVersion'),'platform version pins missing')
    require(profile.get('defaultEntrypointBootstrapsAll') is True,'default entrypoint bootstrap is unproved')
    require(profile.get('pgData') == '/var/lib/postgresql/data','reviewed data directory differs')
    require(profile.get('command') == ['postgres','-D','/etc/postgresql'],'official default command differs')
    require(profile.get('entrypoint') == ['docker-entrypoint.sh'],'official entrypoint differs')
    require(type(profile.get('authVersions')) is list and type(profile.get('storageVersions')) is list,
            'official service history sets absent')
    require(profile.get('historyDdlFile') == 'official-history.sql','official history DDL source absent')
    require(profile.get('files') and all(re.fullmatch('[a-f0-9]{64}',v) for v in profile['files'].values()),
            'static source hashes absent')
    for ref in ['runnerEvidence','historyEvidence','entrypointEvidence']:
        require(profile[ref] in profile['files'],'unsealed official source reference')
    require('official-history.sql' in profile['files'],'official history DDL unsealed')
    require(profile.get('imageFiles') and all(k in profile['files'] for k in profile['imageFiles']),
            'fresh image source comparison absent')
    require(set(profile.get('imageModes',{})) == set(profile['imageFiles']) and
            all(type(v) is int and 0 <= v <= 0o777 for v in profile['imageModes'].values()),
            'fresh image mode comparison absent')
    require(all(isinstance(v,str) and v.startswith('/') and '..' not in Path(v).parts
                for v in profile['imageFiles'].values()),'invalid image source path')
    for name in profile['files']:
        require(not Path(name).is_absolute() and '..' not in Path(name).parts,'source path escapes capture')


def validate_admission(a, stage, manifest_sha, plan_sha, now):
    require(a.get('schema') == 'openplan.418-bootstrap-admission.v1','admission schema differs')
    require(a.get('parentAuthorized') is True,'parent runtime authorization absent')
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
    for key in ['freshInventorySha256','sourceProfileSha256','expectedPriorReceiptSha256','nonce']:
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
                        '-f',str(root/'sql/platform.sql')],
      'database-create':{'source':'fresh official bootstrap postgres in the new cluster only',
                         'template':'postgres','owner':'postgres','name':target['database']},
      'credentials':{'role':'authenticator','sql':'private generated ALTER ROLE password only',
                      'roleAttributesChanged':False},
      'application-migrations':{'runnerRole':'postgres','inventoryRole':'supabase_admin',
        'orderedCount':418,'manifest':str(root/'baseline418-migrations.tsv'),
        'each':['target guard','SET ROLE postgres','exact migration SQL','successful history record',
                'per-migration native history/ownership receipt'], 'automaticReplay':False},
      'baseline-check':{'sql':str(root/'sql/preflight.sql'),'exactCount':418,'latest':'20261017000015'},
      'handoff':{'files':['connection.json','pgpass','bootstrap-receipt.json',
                          'bootstrap-staticSources.json','bootstrap-platformInventory.json'],
                 'destination':'parent copies sealed files after review; controller never writes sibling harness root'},
    }

"""Read and derive only previously collected static source. No collection/imports."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
from r4_core import PRIVATE, REPO, PG_IMAGE, require, sha, canonical

ORIGINAL = PRIVATE.parent/'pr330-418-bootstrap-20261016'
FIRST = PRIVATE.parent/'pr330-418-official-static-source-completion-20261016'
RUNNER = PRIVATE.parent/'pr330-official-runner-source-closure-20261016'
POP = PRIVATE.parent/'pr330-auth-pop-runner-closure-20261016'
REFERENCE = Path('/home/nathaniel/.t3/worktrees/openplan/t3-f66fb95c/docs/reviews')
POP_COMMIT = 'ef02c2ee87b8860cd59287d6957c673d2aecd642'
RUNNER_COMMIT = 'b83123e2e565a479ea5c2e51e18d095f19ad1b41'
AUTH_COMMIT = '5acfdea63bc033b79cfb0ebb08a1d4696d942aac'
POP_REV = 'fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d'
POP_TREE = 'cd854f1c2285e52807cc231d248a88298b8ff382'
CLI_REV = '6d4c19870ed213ba7f682f117d0345c8a40bfa94'
HTTP_APPROVAL = 'b46bf186881b79a97da5ce46b764b66c68b57f2f'
HTTP_MANIFEST = 'e1d18eaa10189d2dc5f89705626df171977f7faa77949d73e6bd1d7b9bc75724'
ORIGINAL_MANIFEST = '79050cca00112dbc2a684da38626a08281b878abeb9ae0154a62e1d46c15fa46'
ACTION = re.compile(r'{{\s*index\s+\.Options\s+"Namespace"\s*}}')
R2 = PRIVATE.parent/'pr330-418-bootstrap-20261016-r2'
R2_COMMIT = '82aac7c1b7ccb80759c52ab682a75fbadcad1f71'
REVIEW_COMMIT = 'a36e939f4007883ac7fb2664f3b5d0e6db826458'
REVIEW = Path('/home/nathaniel/.t3/worktrees/openplan/t3-b3cfffd0/docs/reviews/2026-10-16-pr330-418-bootstrap-amendment-independent')
R3 = PRIVATE.parent/'pr330-418-bootstrap-20261016-r3'
R3_COMMIT = 'a9e1c56efecd20be69c105f7c6309acaf2a16728'
REVIEW3_COMMIT = '32479caa211cf49140d5bbb136568bb10a2ace40'
REVIEW3 = Path('/home/nathaniel/.t3/worktrees/openplan/t3-eaa5d242/docs/reviews/2026-10-16-pr330-418-bootstrap-r3-independent')
REVIEW3_PRIVATE = PRIVATE.parent/'pr330-418-bootstrap-r3-independent-20261016'


def preceding_sources():
    # Source/proof only. Never import or execute preceding subjects.
    result = {}
    for label,directory,commit in [
      ('r2',REPO/'docs/reviews/2026-10-16-pr330-418-bootstrap-source-amendment',R2_COMMIT),
      ('review-r2',REVIEW,REVIEW_COMMIT),
      ('r3',REPO/'docs/reviews/2026-10-16-pr330-418-bootstrap-oid-timeout-corrections',R3_COMMIT),
      ('review-r3',REVIEW3,REVIEW3_COMMIT)]:
        seal = (directory/'SHA256SUMS').read_bytes()
        prefix = 'docs/reviews/'+directory.name+'/'
        expected = subprocess.check_output(['/usr/bin/git','-C',str(REPO),'show',commit+':'+prefix+'SHA256SUMS'])
        require(seal == expected,'preceding public seal differs')
        result[label+'/SHA256SUMS'] = seal
        for line in seal.decode().splitlines():
            digest,name = line.split('  ',1)
            require(not Path(name).is_absolute() and '..' not in Path(name).parts,'preceding source path escapes')
            raw = (directory/name).read_bytes()
            require(sha(raw) == digest,'preceding public source differs: '+name)
            result[label+'/'+name] = raw
    raw = (R2/'manifest.json').read_bytes()
    require(sha(raw) == 'fbca7c5adc4781857e187f6b21ce4540f051c9a0ca1e2d64351e1386acfd2958','preceding private manifest differs')
    manifest = json.loads(raw)
    result['r2/private-manifest.json'] = raw
    bindings = (R2/'source-bindings.json').read_bytes()
    require(sha(bindings) == manifest['sourceBindingsSha256'],'preceding source bindings differ')
    result['r2/private-source-bindings.json'] = bindings
    for name,digest in manifest['files'].items():
        path = R2/name
        require(not path.is_symlink() and path.stat().st_mode & 0o777 == 0o600 and sha(path.read_bytes()) == digest,
                'preceding sealed input differs: '+name)
    for name in ['admission.json','plan.json','postgres.env','postgrest.env','connection.json','pgpass','runs']:
        require(not (R2/name).exists(),'preceding preparation boundary changed')
    preservation = {}
    for name in ['inputs','controls','failed-seal-01','pure-jobs']:
        for path in sorted((R2/name).rglob('*')):
            require(not path.is_symlink(),'preceding proof contains symlink')
            if path.is_file():
                preservation[str(path.relative_to(R2))] = {'sha256':sha(path.read_bytes()),'mode':path.stat().st_mode & 0o777}
    for name in ['manifest.json','source-bindings.json','final-audit.json']:
        path=R2/name
        preservation[name]={'sha256':sha(path.read_bytes()),'mode':path.stat().st_mode & 0o777}
    result['r2/preservation.json']=canonical(preservation)
    for root,label,manifest_name,digest in [
      (R3,'r3','custody-final.json','b50ba8827900e1fe58c6a35759a276d96146e8284a8ae484f07cda3175c625b9'),
      (REVIEW3_PRIVATE,'review-r3','review-private-custody.json','0d2027fd1bd919477388bb128b40df8909e6d5c8910c594a43004c45356b3925')]:
        raw=(root/manifest_name).read_bytes()
        require(sha(raw)==digest,'preceding R3 custody manifest differs')
        result[label+'/'+manifest_name]=raw
    for name,digest in [
      ('manifest.json','281e38a2e665e324ced60f6b10254e7ab8efd7151b4eb575570745a8192f1d3f'),
      ('source-bindings.json','ff678f13f3c4557b2b201c0fb16ecadf518d0e7d1bed222fc5461c6f94541ab7')]:
        raw=(R3/name).read_bytes();require(sha(raw)==digest,'preceding R3 input seal differs')
        result['r3/private-'+name]=raw
    manifest=json.loads(result['r3/private-manifest.json'])
    for name,digest in manifest['files'].items():
        path=R3/name
        require(not path.is_symlink() and path.stat().st_mode & 0o777==0o600 and sha(path.read_bytes())==digest,
                'preceding R3 input differs: '+name)
    replay=(REVIEW3_PRIVATE/'evidence/keeper-replay.json').read_bytes()
    require(json.loads(replay)==json.loads(result['review-r3/evidence.json'])['keeperReplay'],'preceding keeper replay differs')
    result['review-r3/keeper-replay.json']=replay
    return result


def blob(raw):
    return hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()


def render(raw):
    text = ACTION.sub('auth',raw.decode())
    require('{{' not in text and '}}' not in text,'unsupported Auth template action')
    require(bool(text.strip()),'empty rendered Auth input')
    return text.encode()


def storage_effective(raw):
    text = raw.decode()
    ignored = '-- postgres-migrations ignore' in text
    effective = 'SELECT 1;' if ignored else text
    return effective,ignored,'-- postgres-migrations disable-transaction' not in effective


def sealed_packet(directory, commit):
    seal = (directory/'SHA256SUMS').read_bytes()
    relative = str(directory.relative_to(REFERENCE.parent.parent))
    expected = subprocess.check_output(['/usr/bin/git','-C',str(REPO),'show',commit+':'+relative+'/SHA256SUMS'])
    require(seal == expected,'collector Git seal differs')
    results = {}
    for line in seal.decode().splitlines():
        digest,name = line.split('  ',1)
        require(not Path(name).is_absolute() and '..' not in Path(name).parts,'collector seal path escapes')
        raw = (directory/name).read_bytes()
        require(sha(raw) == digest,'collector file seal differs: '+name)
        results[name] = raw
    results['SHA256SUMS'] = seal
    return results


def load():
    files = {}
    def add(name, raw, digest=None):
        require(not Path(name).is_absolute() and '..' not in Path(name).parts,'source destination escapes')
        if digest is not None: require(sha(raw) == digest,'source hash differs: '+name)
        require(name not in files,'duplicate source destination')
        files[name] = raw
    packets = [
      ('pop',REFERENCE/'2026-10-16-pr330-auth-pop-runner-closure',POP_COMMIT),
      ('runner',REFERENCE/'2026-10-16-pr330-official-runner-source-closure',RUNNER_COMMIT),
      ('image',REFERENCE/'2026-10-16-pr330-418-official-static-source-completion',RUNNER_COMMIT),
    ]
    reports = {}
    for name,raw in preceding_sources().items(): add('preceding/'+name,raw)
    for label,directory,commit in packets:
        reports[label] = sealed_packet(directory,commit)
        for name,raw in reports[label].items(): add('references/'+label+'/'+name,raw)
    old_raw = (ORIGINAL/'manifest.json').read_bytes()
    require(sha(old_raw) == ORIGINAL_MANIFEST,'original manifest drift')
    old = json.loads(old_raw)
    original_inventory = {}
    for name,digest in old['files'].items():
        path = ORIGINAL/name
        raw = path.read_bytes()
        require(sha(raw) == digest and path.stat().st_mode & 0o777 == 0o600,'original input drift: '+name)
        original_inventory[name] = {'sha256':digest,'mode':path.stat().st_mode & 0o777}
        if name.startswith(('inputs/migrations/','inputs/sql/')) or name.endswith('baseline418-migrations.tsv'):
            add(name.removeprefix('inputs/'),raw,digest)
    add('references/original-manifest.json',old_raw)
    old_packet = 'docs/reviews/2026-10-16-pr330-418-bootstrap/'
    old_evidence_raw = subprocess.check_output(['/usr/bin/git','-C',str(REPO),'show',
      'f8249237a718220cea9fcb3da0cd92de4f886583:'+old_packet+'evidence.json'])
    require((REPO/old_packet/'evidence.json').read_bytes()==old_evidence_raw,'original public evidence drift')
    prior_evidence=json.loads(old_evidence_raw)
    add('references/original-evidence.json',old_evidence_raw)
    prior_private={}
    for trial in prior_evidence['trials']:
        prior_private['controls/'+trial['trial']+'/result.json']=trial['sha256']
    for trial in prior_evidence['failedTrials']:
        prefix=trial['trial']+'/'
        prior_private[prefix+'manifest.json']=trial['manifestSha256']
        prior_private[prefix+'failure.json']=trial['failureReceiptSha256']
        prior_private[prefix+'failure-correction.json']=trial['correctionReceiptSha256']
        prior_private.update({prefix+name:digest for name,digest in trial['codeHashes'].items()})
    for name,digest in prior_private.items():
        require(sha((ORIGINAL/name).read_bytes())==digest,'original failed/control trial drift')
    auth = json.loads(reports['pop']['auth-inputs.json'])
    require(auth['authCommit'] == AUTH_COMMIT and auth['popCommit'] == POP_REV,'Auth/Pop revision differs')
    versions = [r['version'] for r in auth['migrations']]
    require(len(versions) == 70 and len(set(versions)) == 70 and versions == sorted(versions) and versions[0] == '00',
            'Auth exact string order differs')
    pg = json.loads(reports['image']['source-manifest.json'])['images']['pg']
    require(pg['image']['id'] == PG_IMAGE,'cached PG image differs')
    image_files = {}
    for name,item in pg['files'].items():
        require(item['type'] == '0','unresolved PG source type')
        raw = (FIRST/pg['trial']/'sources'/name).read_bytes()
        add('pg/'+name,raw,item['sha256'])
        image_files[name] = item
    init_name = 'docker-entrypoint-initdb.d/init-scripts/00000000000001-auth-schema.sql'
    init = files['pg/'+init_name].decode()
    seed_block = re.search(r'INSERT INTO auth\.schema_migrations \(version\)\s*VALUES\s*(.*?);',init,re.S)
    require(seed_block is not None,'PG seven static seeds absent')
    seeds = re.findall(r"\('([0-9]+)'\)",seed_block.group(1))
    require(len(seeds) == 7 and seeds == auth['initialStaticPGVersions'] and not set(seeds)&set(versions),
            'PG seven seed strings differ')
    for row in auth['migrations']:
        name = row['file']
        raw = (FIRST/'auth-03/sources/usr/local/etc/auth/migrations'/name).read_bytes()
        result = render(raw)
        require(blob(raw) == row['gitBlob'] and len(raw) == row['sourceBytes'],'Auth original Git blob differs')
        add('auth/original/'+name,raw,row['sourceSha256'])
        add('auth/rendered/'+name,result,row['renderedSha256'])
        require(result == (POP/'rendered-auth'/name).read_bytes(),'Auth rendered collector parity differs')
    pop = json.loads(reports['pop']['source-integrity.json'])
    module = json.loads(reports['pop']['module-integrity.json'])
    require(pop['popCommit'] == POP_REV and pop['tree'] == POP_TREE and len(pop['sources']) == 27,'Pop source pins differ')
    require(module['moduleH1'] == 'h1:eUDBaZcb0gYrmFnKwpuTEUA7t5ZHqNfvS4POqJYXDZY=' and
            module['goModH1'] == 'h1:1n7jAmI1i7fxuXPZjZb0VBPQDbksRtCoFnrDV5IsvaI=','Pop module checksums differ')
    for row in pop['sources']:
        raw = (POP/'public'/('pop-'+row['path'])/'body').read_bytes()
        require(blob(raw) == row['gitBlob'],'Pop Git blob differs')
        add('pop/'+row['path'],raw,row['sha256'])
    cli = (RUNNER/'official-history.sql').read_bytes()
    add('cli/official-history.sql',cli,'7a6860c66954ef75efb5281f13193a650af0c7433466a7317f1850c059c0fde7')
    official = json.loads(reports['runner']['official-sources.json'])
    response_paths = {}
    for receipt_path in (RUNNER/'public').glob('*/receipt.json'):
        receipt = json.loads(receipt_path.read_text())
        if receipt.get('url') in {r['url'] for r in official['sources']}:
            require(receipt['url'] not in response_paths,'duplicate official response identity')
            response_paths[receipt['url']] = receipt_path.parent/'body'
    for row in official['sources']:
        require(row['url'] in response_paths,'official source response absent')
        path = response_paths[row['url']]
        raw = path.read_bytes()
        require(blob(raw) == row['gitBlob'],'official runner Git blob differs')
        add('official/'+row['repository']+'/'+row['path'],raw,row['sha256'])
    history_src = files['official/cli/apps/cli-go/pkg/migration/history.go'].decode()
    constants = {k:json.loads(v) for k,v in re.findall(r'^\s*([A-Z_]+)\s*=\s*("[^"\n]*")\s*$',history_src,re.M)}
    ddl = '\n'.join(constants[k]+';' for k in ['CREATE_VERSION_SCHEMA','CREATE_VERSION_TABLE','ADD_STATEMENTS_COLUMN','ADD_NAME_COLUMN'])+'\n'
    require(cli.decode().endswith(ddl),'CLI four literal DDL derivation differs')
    storage_manifest = json.loads(reports['image']['source-manifest.json'])['images']['storage']
    order = json.loads(reports['image']['storage-order.json'])['migrations']
    require([r['id'] for r in order] == list(range(61)),'Storage numeric 0..60 order differs')
    storage = []
    for row in order:
        name = row['fileName']
        original = ('app/node_modules/postgres-migrations/dist/migrations/'+name) if row['id'] == 0 else 'app/migrations/tenant/'+name
        meta = storage_manifest['files'][original]
        raw = (FIRST/storage_manifest['trial']/'sources'/original).read_bytes()
        require(hashlib.sha1(name.encode()+raw).hexdigest() == row['hash'],'Storage original filename/SQL hash differs')
        add('storage/sql/'+name,raw,meta['sha256'])
        effective,ignored,transaction = storage_effective(raw)
        storage.append(row|{'sha256':sha(raw),'ignored':ignored,'transaction':transaction,'effectiveSha256':sha(effective.encode())})
    # The entire previously sourced graph is sealed, but never imported. This
    # includes the library, Pino worker, timer and 12h timeout evidence.
    for capture in [storage_manifest,*json.loads(reports['runner']['cached-sources.json']).values()]:
        if not capture['files']: continue
        trial = capture.get('trial')
        if trial is None:
            all_captures = json.loads(reports['runner']['cached-sources.json'])
            trial = next(k for k,v in all_captures.items() if v == capture)
            source_root = RUNNER/trial/'sources'
        else: source_root = FIRST/trial/'sources'
        for name,item in capture['files'].items():
            dest = 'storage/graph/'+name
            raw = (source_root/name).read_bytes()
            if dest in files:
                require(files[dest] == raw,'overlapping Storage source differs')
            else: add(dest,raw,item['sha256'])
    expected = sorted(set(seeds)|set(versions))
    require(expected == auth['expectedInstalledVersionsConditionalOnSuccess'] and len(expected) == 77,'conditional Auth77 set differs')
    profile = {'schema':'openplan.418-bootstrap-mechanical-source-bindings.v2',
      'construction':'declared-custom-psql-reference-fixture','collectorCommits':[POP_COMMIT,RUNNER_COMMIT],
      'round3':{'predecessorCommit':R2_COMMIT,'reviewCommit':REVIEW_COMMIT,
                'reviewDisposition':'REVISE_BEFORE_NATIVE_ADMISSION','newReviewRequired':True},
      'round4':{'predecessorCommit':R3_COMMIT,'reviewCommit':REVIEW3_COMMIT,
                'reviewDisposition':'REVISE_BEFORE_NATIVE_ADMISSION','newReviewRequired':True},
      'pgImage':PG_IMAGE,'pgFiles':image_files,'pgCommand':pg['image']['command'],'pgEntrypoint':pg['image']['entrypoint'],
      'absentPGPaths':['/etc/migrations','/etc/postgresql.schema.sql'],
      'auth':auth,'storage':storage,'storageImage':storage_manifest['image']['id'],
      'popModule':module,'popRevision':POP_REV,'popTree':POP_TREE,'cliRevision':CLI_REV,
      'httpR2':{'approval':HTTP_APPROVAL,'manifestSha256':HTTP_MANIFEST},
      'preservedOriginal':{'manifestSha256':ORIGINAL_MANIFEST,'files':original_inventory,
                           'failedAndControlReceipts':prior_private},
      'sourceFiles':{name:sha(raw) for name,raw in files.items()},
      'unresolvedNative':['startup','SQL parsing/execution','role/ownership/grants','histories/transactions',
                          'psql protocol and commit ACK','Auth/Storage/CLI binary parity','clean-install acceptance']}
    return profile,files

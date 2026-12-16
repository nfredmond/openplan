"""One manual, synthetic, loopback-only rehearsal. Never install on a shared host."""
import base64, datetime, hashlib, json, os, re, secrets, shutil, subprocess as sp
import sys, time, tomllib, urllib.request
from pathlib import Path

CHECKS = Path(__file__).resolve().parent
ROOT = CHECKS.parent
REPO = ROOT / 'application'
APP = REPO / 'openplan'
STACK = CHECKS / 'stack'
OUTPUT = ROOT / 'evidence'
PIN = 'fd561c7f52381ba9e70b7612227267f4e6924a12'
TREE = '16b3eb56310794784f587680bf1d184f9f5eb9d2'
VERSION = '20261212022752'
MIGRATION = VERSION + '_reimbursement_retention_and_ceiling.sql'
MIGRATION_HASH = '0030d9a0889c965d161ab5dd52e5fdb9547f9552eee7569eab6c7b139c732517'
COUNT = 459
BACKUP = os.environ.get('SCOPE') == 'backup461'
if os.environ.get('SCOPE') in ('controls', 'recipient461', 'delivery', 'queue','backup461','public461','review461','overview461'):
    PIN = '374216c698dfae0e0caae86ac26a9b3aa3aef6a6'
    TREE = '8b0329cc298c35096014e313505bdeaecc23a6a5'
    VERSION = '20261215000200'
    MIGRATION = VERSION + '_measure_allocation_cap_custody.sql'
    MIGRATION_HASH = 'b019332389ff526e8269b2e6366a084b9016d343f2a1a1461abeadde69eb913d'
    COUNT = 461
OVERVIEW = os.environ.get('SCOPE') == 'overview461'
REVIEW = os.environ.get('SCOPE') == 'review461'
if OVERVIEW:
    PIN = 'f19a07b21d86687a0f82835f6e3ca79e3583d919'
    TREE = '5d1fc1eae5c4782ab6a57fa08ace137121d0b8fe'
if REVIEW:
    PIN = 'f19a07b21d86687a0f82835f6e3ca79e3583d919'
    TREE = '5d1fc1eae5c4782ab6a57fa08ace137121d0b8fe'
PUBLIC = os.environ.get('SCOPE') == 'public461'
if PUBLIC:
    PIN = '830e20f9cbe5298858538a954d80a633b3d81dec'
    TREE = '57aa21165ffc2c1f2e61d8cc8920525f114e3905'
if BACKUP:
    PIN = 'f84af3586d03cd62444f156dea8f97873014d970'
    TREE = '15366061c2c7ff8f4077f33d647237ca24434d68'
MEASURE_SQL = os.environ.get('SCOPE') == 'measuresql'
if MEASURE_SQL:
    PIN = 'ec7f1abc34977b73a58e654651f1f2d01af535fb'
    TREE = '24a53544fe765e75a6c1c450fa168bb916478a33'
    VERSION = '20261215000200'
    MIGRATION = VERSION + '_measure_allocation_cap_custody.sql'
    MIGRATION_HASH = 'b019332389ff526e8269b2e6366a084b9016d343f2a1a1461abeadde69eb913d'
    COUNT = 461
AWARD_SQL = os.environ.get('SCOPE') == 'datesql'
AWARD_PACKET = os.environ.get('SCOPE') == 'awardsql'
STALE = os.environ.get('SCOPE') == 'award-stale462'
PROJECT_RUN = STALE or os.environ.get('SCOPE') == 'projects462'
GRANT_BUILD = PROJECT_RUN or os.environ.get('SCOPE') == 'awards462'
OVERLAP = os.environ.get('SCOPE') == 'overlap'
if AWARD_SQL or AWARD_PACKET or GRANT_BUILD or OVERLAP:
    PIN = '4ef6f364a04e10cb4caed61f1a5baaeb1c3a3eae'
    TREE = 'f825dadfaab3d9dcb9a0c23be971414a0ba8ec34'
    VERSION = '20261215000300'
    MIGRATION = VERSION + '_award_workspace_payment_dates.sql'
    MIGRATION_HASH = '720cb75df3c352ddf22196ccef998e73123f0bfa529d395dd2cd47cb6a443a3c'
    COUNT = 462
if AWARD_PACKET:
    PIN = '3c689c027edebf3cd8269c694a785c287ee92f65'
    TREE = 'b45745e7985d78979209c37ce474ae535c1fe07e'
if OVERLAP:
    PIN = 'fb23be3114250103cf8a13e62420f611d3103980'
    TREE = '4423cc6518f2ff25fdc0f292ab0a787d99e2ef61'
if GRANT_BUILD:
    PIN = '64f89d5ba534fc4b337b114f1db7f82be32e2c19'
    TREE = 'c5ba7804ddc1432a229d166960a880947aaa873b'
if os.environ.get('SCOPE')=='dateapp':
    PIN = '64f89d5ba534fc4b337b114f1db7f82be32e2c19'
    TREE = 'c5ba7804ddc1432a229d166960a880947aaa873b'
if os.environ.get('SCOPE')=='awards':
    PIN = '7ce63b7a54a1ab3807afb323349a30d376abae13'
    TREE = 'bdd87448069d0d10862942701d8c3d087712eea4'
if os.environ.get('SCOPE')=='report458':
    # The report-only deployment candidate runs against its own predecessor catalog.
    PIN = 'c2418c28668fe1619961f72b7a7419306e19ff33'
    TREE = '52ae12c06a9ecc402d46660a50215e8b82c8edcc'
    VERSION = '20261117000200'
    MIGRATION = '20261117000200_reimbursement_dates_and_numbers.sql'
    MIGRATION_HASH = '8f037787c2cd570dd0a569ce8f103deb622ce2416cba6d2a0f8f5175c14e3d61'
    COUNT = 458
ORIGIN = 'http://localhost:3590'
API = 'http://127.0.0.1:58591'
MAIL = 'http://127.0.0.1:58594'
PROJECT = 'award1212'
LABEL = 'ci' + os.environ.get('GITHUB_RUN_ID', '') + 'a' + os.environ.get('GITHUB_RUN_ATTEMPT', '')
CLI = APP / 'node_modules/.bin/supabase'
ENV = {k: os.environ[k] for k in ('PATH','HOME','USER','LANG','TMPDIR','XDG_RUNTIME_DIR') if k in os.environ}
ENV.update(CI='true', NEXT_TELEMETRY_DISABLED='1', TZ='UTC', NODE_OPTIONS='--dns-result-order=ipv4first',
           OPENPLAN_CHROME_PATH='/usr/bin/google-chrome', CHROME_EXECUTABLE_PATH='/usr/bin/google-chrome')
receipt = dict(scope='GitHub-hosted local rehearsal with public place lookup', acceptanceClaim=False,
               executor='GitHub Actions Python, Node and Puppeteer', model=None,
               app=PIN, tree=TREE, operator=os.environ.get('GITHUB_SHA'), run=LABEL, stages=[], results={})

def require(ok, message):
    if not ok:
        raise RuntimeError(message)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def record(name):
    receipt['stages'].append([name,datetime.datetime.now(datetime.timezone.utc).isoformat()])
    (OUTPUT/'run.json').write_text(json.dumps(receipt, indent=2))
    print(name,flush=True)

def output(*args, cwd=REPO):
    return sp.check_output(args,cwd=cwd,env=ENV,stderr=sp.DEVNULL,timeout=40).decode().strip()

def launch(*args, cwd=REPO, env=ENV, seconds=90):
    return sp.run(args,cwd=cwd,env=env,stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.STDOUT,timeout=seconds).returncode

def source():
    require(output('git','rev-parse','HEAD')==PIN and output('git','rev-parse','HEAD^{tree}')==TREE,'application identity')
    require(not output('git','status','--porcelain'),'unexpected changes')
    require(not any(p for p in APP.glob('.env*') if not p.name.endswith('.example')),'environment files')
    require(digest(APP/'supabase/migrations'/MIGRATION)==MIGRATION_HASH,'migration hash')
    if COUNT in (461,462):
        claim = APP/'supabase/migrations/20261215000100_measure_claim_decision_custody.sql'
        require(digest(claim)=='f86b09ff07ddfe7805f592b0ffc37e3aba4893e5d2a180823331ec1d3111c336','claim migration hash')
        receipt['claimMigrationSha256']=digest(claim)
        if COUNT==462:
            cap=APP/'supabase/migrations/20261215000200_measure_allocation_cap_custody.sql'
            require(digest(cap)=='b019332389ff526e8269b2e6366a084b9016d343f2a1a1461abeadde69eb913d','cap migration hash')

def local_config(original):
    text='project_id = "award1212"\n'+original
    for port,local in [(54321,58591),(54322,58592),(54320,58590),(54323,58593),(54324,58594)]:
        require(text.count('port = '+str(port))==1,'unexpected port')
        text=text.replace('port = '+str(port),'port = '+str(local))
    text=text.replace('site_url = "http://127.0.0.1:3000"','site_url = "http://localhost:3590"')
    text=text.replace('additional_redirect_urls = ["https://127.0.0.1:3000"]','additional_redirect_urls = ["http://localhost:3590", "http://127.0.0.1:3590"]')
    text=text.replace('enable_confirmations = false','enable_confirmations = true',1)
    text=re.sub(r'(\[studio\][^\[]*?\nenabled = )true',r'\g<1>false',text)
    data=tomllib.loads(text)
    require(data['project_id']==PROJECT and data['api']['port']==58591 and data['db']['port']==58592,'stack identity')
    require(data['auth']['site_url']==ORIGIN and data['auth']['email']['enable_confirmations'] is True and
            data['auth']['additional_redirect_urls']==[ORIGIN,'http://127.0.0.1:3590'],'signup policy')
    require(data['inbucket']['enabled'] and data['inbucket']['port']==58594 and not data['studio']['enabled']
            and not data['auth']['email'].get('smtp',{}).get('enabled'),'mail boundary')
    return text

def prepare():
    (STACK/'supabase').mkdir(parents=True)
    config=STACK/'supabase/config.toml'
    config.write_text(local_config((APP/'supabase/config.toml').read_text()))
    migrations=APP/'supabase/migrations'
    destination=STACK/'supabase/migrations'
    if MEASURE_SQL or AWARD_PACKET:
        if AWARD_PACKET:
            from award_packet import MIGRATIONS, IMAGE
        else:
            from measure_packet import MIGRATIONS, IMAGE
        # Match the hosted capture's PostgreSQL release. Nothing links this disposable project to a host.
        version_pin=STACK/'supabase/.temp/postgres-version'
        version_pin.parent.mkdir()
        require(IMAGE=='public.ecr.aws/supabase/postgres:17.11.0.006','reviewed database image')
        version_pin.write_text(IMAGE.split(':')[-1])
        all_files=sorted(migrations.glob('*.sql'))
        newest=[version+'_'+name+'.sql' for version,name,_ in MIGRATIONS]
        before = 461 if AWARD_PACKET else 459
        require(len(all_files)==COUNT and [p.name for p in all_files[-len(newest):]]==newest,'catalog source files')
        require(all(p.is_file() and not p.is_symlink() for p in all_files),'ordinary migrations only')
        destination.mkdir()
        for p in all_files[:before]:
            shutil.copyfile(p,destination/p.name)
            require(digest(p)==digest(destination/p.name),'source migration copy')
        receipt.update(scope='Synthetic database installation and rollback checks on a private copy',
                       executor='GitHub Actions Python and PostgreSQL',configSha256=digest(config),migrationSha256=MIGRATION_HASH)
        return
    shutil.copytree(migrations,destination)
    if AWARD_SQL or GRANT_BUILD or OVERLAP:
        pg=STACK/'supabase/.temp/postgres-version'
        pg.parent.mkdir()
        pg.write_text('17.11.0.006')
        if AWARD_SQL or OVERLAP:
            receipt.update(scope='Isolated PostgreSQL reimbursement dates',configSha256=digest(config),migrationSha256=MIGRATION_HASH)
            return
    receipt['configSha256']=digest(config)
    receipt['migrationSha256']=MIGRATION_HASH
    county=REPO/'qa-harness/fixtures/award-job-rehearsal-inputs.json'
    (CHECKS/'fixtures').mkdir()
    shutil.copyfile(county,OUTPUT/'county.json')
    for short,place,query,role,kind,zone in [
        ('klamath-falls-or','Klamath Falls','Klamath Falls, OR','city','city','America/Los_Angeles'),
        ('pine-ridge-reservation-ne-sd','Pine Ridge Reservation','Pine Ridge Reservation, NE-SD','tribal-area','aiannh','America/Denver')]:
        values=json.loads(county.read_text().replace('Plumas County',place))
        require(values.get('rehearsal') is True,'demonstration only')
        values.update(role=role,placeKind=kind,placeQuery=query,timeZone=zone,
                      secondOrganization='Second account demonstration workspace for the '+role.replace('-',' ')+' rehearsal')
        fixture=CHECKS/'fixtures'/(short+'.rehearsal-inputs.json')
        fixture.write_text(json.dumps(values,indent=2)+'\n')
        shutil.copyfile(fixture,OUTPUT/(role+'.json'))

def verify_catalog(installed, expected, count, version):
    require(len(expected)==count and expected[-1].startswith(version+'_'),'migration file count')
    require(all(re.fullmatch('[0-9]{14}_[a-zA-Z0-9_]+', name) for name in expected)
            and len({name[:14] for name in expected})==count,'migration file identity')
    require(installed.splitlines()==expected,'installed migration versions and names')
    return hashlib.sha256('\n'.join(installed.splitlines()).encode()).hexdigest()

def check_db():
    auth='supabase_auth_'+PROJECT
    names=output('docker','ps','--filter','label=com.supabase.cli.project='+PROJECT,'--format','{{.Names}}').splitlines()
    require(all('supabase_'+service+'_'+PROJECT in names for service in ('db','auth','kong','rest','storage','inbucket')),'missing service')
    auth_env=dict(pair.split('=',1) for pair in json.loads(output('docker','inspect',auth,'--format','{{json .Config.Env}}')) if '=' in pair)
    require(auth_env.get('GOTRUE_MAILER_AUTOCONFIRM','false')=='false' and
            auth_env.get('GOTRUE_SMTP_HOST') in ('supabase_inbucket_award1212','inbucket','mailpit','127.0.0.1'),'mail isolation')
    sql='select count(*),max(version) from supabase_migrations.schema_migrations'
    result=output('docker','exec','supabase_db_'+PROJECT,'psql','-XAt','-U','postgres','-d','postgres','-c',sql)
    count, version = (459, '20261212022752') if MEASURE_SQL else (COUNT, VERSION)
    if AWARD_PACKET:
        count, version = 461, '20261215000200'
    require(result==str(count)+'|'+version,'catalog')
    expected=sorted(p.stem for p in (APP/'supabase/migrations').glob('*.sql'))
    statement="select version || '_' || coalesce(name, '') from supabase_migrations.schema_migrations order by version"
    installed=output('docker','exec','supabase_db_'+PROJECT,'psql','-XAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres','-c',statement)
    if MEASURE_SQL:
        require(len(expected)==461 and expected[-3].startswith('20261212022752_'),'predecessor position')
        expected=expected[:-2]
    if AWARD_PACKET:
        require(len(expected)==462 and expected[-2].startswith('20261215000200_'),'award predecessor position')
        expected=expected[:-1]
    receipt['catalogSha256']=verify_catalog(installed,expected,count,version)
    receipt['catalog']=result

def app_environment():
    status=json.loads(output(CLI,'status','--workdir',STACK,'-o','json',cwd=APP))
    require(status['API_URL']==API,'unexpected local stack')
    return dict(ENV,NEXT_PUBLIC_SITE_URL=ORIGIN,NEXT_PUBLIC_SUPABASE_URL=API,
        NEXT_PUBLIC_SUPABASE_ANON_KEY=status['ANON_KEY'],SUPABASE_SERVICE_ROLE_KEY=status['SERVICE_ROLE_KEY'],
        OPENPLAN_INTEGRATION_ENCRYPTION_KEY=base64.b64encode(secrets.token_bytes(32)).decode(),
        OPENPLAN_COMMIT_SHA=PIN,NODE_ENV='production')

def health(web,build):
    require(web.poll() is None and (APP/'.next/BUILD_ID').read_text().strip()==build,'web identity')
    listeners=output('ss','-Hltnp','sport = :3590').splitlines()
    require(len(listeners)==1 and '127.0.0.1:3590' in listeners[0] and ('pid='+str(web.pid)+',') in listeners[0],'listener')
    with urllib.request.urlopen(ORIGIN+'/api/health',timeout=12) as response:
        require(response.status==200 and response.url==ORIGIN+'/api/health','health URL')
        body=json.loads(response.read(32768))
    d=body['deployment']
    require(body['status']=='ok' and d['commit']==PIN[:12] and d['migrations']==dict(expected=COUNT,latest=VERSION),'health')
    receipt['server']={'pid':web.pid,'commit':d['commit'],'build':build}

def recipient_output_path(rel):
    name = rel.as_posix()
    if name in {'observations.json', 'offline-verification.json',
                'generated-setup.cjs.txt', 'generated-signup.cjs.txt',
                'artifacts/first-open-dom.html', 'artifacts/annual-statement.html',
                'artifacts/annual-statement.txt'}:
        return True
    return bool(re.fullmatch(
        r'screens/[a-z0-9][a-z0-9-]*-(?:1440|390)-(?:normal|unrolled)\.png', name)
        or re.fullmatch(
        r'pages/[a-z0-9][a-z0-9-]*-(?:1440|390)-(?:axe|bounds)\.json', name))

def recipient_complete(result, folder, receipt_build):
    if (result.get('schema') != 'private.recipient-browser.observations.v1'
            or result.get('completed') is not True
            or result.get('acceptanceClaim') is not False
            or result.get('executor', {}).get('model', 'missing') is not None
            or any(result.get(key) != [] for key in ('findings','blockedRequests'))):
        return False
    if BACKUP:
        from backup_review import verify
        if not verify(result, ORIGIN):
            return False
    elif result.get('httpErrors')!=[] or any(row.get('kind') in ('error','pageerror') for row in result.get('console', [])):
        return False
    reviews = [entry for entry in result.get('comparisons',[]) if entry.get('kind') == 'decision-review']
    expected = [('submitted','Submit claim','Confirm submission',390),
                ('under_review','Start review','Confirm review',1440),
                ('approved','Approve claim','Confirm approval',1440),
                ('paid','Mark paid','Confirm payment',390),
                ('denied','Deny claim','Confirm denial',390)]
    if len(reviews) != len(expected):
        return False
    for review,(status,action,confirmation,width) in zip(reviews,expected):
        writes, tabs = review.get('writes',[]), review.get('tabStops',[])
        if (review.get('status') != status or review.get('confirmedWidth') != width
                or review.get('after') != dict(tag='ARTICLE', sameClaim=True, named=True, scoped=True,
                    visible=True, feedback=True, badge=status.replace('_', ' ').capitalize(), stable=True)
                or len(writes) != 1 or writes[0].get('method') != 'PATCH'
                or review.get('openings') != [dict(width=w,via=via,focused=True,scoped=True,action=action,confirmation=confirmation,
                    purpose='Synthetic later access' if status=='denied' else 'Synthetic prior streets',cleared=True)
                    for w,via in [(1440,'click'),(390,'Enter'),(390,'Enter')]]
                or review.get('cancellations') != [dict(width=1440,via='Escape',returned=True,cleared=True),dict(width=390,via='Cancel',returned=True,cleared=True)]
                or not tabs or not all(t.get('inside') is True for t in tabs)
                or tabs[-1].get('final') is not True or tabs[-1].get('tag') != 'BUTTON'):
            return False
    clicks = [entry for entry in result.get('responses',[]) if entry.get('kind') == 'visible-action'
              and entry.get('label') not in ('Save','Apply the ordinance')]
    if [(r.get('label'), r.get('via'), r.get('width')) for r in clicks] != [
            row for _,action,confirm,width in expected for row in [
                (action,'click',1440), (action,'Enter',390), ('Cancel','click',390), (action,'Enter',390), (confirm,'Enter',width)]]:
        return False
    if any([r.get(k) for k in ['activations','trusted','intended','keyboard']] != [1,1,1,int(r.get('via')=='Enter')]
           or r.get('frames',0) < 4 for r in clicks):
        return False
    items = result.get('artifacts', [])
    if len(items) != 1 or items[0].get('file') != 'artifacts/annual-statement.html':
        return False
    item = items[0]
    first = item.get('firstDom', {})
    if first.get('file') != 'artifacts/first-open-dom.html':
        return False
    original = folder/first['file']
    if (not original.is_file() or original.stat().st_size < 1000
            or original.stat().st_size != first.get('bytes') or digest(original) != first.get('sha256')):
        return False
    statement = folder/item['file']
    if (not statement.is_file() or statement.stat().st_size < 1000
            or statement.stat().st_size != item.get('bytes')
            or digest(statement) != item.get('sha256')):
        return False
    if result.get('environment', {}).get('commit') != PIN or result['environment'].get('buildId') != receipt_build:
        return False
    expected_pairs = {(slug, width) for slug in (
        'program-guided-review', 'periods-and-receipts', 'later-period-categories',
        'earlier-period-categories', 'draft-claim', 'submitted-claims', 'final-ledger',
        'actual-annual-statement', 'phone-navigation-return') for width in (1440, 390)}
    pairs = [(row.get('screen'), row.get('width')) for row in result.get('screens', [])]
    decision_pairs = [(row['screen'], row['width']) for row in result['screens'] if str(row.get('screen','')).startswith('decision-')]
    if len(decision_pairs) != 10 or any(row.get('reviewVisible') is not True for row in result['screens']
                                       if str(row.get('screen','')).startswith('decision-')):
        return False
    for status,_,_,_ in expected:
        lane = 'later' if status == 'denied' else 'prior'
        widths = sorted(w for slug,w in decision_pairs if slug.startswith('decision-'+lane+'-') and slug.endswith('-'+status.replace('_','-')))
        if widths != [390,1440]:
            return False
    if not expected_pairs.issubset(pairs) or len(pairs) != len(set(pairs)):
        return False
    required = {'observations.json', 'offline-verification.json',
                'generated-setup.cjs.txt', 'generated-signup.cjs.txt',
                'artifacts/first-open-dom.html', 'artifacts/annual-statement.html', 'artifacts/annual-statement.txt'}
    for row in result['screens']:
        slug, width = row.get('screen'), row.get('width')
        if (not isinstance(slug, str)
                or not re.fullmatch(r'[a-z0-9][a-z0-9-]*', slug)
                or width not in (1440, 390)):
            return False
        required.update({f'screens/{slug}-{width}-{kind}.png'
                         for kind in ('normal', 'unrolled')})
        required.update({f'pages/{slug}-{width}-{kind}.json'
                         for kind in ('axe', 'bounds')})
    if not all((folder/name).is_file() and (folder/name).stat().st_size > 0
               for name in required):
        return False
    for name in required:
        f = folder/name
        if f.suffix == '.png' and f.read_bytes()[:8] != b'\x89PNG\r\n\x1a\n':
            return False
    receipt = json.loads((folder/'offline-verification.json').read_bytes())
    if BACKUP and receipt.get('backup')!=dict(cases=62,guard=105):
        return False
    return (receipt.get('passed') is True
            and receipt.get('acceptanceClaim') is False
            and receipt.get('count', 0) == len(receipt.get('cases', [])) >= 196
            and all(case.get('passed') is True for case in receipt['cases'])
            and digest(folder/'generated-setup.cjs.txt')
                == result.get('generatedSetupSha256')
            and digest(folder/'generated-signup.cjs.txt')
                == result.get('generatedSignupSha256'))

def save_files(role,folder):
    destination=OUTPUT/role
    destination.mkdir()
    hashes={}
    # Mail relay files, logs, environment, cookies and server output are never artifacts.
    for p in sorted(folder.rglob('*')):
        if p.is_symlink() or not p.is_file() or p.suffix.lower() not in ('.json','.pdf','.png','.html','.txt'):
            continue
        rel=p.relative_to(folder)
        if role=='recipient':
            if not recipient_output_path(rel): continue
        elif rel.parts[0]=='pdf-renderings':
            if role!='finance' or not re.fullmatch(r'pdf-renderings/(retained|exception)-[1-8]\.png',rel.as_posix()):
                continue
        elif rel.parts[0] not in ('pages','screens','console','downloads','artifacts','observations.json','journey-'+role+'.json'):
            continue
        require(p.resolve().is_relative_to(folder.resolve()),'output path')
        dest=destination/rel
        dest.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(p,dest)
        hashes[rel.as_posix()]=digest(dest)
    (destination/'manifest.json').write_text(json.dumps(hashes,indent=2))
    return len(hashes)

def finance_complete(result,folder):
    pdfs=result.get('pdfs',[])
    if len(pdfs)!=2 or {p.get('file') for p in pdfs}!={'downloads/retained.pdf','downloads/exception.pdf'}:
        return False
    required=set()
    for item in pdfs:
        path=folder/item['file']
        n=item.get('pages')
        if type(n)!=int or not 1<=n<=8 or item.get('engine')!='chrome' or not path.is_file() or digest(path)!=item.get('sha256'):
            return False
        for i in range(1,n+1):
            required.add(folder/'pdf-renderings'/(path.stem+'-'+str(i)+'.png'))
    return required==set((folder/'pdf-renderings').glob('*.png')) and all(
        f.stat().st_size>1800 and f.read_bytes()[:8]==b'\x89PNG\r\n\x1a\n' for f in required)

def queue_complete(result,folder):
    expected={(name,width) for name in ('queue-collapsed','queue-expanded','grant-project-target','grant-opportunity-target',
                                         'invoice-target','my-work') for width in (1440,390)}
    screens=result.get('screens',[])
    if len(screens)!=len(expected) or {(s['screen'],s['width']) for s in screens}!=expected:
        return False
    for name,width in expected:
        for kind in ('normal','full'):
            file=folder/'screens'/f'{name}-{width}-{kind}.png'
            if not file.is_file() or file.stat().st_size<1800:
                return False
            with file.open('rb') as stream:
                head=stream.read(24)
            if head[:8]!=b'\x89PNG\r\n\x1a\n' or int.from_bytes(head[16:20],'big')!=width:
                return False
            if int.from_bytes(head[20:24],'big')<900 or (kind=='normal' and int.from_bytes(head[20:24],'big')!=900):
                return False
    return True


def overview_complete(result,folder,build):
    import runpy
    verify=runpy.run_path(str(CHECKS/'review-history.py'))['verify']
    def read(sql):
        return output('docker','exec','supabase_db_award1212','psql','-XAt','-U','postgres','-d','postgres',
                      '-v','ON_ERROR_STOP=1','-c',sql)
    receipt['review']=verify(folder,result,PIN,receipt['operator'],build,LABEL,read)
    record('Checked the owner hold, full history, selected project, downloaded report and navigation controls')
    original = CHECKS/'report'/'runs'/LABEL
    for path in ('observations.json','pages/report-workspaces.json','pages/review-history.json'):
        require(digest(original/path)==digest(folder/path),'owner observation copy')
    verify_workspaces = runpy.run_path(str(CHECKS/'report-workspaces.py'))['verify']
    receipt['workspaces']=verify_workspaces(original,result,PIN,receipt['operator'],build,LABEL,read)
    for img in json.loads((original/'pages/report-workspaces.json').read_bytes())['images']:
        require(digest(folder/img['file'])==img['sha256'],'workspace image copy')
    record('Checked four owner visits and the original and second workspace records')
    path='pages/report-viewer.json'
    require(digest(original/path)==digest(folder/path),'viewer observation copy')
    verify_viewer=runpy.run_path(str(CHECKS/'report/report-viewer.py'))['verify']
    receipt['viewer']=verify_viewer(folder,result,PIN,receipt['operator'],build,LABEL,read)
    for img in json.loads((original/path).read_bytes())['images']:
        require(digest(original/img['file'])==digest(folder/img['file'])==img['sha256'],'viewer image copy')
    record('Checked two viewer visits and two fresh server denials after membership removal')
    path='pages/report-region.json'
    require(digest(original/path)==digest(folder/path),'regional observation copy')
    verify_region=runpy.run_path(str(CHECKS/'report/report-region.py'))['verify']
    receipt['region']=verify_region(folder,result,PIN,receipt['operator'],build,LABEL,read)
    for img in json.loads((original/path).read_bytes())['images']:
        require(digest(original/img['file'])==digest(folder/img['file'])==img['sha256'],'region image copy')
    record('Checked single report, regional plan evidence and exclusion of another workspace')
    return True

def regional_proof(stage, build):
    require(stage.get('completed') is True and stage.get('acceptanceClaim') is False and not stage.get('findings')
            and not stage.get('console') and not stage.get('httpErrors') and not stage.get('blockedRequests'),'regional baseline findings')
    require(stage['environment']['commit']==PIN and stage['environment']['buildId']==build
            and stage['steps'][-1]['step']=='health-end' and all(row['status']=='passed' for row in stage['steps'])
            and len(stage['health'])==3 and all(row['commit']==PIN[:12] and row['expectedMigrations']==461 and
            row['latest']==VERSION for row in stage['health']),'regional baseline health')
    require('reportCrash' not in stage and not any(row['step'].startswith('report-crash-') for row in stage['steps']),
            'regional timing')
    for name in ('report-browser.cjs','report-crash.cjs','report-crash.py','report-region.cjs','report-region.py','review-history.cjs'):
        source_path=CHECKS/'report'/name
        require(stage['sourcePins'].get(str(source_path))==digest(source_path)==
            digest(ROOT/'operator/qa-harness/isolated-rehearsal/report'/name),'regional source pin')

def proof_controls(check, value, mutations):
    import copy
    annotated=copy.deepcopy(value)
    annotated['annotation']='harmless'
    check(annotated)
    for label, mutate in mutations:
        broken=copy.deepcopy(value)
        mutate(broken)
        try: check(broken)
        except RuntimeError as e:
            require(str(e)==label,'wrong phase control refusal')
        else: raise RuntimeError('missing phase refusal')
    return 1+len(mutations)

def regional_run(args,extra,folder,build,web):
    # Pause the live, signed-in browser. The six-workspace verifier reads the original DB
    # before the seventh synthetic workspace exists. Retain its evidence for comparison.
    require(OVERVIEW and folder==CHECKS/'report/runs'/LABEL and not folder.exists() and not (OUTPUT/'report').exists(),'regional paths')
    ready=folder/'regional.ready'
    grant=folder/'regional.grant'
    isolated=ROOT/('regional-before-crash-'+LABEL)
    require(not isolated.exists() and isolated.resolve().parent==ROOT.resolve(),'fresh regional copy')
    limit=time.monotonic()+1600
    with sp.Popen(['node',*args],cwd=REPO,env=dict(ENV,**extra),stdin=sp.DEVNULL,
                  stdout=sp.DEVNULL,stderr=sp.STDOUT) as active:
        try:
            while not ready.exists():
                if active.poll() is not None:return active.returncode,None
                if time.monotonic()>limit:raise sp.TimeoutExpired('report',1600)
                time.sleep(.4)
            require(ready.is_file() and not ready.is_symlink() and ready.resolve()==ready and not grant.exists()
                    and not (folder/'pages/report-crash.json').exists() and active.poll() is None,'live regional phase')
            phaseSha=digest(folder/'observations.json')
            require(ready.read_text()==phaseSha and len(phaseSha)==64,'regional handoff')
            count=save_files('report',folder)
            saved=OUTPUT/'report'
            require(saved.resolve()==saved and count>0 and digest(saved/'observations.json')==phaseSha,'regional copy')
            first=json.loads((saved/'observations.json').read_bytes())
            regional_proof(first,build)
            firstControls=proof_controls(lambda v:regional_proof(v,build),first,[
                ('regional baseline findings',lambda v:v.update(completed=False)),
                ('regional baseline health',lambda v:v['health'][-1].update(commit='wrong')),
                ('regional timing',lambda v:v.update(reportCrash={})),
                ('regional source pin',lambda v:v['sourcePins'].update({str(CHECKS/'report/report-crash.py'):'0'*64}))])
            require(delivery_complete('report',first,saved,build) and overview_complete(first,saved,build),'pre-crash evidence')
            health(web,build)
            source()
            check_db()
            regionSha=digest(saved/'pages/report-region.json')
            require(digest(folder/'pages/report-region.json')==regionSha and digest(folder/'observations.json')==phaseSha
                    and active.poll() is None and not grant.exists(),'verified regional evidence')
            manifestSha=digest(saved/'manifest.json')
            saved.rename(isolated)
            for key,name in (('observations.json','before-crash.json'),('manifest.json','before-crash-files.json')):
                with (folder/'pages'/name).open('xb') as f:f.write((isolated/key).read_bytes())
            stamp=dict(phaseSha=phaseSha,regionSha=regionSha,manifestSha=manifestSha,files=count,controls=firstControls)
            receipt['beforeCrash']=stamp
            record('Validated six synthetic workspaces before adding crash requests')
            pending=grant.with_suffix('.pending')
            with pending.open('x') as f:json.dump([PIN,receipt['operator'],LABEL,build,phaseSha,regionSha], f)
            pending.rename(grant)
            return active.wait(timeout=max(1,limit-time.monotonic())),stamp
        except BaseException:
            if active.poll() is None:
                if ready.is_file() and not grant.exists():
                    with grant.open('x') as f:f.write('null')
                    try: active.wait(timeout=12)
                    except sp.TimeoutExpired: pass
                if active.poll() is None:
                    active.terminate()
                    try: active.wait(timeout=5)
                    except sp.TimeoutExpired: active.kill()
            raise

def crash_complete(result,folder,build,stamp):
    import runpy
    original=CHECKS/'report/runs'/LABEL
    require(stamp and stamp==receipt['beforeCrash'] and digest(folder/'pages/before-crash.json')==stamp['phaseSha']
            and digest(folder/'pages/before-crash-files.json')==stamp['manifestSha'],'regional handoff custody')
    before=json.loads((folder/'pages/before-crash.json').read_bytes())
    files=json.loads((folder/'pages/before-crash-files.json').read_bytes())
    require(len(files)==stamp['files'] and files['pages/report-region.json']==stamp['regionSha'] and
            files['observations.json']==stamp['phaseSha'],'regional manifest')
    for rel,h in files.items():
        if rel!='observations.json':
            require(digest(original/rel)==digest(folder/rel)==h,'prior regional files')
    def ordering(r):
        require(r.get('preCrash')==dict(phaseSha=stamp['phaseSha'],regionSha=stamp['regionSha'],controls=7),'prior receipt')
        for key in ('environment','sourcePins','synthetic','comparisons','screens','artifacts','reviewNav',
                    'reportWorkspaces','reportViewer','reportRegion'):
            require(r[key]==before[key],'prior observations')
        # Each of four cases per width starts at Projects. Restoring the
        # original workspace adds the ninth navigation at desktop width.
        earlier = before['responses']
        visits = [dict(kind='navigation', path='/projects', tab=None, width=width, via='visible existing link or tab')
                  for width in (1440,)*4 + (390,)*4 + (1440,)]
        require(r['responses'][:len(earlier)]==earlier, 'prior navigation')
        require(r['responses'][len(earlier):]==visits, 'crash navigation')
        n=len(before['steps'])
        phases = ['report-crash-seed'] + [
            f'report-crash-{case}-{width}' for width in (1440,390)
            for case in ('failed-only','older-pending','older-failed','completed-zero')] + ['health-crash-end']
        later = r['steps'][n:]
        require(r['steps'][:n]==before['steps'] and [s['step'] for s in later]==phases
                and all(s['status']=='passed' for s in later),'crash chronology')
        # Steps record whole seconds while browser snapshots include milliseconds.
        # Lexicographic order would put 42.518Z before 42Z.
        import datetime, re
        def clock(value):
            require(isinstance(value,str) and re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z',value),'crash clock')
            try:
                return datetime.datetime.fromisoformat(value[:-1]+'+00:00')
            except ValueError:
                raise RuntimeError('crash clock') from None
        times = [clock(before['endedAt'])] + [clock(s[k]) for s in later for k in ('startedAt','endedAt')] + [clock(r['endedAt'])]
        require(times==sorted(times),'crash chronology')
        require(r['health'][:-1]==before['health'] and r['health'][-1]['commit']==PIN[:12] and
                r['health'][-1]['expectedMigrations']==461 and r['health'][-1]['latest']==VERSION and
                not any(r[key] for key in ('blockedRequests','console','httpErrors','findings')),'crash health')
    ordering(result)
    n=proof_controls(ordering,result,[
        ('prior receipt',lambda v:v['preCrash'].update(regionSha='0'*64)),
        ('prior observations',lambda v:v['sourcePins'].clear()),
        ('prior navigation',lambda v:v['responses'][0].update(path='/different')),
        ('crash navigation',lambda v:v['responses'].pop()),
        ('crash navigation',lambda v:v['responses'][-1].update(path='/different')),
        ('crash navigation',lambda v:v['responses'][-2].update(width=1440)),
        ('crash navigation',lambda v:v['responses'][-3].update(via='typed')),
        ('crash navigation',lambda v:v['responses'].append(v['responses'][-1].copy())),
        ('crash chronology',lambda v:v['steps'].pop()),
        ('crash chronology',lambda v:v['steps'][-3].update(step=v['steps'][-2]['step'])),
        ('crash chronology',lambda v:v['steps'][-1].update(startedAt='2000-01-01T00:00:00Z')),
        ('crash chronology',lambda v:v.update(endedAt='2000-01-01T00:00:00.900Z')),
        ('crash clock',lambda v:v['steps'][-2].update(endedAt='2026-13-01T00:00:00Z')),
        ('crash clock',lambda v:v['steps'][-2].update(endedAt='missing')),
        ('crash health',lambda v:v['health'][-1].update(expectedMigrations=462))])
    path='pages/report-crash.json'
    require(digest(original/'observations.json')==digest(folder/'observations.json') and
            digest(original/path)==digest(folder/path),'crash evidence copy')
    verify=runpy.run_path(str(CHECKS/'report/report-crash.py'))['verify']
    receipt['crash']=verify(folder,result,PIN,receipt['operator'],build,LABEL,grant_read,stamp['regionSha'])
    for img in json.loads((folder/path).read_bytes())['images']:
        require(digest(original/img['file'])==digest(folder/img['file'])==img['sha256'],'crash image copy')
    receipt['crash']['sequenceControls']=n
    record('Checked failed, pending, older completed and empty crash evidence at both widths')
    return True

def delivery_complete(role,result,folder,build):
    if role=='county':
        for point in ('open','closed'):
            file=folder/'pages'/('follow-'+point+'.json')
            if not file.is_file():return False
            sample=json.loads(file.read_bytes())
            if (sample.get('ok') is not True or sample.get('claim') is not False or sample.get('point')!=point
                    or sample.get('app')!=PIN or sample.get('operator')!=digest(CHECKS/'follow.cjs')
                    or sample.get('source')!=digest(REPO/'qa-harness/award-job-journey.js') or sample.get('rules')!=[]):return False
            wanted={(s,w,m) for s in ('grants-awards','invoices-register') for w in (390,1440) for m in ('light','dark')}
            obs=sample.get('observed',[])
            if len(obs)!=8 or {(x.get('surface'),x.get('width'),x.get('mode')) for x in obs}!=wanted:return False
            for o in obs:
                expected=['INV-2A','PROBE-OVER-CEILING'] if point=='open' else ['PROBE-OVER-CEILING']
                if sorted(r.get('number') for r in o['active'])!=expected:return False
                if o['surface']=='invoices-register' and sorted(r['number'] for r in o['history'])!=['INV-1','INV-2','INV-2A','PROBE-OVER-CEILING']:return False
                slug='follow-'+point+'-'+o['surface']+'-'+str(o['width'])+'-'+o['mode']
                screen=folder/'screens'/(slug+'.png')
                if not image_size(screen,o['width']):return False
                log=folder/'console'/(slug+'.txt')
                if not log.is_file() or log.read_bytes():return False
        return True
    identity=result.get('environment',{})
    if (identity.get('commit')!=PIN or identity.get('buildId')!=build or result.get('blockedRequests')!=[]
            or result.get('httpErrors')!=[] or any(row.get('kind') in ('error','pageerror') for row in result.get('console',[]))):
        return False
    if role=='queue':
        expected={'key-'+name+'-'+str(w)+'.png':w for w in (1440,390) for name in ('overflow','project','opportunity','invoice','work')}
        observed=[r.get('image') for r in result['responses'] if r.get('kind')=='keyboard-activation']
        return (queue_complete(result,folder) and len(observed)==10 and set(observed)==set(expected)
                and all(image_size(folder/'screens'/name,w) for name,w in expected.items()))
    if role!='report':return False
    names={'landing','legal','help'}
    rows=[r for r in result.get('comparisons',[]) if r.get('kind')=='disclosure']
    source_links=[r for r in result.get('comparisons',[]) if r.get('kind')=='source-navigation']
    github='https://github.com/nfredmond/openplan'
    expected=[['Source repository',github],['Apache-2.0 license text',github+'/blob/main/LICENSE']]
    if (len(source_links)!=2 or {r.get('width') for r in source_links}!={390,1440}
            or any(r.get('links')!=expected for r in source_links)):return False
    for row in result['screens']:
        if row.get('screen')=='disclosure-landing':
            if ('aria-prohibited-attr' in row['incompleteRules']
                    or any(v['id']=='aria-prohibited-attr' for v in row['violations'])):return False
    if len(rows)!=6 or {(r.get('surface'),r.get('width')) for r in rows}!={(n,w) for n in names for w in (1440,390)}:return False
    if len([s for s in result['steps'] if s['step']=='public-and-help-limitations' and s['status']=='passed'])!=1:return False
    pictures=[(p['screen'],p['width']) for p in result['screens']]
    pairs={(n,w) for n in ['disclosure-'+s for s in names]+['initial-actual-html','regenerated-actual-html','changed-project','changed-projects'] for w in (1440,390)}
    if len(pictures)!=len(set(pictures)) or not pairs.issubset(pictures):return False
    for name,w in pictures:
        if not re.fullmatch('[a-z0-9-]+',name) or w not in (390,1440):return False
        for suffix in ('normal','unrolled'):
            if not image_size(folder/'screens'/f'{name}-{w}-{suffix}.png',w):return False
        for item in ('axe','bounds'):
            if not (folder/'pages'/f'{name}-{w}-{item}.json').is_file():return False
    reports=result.get('artifacts',[])
    if len(reports)!=2 or {r.get('phase') for r in reports}!={'initial','regenerated'}:return False
    for r in reports:
        file='downloads/'+r['phase']+'.html'
        if r.get('file')!=file or not (folder/file).is_file() or digest(folder/file)!=r.get('sha256') or r.get('rendered') is not True:return False
    return len({r['sha256'] for r in reports})==2

def image_size(path,width):
    if not path.is_file() or path.stat().st_size<1800:return False
    with path.open('rb') as stream:head=stream.read(24)
    return (head[:8]==b'\x89PNG\r\n\x1a\n' and int.from_bytes(head[16:20],'big')==width
            and int.from_bytes(head[20:24],'big')>=900)


def grant_read(statement):
    # Fixed disposable database. No caller can supply a URL or credentials.
    return output('docker','exec','supabase_db_award1212','psql','-XAt','-U','postgres','-d','postgres',
                  '-v','ON_ERROR_STOP=1','-c',statement)


def stale_run(role, build, args, extra):
    """Collect independent snapshots while the actual browser pauses between edits."""
    import runpy, tempfile, socket, threading
    require(STALE and PROJECT_RUN and sys.platform=='linux' and os.environ['GITHUB_ACTIONS']=='true'
            and os.environ['RUNNER_OS']=='Linux' and os.environ['GITHUB_RUN_ATTEMPT']=='1'
            and LABEL=='ci'+os.environ['GITHUB_RUN_ID']+'a1' and role in ('county','city','tribal-area')
            and (APP/'.next/BUILD_ID').read_text().strip()==build,'stale scope')
    mod=runpy.run_path(str(CHECKS/'award-stale.py'))
    machine=dict(runId=os.environ['GITHUB_RUN_ID'],attempt=os.environ['GITHUB_RUN_ATTEMPT'],buildId=build,
                 database='supabase_db_award1212',migrationCount=COUNT,migrationLatest=VERSION)
    module,verifier=[digest(CHECKS/f) for f in ['award-stale.cjs','award-stale.py']]
    stages=('before-original','before-stale','after-stale','closed')
    snapshots={}
    seen={}
    errors=[]
    done=threading.Event()
    def observe(sock):
        try:
            while not done.is_set():
                try:
                    stream,_=sock.accept()
                except socket.timeout:
                    continue
                with stream:
                    stream.settimeout(8)
                    with stream.makefile('rb') as src:
                        buf=src.readline(2049)
                        require(0<len(buf)<=2048 and buf.endswith(b'\n'),'stale checkpoint frame')
                        value=json.loads(buf)
                        require(set(value)=={'label','role','ids'} and value['role']==role and
                                len(snapshots)<len(stages) and value['label']==stages[len(snapshots)],'checkpoint order')
                        ids=value['ids']
                        mod['checked_ids'](ids)
                        if not seen: seen.update(ids)
                        require(ids==seen,'stale identity changed')
                        data=mod['snapshot'](grant_read,ids)
                        label=value['label']
                        require([a['id'] for a in data['awards']]==[ids['awardId']] and
                            data['awards'][0]['project_id']==ids['projectId'] and
                            {i['id'] for i in data['invoices']}=={*ids['requestIds'],ids['probeId']},'snapshot identities')
                        if label=='after-stale':
                            require(data==snapshots['before-stale'],'stale database change')
                        snapshots[label]=data
                        stream.sendall(json.dumps(data,ensure_ascii=False,separators=(',',':')).encode()+b'\n')
        except Exception as exc:
            import traceback
            errors.append([type(exc).__name__,[v.lineno for v in traceback.extract_tb(exc.__traceback__)[-4:]]])
    with tempfile.TemporaryDirectory(prefix='private-grant-') as directory:
        target=Path(directory)/'check.sock'
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as sock:
            require((Path(directory).stat().st_mode&0o777)==0o700 and not target.exists(),'private socket')
            sock.bind(str(target))
            target.chmod(0o600)
            sock.listen(1)
            sock.settimeout(.25)
            task=threading.Thread(target=observe,args=(sock,),daemon=True)
            env=dict(ENV,**extra,GITHUB_ACTIONS='true',GITHUB_RUN_ID=machine['runId'],GITHUB_RUN_ATTEMPT=machine['attempt'],
                     STALE_SOCKET=str(target),STALE_MODULE=module,STALE_VERIFIER=verifier,STALE_BUILD=build,STALE_SCOPE='award-stale462')
            task.start()
            try:
                rc=launch('node',*args,env=env,seconds=1600)
            finally:
                done.set()
                task.join(50)
                receipt.setdefault('bridge',{})[role]=dict(reads=list(snapshots),errors=errors,stopped=not task.is_alive())
                record('Observed '+str(len(snapshots))+' paused database reads in '+role)
    if rc==0:
        require(not task.is_alive() and not errors and tuple(snapshots)==stages,'stale checkpoint sequence')
    return rc,dict(ids=seen,db=snapshots,machine=machine,moduleSha256=module,verifierSha256=verifier)


def stale_complete(role, result, obs):
    import runpy
    mod=runpy.run_path(str(CHECKS/'award-stale.py'))
    ids=obs.pop('ids')
    mod['checked_ids'](ids)
    journey=result['journey']
    require([r['invoiceId'] for r in journey['requests']]==ids['requestIds'] and
            result['ids']['awardId']==ids['awardId'] and result['ids']['projectId']==ids['projectId'] and
            result['ids']['overCeilingDraftId']==ids['probeId'],'journey identities')
    statement=f"""SELECT a.workspace_id,encode(sha256(convert_to(u.id::text,'UTF8')),'hex'),
             encode(sha256(convert_to(u.email,'UTF8')),'hex')
        FROM public.funding_awards a
        JOIN public.workspace_members m ON m.workspace_id=a.workspace_id AND m.role='owner'
        JOIN auth.users u ON u.id=m.user_id AND u.email_confirmed_at IS NOT NULL
       WHERE a.id='{ids["awardId"]}' AND a.project_id='{ids["projectId"]}' AND a.closed_by=m.user_id"""
    ws,subject,email=grant_read(statement).split('|')
    require(ws==ids['workspaceId'] and grant_read(statement+' AND false')=='','stale workspace confirmation')
    db=obs.pop('db')
    folder=OUTPUT/role
    value=json.loads((folder/'pages/award-stale.json').read_bytes())
    require(value['db']==db,'fresh snapshots')
    context=dict(**obs,ids=ids,role=role,ownerHashes=dict(ownerSubject=subject,ownerEmail=email),
                 app=PIN,ciAppSha=os.environ['PIN'],operator=receipt['operator'],
                 workspaceName=journey['workspaceName'],projectName=journey['projectName'],awardTitle=journey['award']['title'])
    try:
        outcome=mod['verify_files'](folder,context=context,read_scalar=grant_read)
    except RuntimeError as exc:
        code=str(exc)
        if re.fullmatch('[a-z0-9:-]{1,64}',code):
            receipt['staleCheck']=code
            record('Stopped at an independent stale comparison')
        raise
    require(outcome['staleStatus']==409 and outcome['database'] is True and not outcome['acceptanceClaim'],'stale refusals')
    return outcome


def project_verification(role,result):
    import runpy
    check=runpy.run_path(str(CHECKS/'project-suggestion.py'))
    keys=[result['ids'][k] for k in ('awardId','projectId','overCeilingDraftId')]
    require(len(set(keys))==3 and all(check['UUID'].fullmatch(k) for k in keys),'project draft identities')
    # Cross-check the owner and saved state in this new, isolated database only.
    # Keep identity fields out of the receipt and logs.
    award,project,probe=keys
    sql=f"""SELECT encode(sha256(convert_to(u.id::text,'UTF8')),'hex'),
        encode(sha256(convert_to(u.email,'UTF8')),'hex'),encode(sha256(convert_to(a.workspace_id::text,'UTF8')),'hex')
      FROM public.funding_awards a
      JOIN public.workspace_members m ON m.workspace_id=a.workspace_id AND m.role='owner'
      JOIN auth.users u ON u.id=m.user_id AND u.email_confirmed_at IS NOT NULL
      JOIN public.billing_invoice_records i ON i.workspace_id=a.workspace_id AND i.project_id=a.project_id
      WHERE a.id='{award}' AND a.project_id='{project}' AND a.closed_by=m.user_id
        AND i.id='{probe}' AND i.funding_award_id IS NULL AND i.status='draft'
        AND i.invoice_number='PROBE-OVER-CEILING' AND i.amount=250000 AND i.net_amount=250000"""
    read=grant_read
    answer=read(sql)
    require(re.fullmatch('[a-f0-9]{64}(?:[|][a-f0-9]{64}){2}',answer) and read(sql+' AND true')==answer,'one exact draft')
    for anchor,value in [('i.amount=250000','i.amount=250000.01'),("i.status='draft'","i.status='paid'"),
                         ('i.funding_award_id IS NULL','i.funding_award_id IS NOT NULL'),('i.project_id=a.project_id','i.project_id<>a.project_id')]:
        require(sql.count(anchor)==1 and not read(sql.replace(anchor,value)),'wrong draft comparison')
    subject,email,workspace=answer.split('|')
    verified=check['verify_files'](OUTPUT/role,role,expected_module_sha256='bd76f61320d1570f4104d45a37b5b9dadfe393b73921d565351a0f8322b2ad5b',
        owner_hashes=dict(ownerSubject=subject,ownerEmail=email),workspace_sha256=workspace,probe_amount_cents=25000000,
        expected_app=PIN,expected_operator=receipt['operator'],expected_ci_app_sha=os.environ['PIN'],
        expected_sources=check['SOURCES'],expected_operator_sources=check['OPERATOR_SOURCES'])
    return dict(verified, database=True, databaseFaults=4)


def exercise(role,web,build):
    source()
    health(web,build)
    check_db()
    if role in ('finance','report','queue','recipient'):
        env=CHECKS/role/'environment.json'
        values=dict(actualMigrationCount=COUNT, actualMigrationLatest=VERSION, appOrigin=ORIGIN,
            buildId=build, buildTree=str(REPO), commit=PIN, mailpitOrigin=MAIL, productionMode='next-start',
            stackApiOrigin=API, stackProjectId=PROJECT)
        if role=='recipient':
            values.update(after526=True, confirmationsRequired=True, externalSmtp=False)
        env.write_text(json.dumps(values))
        args=[CHECKS/role/(role+'-browser.cjs'),'--environment',env,'--run',LABEL]
        folder=CHECKS/role/'runs'/LABEL
        completion=folder/'observations.json'
    else:
        args=[CHECKS/'award.cjs',LABEL,role]
        folder=CHECKS/'rehearsals'/LABEL/role
        completion=folder/('journey-'+role+'.json')
    record('Start '+role)
    try:
        diagnose=os.environ.get('SCOPE')=='rail' and role=='tribal-area'
        extra=dict(CHECK_RAIL='1') if diagnose else dict(CHECK_FOLLOW='1') if role=='county' and os.environ.get('SCOPE')=='delivery' else {}
        if BACKUP and role=='recipient':
            extra.update(CLAIM_BACKUP='1')
        if GRANT_BUILD:
            extra.update(CHECK_GRANT_SCREEN='awards462', OPENPLAN_GRANT_SCREEN_PIN=PIN)
        if PROJECT_RUN:
            extra.update(CHECK_PROJECT_SUGGESTION='1', PROJECT_OPERATOR=receipt['operator'], PROJECT_CI_APP=os.environ['PIN'])
        if OVERVIEW and role=='report':
            require(os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_OS')=='Linux','isolated Linux runner')
            extra.update(GITHUB_ACTIONS=os.environ['GITHUB_ACTIONS'],RUNNER_OS=os.environ['RUNNER_OS'])
            extra.update(REVIEW_OPERATOR=receipt['operator'],REVIEW_LABEL=LABEL,REVIEW_APP=PIN,REVIEW_SCOPE='overview461')
        if STALE:
            rc,stale_proof=stale_run(role,build,args,extra)
        elif OVERVIEW and role=='report':
            rc,stamp=regional_run(args,extra,folder,build,web)
        else:
            rc=launch('node',*args,env=dict(ENV,**extra),seconds=1600)
    except sp.TimeoutExpired:
        if not (OUTPUT/role).exists(): save_files(role,folder)
        raise
    count=save_files(role,folder)
    result=json.loads(completion.read_bytes()) if completion.is_file() else {}
    if role in ('finance','report','queue','recipient'):
        ok=result.get('completed') is True and result.get('acceptanceClaim') is False and not result.get('findings')
        if role=='finance': ok=ok and finance_complete(result,OUTPUT/role)
        if role=='queue':
            ok=ok and queue_complete(result,OUTPUT/role)
            if ok:
                workspace=result['synthetic']['workspaceId']
                require(re.fullmatch('[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}',workspace),'queue workspace')
                sql=("SELECT count(*) FROM public.workspaces WHERE id='"+workspace+"' AND "
                     "(time_zone='UTC' OR (time_zone IS NULL AND (home_country_code IS NULL OR home_country_code='US')))")
                require(output('docker','exec','supabase_db_'+PROJECT,'psql','-XAt','-U','postgres','-d','postgres',
                               '-v','ON_ERROR_STOP=1','-c',sql)=='1','synthetic calendar must use UTC')
                receipt['verifiedSyntheticCalendar']='UTC'
        if role=='recipient': ok=ok and recipient_complete(result,OUTPUT/role,build)
    else:
        ok=(result.get('mode')=='rehearsal' and result.get('expectedCommit')==PIN and result.get('furthestStep')=='health-end'
            and result.get('baseUrl')==ORIGIN and not result.get('findings') and not result.get('unexpectedConsoleErrors')
            and len(result.get('steps',[]))==32 and len(result.get('journey',{}).get('screens',[]))==16)
    if GRANT_BUILD and ok and rc==0:
        from award_join import verify
        receipt.setdefault('observedClosures',{})[role]=verify(role,result,OUTPUT/role,PIN,output,require)
        record('Checked '+role+' grant dates, access, PDFs, milestone and amounts against isolated rows')
        from grant_screen import verify_screens
        receipt.setdefault('grantScreens',{})[role]=verify_screens(role,result,OUTPUT/role,PIN,require)
        record('Checked '+role+' grant counts and request labels at both widths')
        if PROJECT_RUN:
            receipt.setdefault('projectDraft',{})[role]=project_verification(role,result)
            record('Checked '+role+' saved and suggested links, closed award and unchanged totals')
            if STALE:
                receipt.setdefault('staleDraft',{})[role]=stale_complete(role,result,stale_proof)
                record('Checked '+role+' stale refusal, saved form, audit and four independent database reads')
        else:
            from grant_screen import SOURCE
            from award_follow_review import verify_files
            receipt.setdefault('invoiceQueue',{})[role]=verify_files(
                OUTPUT/role,role,expected_sources=SOURCE,expected_module_sha256='33907e698a309c5949909b048c49aba5325add4d25c2f909366f7a1710321ee5')
            record('Checked '+role+' active queues and saved link IDs before and after closeout')
    if os.environ.get('SCOPE')=='delivery' or OVERVIEW:
        ok=ok and delivery_complete(role,result,OUTPUT/role,build)
        if OVERVIEW and role=='report' and ok:
            ok=rc==0 and crash_complete(result,OUTPUT/role,build,stamp)
    if diagnose:
        for mode in ('light','dark'):
            report=OUTPUT/role/'pages'/('invoices-register-1440-'+mode+'-rail.json')
            ok=ok and report.is_file() and json.loads(report.read_bytes()).get('clear') is True
    health(web,build)
    source()
    check_db()
    receipt['results'][role]=dict(exit=rc,files=count,complete=bool(rc==0 and ok and count>0))
    record('Recorded '+role+' '+('complete' if receipt['results'][role]['complete'] else 'incomplete'))

def check_test_result(data, files):
    suites=data.get('testResults',[])
    require(data.get('success') is True and data.get('numFailedTests')==0
            and data.get('numPendingTests')==0,'joined tests failed or pending')
    require(len(suites)==len(files) and {Path(row['name']).name for row in suites}==set(files),'joined test selection')
    require(all(row['status']=='passed' and row['assertionResults'] and
                all(test['status']=='passed' for test in row['assertionResults']) for row in suites),'joined test result')
    passed=sum(len(row['assertionResults']) for row in suites)
    require(passed==data.get('numPassedTests')==data.get('numTotalTests'),'joined test count')
    return dict(suites=len(suites),tests=passed)

def joined_tests():
    files=json.loads((CHECKS/'cases.json').read_bytes())['files']
    if BACKUP:
        files=[
            "measure-allocate-route.test.ts",
            "measure-allocation-arithmetic.test.ts",
            "measure-allocation-builder-composition-and-amendments.test.tsx",
            "measure-basis-history-editor.test.tsx",
            "measure-claim-decision-controls.test.tsx",
            "measure-claim-document-custody.test.tsx",
            "measure-claim-routes.test.ts",
            "measure-oversight-public-page.test.tsx",
            "measure-oversight-routes.test.ts",
            "measure-oversight-statement.test.ts",
            "measure-period-page.test.tsx",
            "measure-period-write.test.ts",
            "measure-receipt-ledger.test.ts",
            "measure-reserve-grouping.test.ts",
            "measure-reserve-reconciliation.test.ts",
            "the-measure-fund-is-reachable.test.tsx",
            "knowledge-base-documents-route.test.ts",
            "knowledge-base-workspace.test.tsx",
            "knowledge-base-page.test.tsx",
            "knowledge-base-documents.test.ts"
        ]
    require(len(files)==len(set(files))==(20 if BACKUP else 39) and all((APP/'src/test'/f).is_file() for f in files),'joined file set')
    record('Run the changed application tests serially')
    report=CHECKS/'unit.json'
    rc=launch('node','node_modules/vitest/vitest.mjs','run',*['src/test/'+f for f in files],
              '--maxWorkers=1','--no-file-parallelism','--reporter=json','--outputFile='+str(report),cwd=APP,seconds=760)
    require(report.is_file(),'joined report')
    data=json.loads(report.read_bytes())
    receipt['unit']=dict(exit=rc,failedFiles=[Path(row['name']).name for row in data.get('testResults',[])
                         if row.get('status')=='failed' and Path(row['name']).name in files])
    record('Checked the joined test report')
    require(rc==0,'joined unit checks')
    receipt['unit'].update(check_test_result(data,files))
    record('Verified all selected test files')

def table_checks():
    record('Check keyboard table faults and original source')
    ui=APP/'src/components/measures'
    names=['measure-fund-panel','basis-value-editor','moe-editor']
    files={n:ui/(n+'.tsx') for n in names}
    original={n:f.read_bytes() for n,f in files.items()}
    tests=['node','node_modules/vitest/vitest.mjs','run','src/test/measure-period-page.test.tsx',
           '-t','keeps the three wide tables','--no-file-parallelism','--maxWorkers=1','--reporter=json']
    cases=[('harmless',names[0],b'mt-4 overflow-x-auto',b'overflow-x-auto mt-4',None)]
    for n in names:
        cases.extend([('no-tab-'+n,n,b'tabIndex={0}',b'tabIndex={-1}','expected -1 to be'),
                      ('no-label-'+n,n,b'aria-labelledby=',b'data-labelledby=','Unable to find an accessible element with the role')])
    targets=[]
    for tag,n,old,new,reason in cases:
        target=files[n]
        require(original[n].count(old)==1 and target.read_bytes()==original[n],'table source changed')
        report=CHECKS/(tag+'.json')
        try:
            target.write_bytes(original[n].replace(old,new))
            rc=launch(*tests,'--outputFile='+str(report),cwd=APP,seconds=100)
            data=json.loads(report.read_bytes())
            hits=[c for s in data['testResults'] for c in s['assertionResults'] if c['status']!='pending' and 'keeps the three wide tables' in c['title']]
            require(len(hits)==1,'missing keyboard assertion')
            if reason:
                require(rc==1 and data['numFailedTests']==1 and hits[0]['status']=='failed'
                        and reason in str(hits[0]['failureMessages']),'wrong table failure')
            else:
                require(rc==0 and data['success'] is True and hits[0]['status']=='passed','harmless layout changed')
            targets.append(dict(case=tag,exit=rc,result=hits[0]['status']))
            receipt['tableChecks']=targets
            record('Checked '+tag)
        finally:
            target.write_bytes(original[n])
            require(target.read_bytes()==original[n],'table restoration')
    source()
    require(launch('node','node_modules/eslint/bin/eslint.js','--max-warnings=0',
            *files.values(),'src/test/measure-period-page.test.tsx',cwd=APP,seconds=120)==0,'measure table lint')
    record('Table sources restored and linted')

def main():
    require(os.environ.get('GITHUB_REPOSITORY')=='nfredmond/openplan' and os.environ.get('GITHUB_REF')=='refs/heads/work/rehearsal-runner-20261213'
        and os.environ.get('GITHUB_EVENT_NAME')=='workflow_dispatch' and os.environ.get('GITHUB_ACTOR')=='nfredmond','manual run only')
    scope=os.environ.get('SCOPE')
    required={'all':['report','finance','county','city','tribal-area'],'report':['report'],'report458':['report'],'finance':['finance'],'awards':['county','city','tribal-area'],'awards462':['county','city','tribal-area'],'projects462':['county','city','tribal-area'],'award-stale462':['county','city','tribal-area'],'rail':['tribal-area'],'queue':['queue'],'delivery':['queue','report','county'],'recipient461':['recipient'],'backup461':['recipient'],'controls':[],'measuresql':[],'datesql':[],'public461':[],'review461':[],'overview461':['queue','report'],'dateapp':[],'awardsql':[],'overlap':[]}[scope]
    record('Check application and test boundary')
    source()
    prepare()
    require(not output('docker','ps','-a','--filter','label=com.supabase.cli.project='+PROJECT,'--format','{{.ID}}'),'stack already exists')
    receipt['versions']={tool:output(tool,'--version').splitlines()[0] for tool in ['google-chrome','node','npm']}
    record('Install locked packages')
    for pkg in ([APP] if MEASURE_SQL or AWARD_SQL or AWARD_PACKET or OVERLAP else [APP,REPO/'qa-harness']):
        require(launch('npm','ci','--no-audit','--no-fund',cwd=pkg,seconds=400)==0,'package install')
    source()
    if PUBLIC:
        require((os.environ['PIN']==PIN and receipt['operator']==output('git','rev-parse','HEAD',cwd=ROOT/'operator')),'public check pins')
        require(launch('node','--check',CHECKS/'public-checks.cjs',seconds=30)==0,'public checks syntax')
        from financial_controls import controls
        try:
            controls(APP, CHECKS, OUTPUT, ENV, source, record, receipt, require, public=True)
        except RuntimeError as exc:
            if str(exc)!='control result': raise
            record('Public unit findings retained separately')
        source()
    if REVIEW:
        require(os.environ['PIN']==PIN and receipt['operator']==output('git','rev-parse','HEAD',cwd=ROOT/'operator'),'review pins')
        receipt['scope']='Project, dashboard, packet and planning advice checks on synthetic data'
        from financial_controls import controls
        controls(APP, CHECKS, OUTPUT, ENV, source, record, receipt, require, review=True)
        return
    if scope in ('controls','dateapp'):
        from financial_controls import controls
        controls(APP, CHECKS, OUTPUT, ENV, source, record, receipt, require, award=scope=='dateapp')
        return
    if GRANT_BUILD:
        for file in ('grant-screen-guard.cjs', 'award_follow_review.cjs'):
            require(launch('node','--check',CHECKS/file,seconds=30)==0,'browser observer syntax')
        require(launch('node',CHECKS/'verify-follow.cjs',cwd=REPO/'qa-harness',env=dict(ENV,OPENPLAN_GRANT_SCREEN_PIN=PIN),seconds=60)==0,'observer controls')
        record('Verified grant observer composition and failed injections')
        if PROJECT_RUN:
            require(os.environ['PIN']==PIN and receipt['operator']==output('git','rev-parse','HEAD',cwd=ROOT/'operator'),'supplement pins')
            require(launch('node',CHECKS/'project-run.cjs','--check',cwd=REPO/'qa-harness',
                        env=dict(ENV,OPENPLAN_GRANT_SCREEN_PIN=PIN,PROJECT_OPERATOR=receipt['operator'],PROJECT_CI_APP=os.environ['PIN']),seconds=60)==0,
                        'supplement controls')
            record('Verified reversible project checks, source, origin and commit refusals')
            if STALE:
                for file in ('run.py','project-run.cjs','award.cjs','project-suggestion.cjs','project-suggestion.py','award-stale.cjs','award-stale.py'):
                    require(digest(CHECKS/file)==digest(ROOT/'operator'/'qa-harness'/'isolated-rehearsal'/file),'stale source copy')
                require(launch('node','--check',CHECKS/'award-stale.cjs')==0,'stale syntax')
                require(launch('node',CHECKS/'project-run.cjs','--check',cwd=REPO/'qa-harness',
                    env=dict(ENV,OPENPLAN_GRANT_SCREEN_PIN=PIN,PROJECT_OPERATOR=receipt['operator'],PROJECT_CI_APP=os.environ['PIN'],
                             STALE_SCOPE='award-stale462'),seconds=60)==0,'stale compilation')
                record('Checked the original and stale operator files and the three reversible hooks')
    if scope in ('recipient461','backup461'):
        if BACKUP:
            from backup_review import validate_controls
            receipt['backupReader']=validate_controls(CHECKS)
            record('Checked the retained two-tab evidence reader')
        status = launch('node',CHECKS/'recipient/static-check.cjs',env=dict(ENV,CLAIM_BACKUP='1' if BACKUP else '0'),seconds=90)
        if status != 0:
            saved=CHECKS/'recipient/static-verification.json'
            if saved.is_file():
                receipt['stoppedControl']=[row['name'] for row in json.loads(saved.read_bytes())['cases'] if not row['passed']][:2]
                record('Stopped at an offline recipient check')
        require(status==0,'recipient controls')
        table_checks()
        joined_tests()
        source()
    if OVERVIEW:
        require(os.environ['PIN']==PIN and receipt['operator']==output('git','rev-parse','HEAD',cwd=ROOT/'operator')
                and re.fullmatch(r'ci[1-9][0-9]+a1',LABEL),'review pins')
        for f in ['report/review-nav.cjs','report/review-history.cjs','report/review-pin.cjs','report/report-browser.cjs',
                  'report/report-steps.cjs','report/contrast-check.cjs','queue/queue-browser.cjs',
                  'report/report-workspaces.cjs','report-workspaces.py',
                  'report/report-viewer.cjs','report/report-viewer.py','report/report-region.cjs','report/report-region.py','report/report-notices.cjs','report/report-crash.cjs','report/report-crash.py',
                  'queue/queue-steps.cjs','queue/queue-guards.cjs','queue/offline-controls.cjs','review-history.py','run.py']:
            require(digest(CHECKS/f)==digest(ROOT/'operator'/'qa-harness'/'isolated-rehearsal'/f),'review source')
            if f.endswith('.cjs'): require(launch('node','--check',CHECKS/f)==0,'review syntax')
        receipt['scope']='Synthetic project review, 201 decisions, My Work, reports and desktop and phone keyboard checks'
        # The operator checkout stays unchanged. The copied checks use one explicitly committed lock for this build.
        active=CHECKS/'queue/source-lock.json'
        reviewed=CHECKS/'queue/overview-lock.json'
        for path in (active,reviewed):
            require(digest(path)==digest(ROOT/'operator'/'qa-harness'/'isolated-rehearsal'/'queue'/path.name),'queue source identity')
        old,current=(json.loads(path.read_bytes()) for path in (active,reviewed))
        require(current['app']==PIN and current['operatorSources']==old['operatorSources'] and
            set(old['sha256'])==set(current['sha256']) and len(current['sha256'])==28 and
            [k for k in old['sha256'] if current['sha256'][k]!=old['sha256'][k]]==['openplan/src/app/(public)/page.tsx'],'review locks')
        shutil.copyfile(reviewed,active)
        require(digest(active)==digest(reviewed),'test source map')
        receipt['reviewLock']=digest(reviewed)
        require(digest(REPO/'openplan/src/app/globals.css')=='6357564c9c98d8b0026295a0cd3907efccced96ccd9e4b43050b107873a12b1f','focus rules')
        require(json.loads(output('node',CHECKS/'report/report-notices.cjs'))==dict(allowed=5,rejected=21),'browser notice controls')
        require(digest(CHECKS/'report/report-notices.cjs')=='82f0da2a548c1ec1109d0d1ab15848fbe75f59dd7e06c80b8222a8720cbfa043','browser notice bytes')
        record('Verified the reserved review inputs')
    if scope in ('queue','delivery','overview461'):
        record('Start standalone queue controls')
        require(launch('node',CHECKS/'queue/offline-controls.cjs',seconds=60)==0,'queue controls')
        record('Checked queue controls')
        source()
    if scope=='delivery' or OVERVIEW:
        record('Start linked report controls')
        require(launch('node',CHECKS/'delivery-checks.cjs',seconds=60)==0,'follow-through controls')
        record('Checked linked report controls')
        source()
    record('Start disposable Supabase and check catalog')
    network=[]
    if MEASURE_SQL or AWARD_SQL or AWARD_PACKET or GRANT_BUILD or OVERLAP or BACKUP or PUBLIC or OVERVIEW:
        # The CLI normally binds all host addresses. Constrain this new bridge to loopback.
        bridge='measure-job-'+os.environ['GITHUB_RUN_ID']+'-'+os.environ['GITHUB_RUN_ATTEMPT']
        require(re.fullmatch('measure-job-[0-9]+-[0-9]+',bridge),'network label')
        ident=output('docker','network','create','--driver','bridge','--opt','com.docker.network.bridge.host_binding_ipv4=127.0.0.1',bridge)
        require(re.fullmatch('[0-9a-f]{64}',ident),'new network id')
        network=['--network-id',bridge]
    require(launch(CLI,'start',*network,'--workdir',STACK,'-x','realtime,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta,studio',cwd=APP,seconds=720)==0,'isolated database')
    check_db()
    if MEASURE_SQL:
        from measure_packet import rehearse
        rehearse(REPO,CHECKS,OUTPUT,receipt,record,require)
        source()
        return
    if AWARD_PACKET:
        from award_packet import rehearse
        receipt['awardPacketPins']=json.loads((CHECKS/'award-pins.json').read_bytes())
        rehearse(REPO,CHECKS,OUTPUT,receipt,record,require)
        source()
        return
    if OVERLAP:
        from award_overlap import check_overlap
        try:
            check_overlap(APP,OUTPUT,receipt,record,require)
        except Exception as exc:
            frames=__import__('traceback').extract_tb(exc.__traceback__)
            receipt['overlapStop']={'lines':[f.lineno for f in frames if Path(f.filename).name=='award_overlap.py'],
                'guard':str(exc) if isinstance(exc,RuntimeError) and re.fullmatch(r'overlap [A-Za-z0-9 ._+:-]{1,80}',str(exc)) else type(exc).__name__}
            raise
        source()
        return
    if AWARD_SQL:
        from award_dates import test_calendar
        test_calendar(APP,STACK,OUTPUT,ENV,source,record,receipt,require)
        return
    env=app_environment()
    record('Build webpack application')
    require(launch('npm','run','build',cwd=APP,env=dict(env,VERCEL='1',NODE_OPTIONS='--max-old-space-size=6144'),seconds=1100)==0,'build')
    source()
    build=(APP/'.next/BUILD_ID').read_text().strip()
    require(build,'build id')
    record('Check listener and production mode')
    with sp.Popen(['node','node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3590'],
                cwd=APP,env=env,stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL) as web:
        try:
            for attempt in range(50):
                if web.poll() is not None: raise RuntimeError('web quit')
                if output('ss','-Hltn','sport = :3590'): break
                time.sleep(1)
            health(web,build)
            if GRANT_BUILD:
                require(launch('node', CHECKS/'check-census.cjs', OUTPUT/'place-before.json', LABEL, seconds=36)==0, 'status check')
                record('Observed public Census service separately before browser input')
            if PUBLIC:
                health(web,build)
                record('Check public pages by keyboard and visible navigation')
                rc=launch('node',CHECKS/'public-checks.cjs',env=dict(ENV,PUBLIC_PIN=PIN),seconds=800)
                health(web,build)
                source()
                result=json.loads((OUTPUT/'public/checks.json').read_bytes())
                rows=result['rows']
                require(result['app']==PIN and not result['acceptedHosted'],'public source')
                receipt['public']={'complete':result['complete'],'rows':len(rows),'exit':rc,
                    'sha256':digest(OUTPUT/'public/checks.json')}
                record('Checked public page receipt')
                require(rc==0 and result['complete'] and not any(result[k] for k in ['badRequests','errors','blocked']),'public result')
                require(len(rows)==24 and {(r['surface'],r['width'],r['theme']) for r in rows}=={
                    (s,w,t) for s in ['landing','legal','terms','privacy','examples','contact'] for w in [390,1440] for t in ['light','dark']},'public coverage')
                for row in rows:
                    require(row['actualTheme']==row['theme'] and row['complete'] and row['skip'] and row['focus'] and
                            row['via']==('entry' if row['surface']=='landing' else 'visible-link') and
                            not row['horizontalScroll'] and not row['violations'] and
                            (not row['contrast'] or row['contrast']['status']=='pass'),'public screen')
                    controls=row['test']['tests']
                    require(len(controls)==(4 if row['surface']=='landing' else 3) and
                            [t['got'] for t in controls]==(['pass','landmark','skip']+(['coverage'] if row['surface']=='landing' else [])),'public controls')
                    for kind in ('normal','unrolled'):
                        name='disclosure-{surface}-{width}-{theme}-'.format(**row)+kind+'.png'
                        require(image_size(OUTPUT/'public/screens'/name,row['width']),'public screenshot')
                require(receipt['controlsPassed'],'public unit results')
            for role in required: exercise(role,web,build)
            if GRANT_BUILD:
                require(launch('node', CHECKS/'check-census.cjs', OUTPUT/'place-after.json', LABEL, seconds=36)==0, 'status check')
                record('Observed public Census service separately after browser input')
        finally:
            if web.poll() is None: web.terminate()
    record('End rehearsal')
    require(set(receipt['results'])==set(required) and all(x['complete'] for x in receipt['results'].values()),'incomplete rehearsal')

if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        # Keep messages with URLs and library details out of the Actions log.
        receipt['stopped']={'type':type(exc).__name__,'line':__import__('traceback').extract_tb(exc.__traceback__)[-1].lineno}
        receipt['stopped']['callers']=[f.lineno for f in __import__('traceback').extract_tb(exc.__traceback__) if Path(f.filename).name=='run.py']
        if OUTPUT.is_dir(): record('Stopped at check line '+str(receipt['stopped']['line']))
        sys.exit(1)

#!/usr/bin/env python3
"""Emit private synthetic SQL and pinned inputs. Never connect to a runtime."""
import csv
import hashlib
import json
import os
from pathlib import Path
import subprocess
import uuid

PACKET = Path(__file__).resolve().parent
REPO = PACKET.parents[2]
PRIVATE = Path('/home/nathaniel/.local/state/openplan/pr330-pending-schema-native-harness-20261016-r2')
PREVIOUS = PRIVATE.parent / 'pr330-pending-schema-preparation-20261016'
SOURCE = '607ee0895a79457181eda1d2ebbda1de4f2a4d40'
APP_TREE = 'bed283ab0c937ead65378a2e9d26c177ceee6938'
BASE = 'b259d73e56d22d4935ef2789874cf69901786b33'
PG_IMAGE = 'sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f'
LOCK = PRIVATE.parent / 'compiler-repair-checks-20261015.lock'
ROUTE = 'openplan/src/app/api/reports/[reportId]/generate/route.ts'
CASES = ['baseline', 'harmless', 'disabled', 'unrelated', 'permission', 'restored']


def sha(data):
    return hashlib.sha256(data).hexdigest()


def git(*args):
    return subprocess.check_output(['git', '-C', str(REPO), *args])


def write(path, data):
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    raw = data.encode() if isinstance(data, str) else data
    with path.open('xb') as stream:
        os.chmod(path, 0o600)
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
    fd = os.open(path.parent,os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)


def json_bytes(value):
    return (json.dumps(value, indent=2, sort_keys=True) + '\n').encode()


GUARD = """\\set ON_ERROR_STOP on
SELECT current_database() = :'expected_database'
 AND (SELECT oid FROM pg_database WHERE datname=current_database()) = :'expected_oid'::oid
 AND (SELECT system_identifier::text FROM pg_control_system()) = :'expected_system_identifier'
 AS target_matches \\gset
\\if :target_matches
\\else
\\quit 9
\\endif
SET statement_timeout='10s';
SET lock_timeout='3s';
SET work_mem='16MB';
"""


def fixture_sql(f):
    actor, workspace, project = (f[key] for key in ['actor', 'workspace', 'project'])
    # Trigger-created personal workspaces remain synthetic and are inventoried.
    sql = GUARD + f"""BEGIN;
INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
 VALUES ('{actor}','pending-{actor}@example.invalid','{{}}','{{"org_name":"Synthetic native transport actor"}}');
INSERT INTO public.workspaces(id,name,slug)
 VALUES ('{workspace}','Synthetic native transport workspace','pending-{workspace}');
INSERT INTO public.workspace_members(workspace_id,user_id,role)
 VALUES ('{workspace}','{actor}','owner');
INSERT INTO public.projects(id,workspace_id,name,summary,created_by,
 place_source,place_kind,place_ref,place_label,place_country_code,place_subdivision_code,
 place_min_lon,place_min_lat,place_max_lon,place_max_lat,place_geometry_geojson,place_set_at,
 latitude,longitude,estimated_cost_amount,estimated_cost_currency,estimated_cost_basis_year,
 estimated_cost_source_document_id,estimated_cost_recorded_by,estimated_cost_recorded_at)
 VALUES ('{project}','{workspace}','Synthetic pending schema project',
 'Synthetic transport fixture. No real jurisdiction or scientific evidence.','{actor}',
 'uploaded_file',NULL,NULL,'Synthetic uploaded study boundary',NULL,NULL,
 -1,1,-0.98,1.02,'{json.dumps(f['geometry'],sort_keys=True)}'::jsonb,now(),
 1.01,-0.99,125000,'EUR',2026,NULL,'{actor}',now());
"""
    for case in CASES:
        report = f['reports'][case]
        sql += f"""INSERT INTO public.reports(id,workspace_id,project_id,title,report_type,created_by)
 VALUES ('{report}','{workspace}','{project}','Synthetic {case} report','project_status','{actor}');
INSERT INTO public.report_sections(report_id,section_key,title,enabled,sort_order) VALUES
 ('{report}','project_overview','Project overview',true,0),
 ('{report}','project_geography','Project geography',true,1);
"""
    return sql + 'COMMIT;\n' + snapshot_sql(f)


def snapshot_sql(f):
    reports = ','.join("'" + f['reports'][case] + "'" for case in CASES)
    return f"""SELECT jsonb_build_object(
 'project',(SELECT to_jsonb(p) FROM public.projects p WHERE id='{f['project']}'),
 'reports',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.reports r WHERE id IN ({reports})),
 'sections',(SELECT jsonb_agg(to_jsonb(s) ORDER BY report_id,sort_order) FROM public.report_sections s WHERE report_id IN ({reports})),
 'memberships',(SELECT jsonb_agg(to_jsonb(m) ORDER BY workspace_id) FROM public.workspace_members m WHERE user_id='{f['actor']}'),
 'artifacts',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY id),'[]') FROM public.report_artifacts a WHERE report_id IN ({reports})),
 'projectsAcl',(SELECT relacl::text FROM pg_class WHERE oid='public.projects'::regclass));
"""


def preflight_sql(versions, columns):
    values = ','.join("('" + v + "')" for v in versions)
    names = ','.join("'" + c.strip() + "'" for c in columns if c.strip() != 'jurisdiction_context')
    return GUARD + f"""BEGIN READ ONLY;
WITH expected(version) AS (VALUES {values}), actual AS (
 SELECT version FROM supabase_migrations.schema_migrations)
SELECT NOT EXISTS(SELECT version FROM expected EXCEPT SELECT version FROM actual)
 AND NOT EXISTS(SELECT version FROM actual EXCEPT SELECT version FROM expected)
 AND (SELECT count(*) FROM actual)=418
 AND NOT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='public'
 AND table_name='projects' AND column_name='jurisdiction_context')
 AND (SELECT count(*) FROM information_schema.columns WHERE table_schema='public'
 AND table_name='projects' AND column_name IN ({names}))={len(columns)-1}
 AND EXISTS(SELECT FROM pg_roles WHERE rolname='postgres' AND NOT rolsuper)
 AND EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated' AND NOT rolsuper AND NOT rolbypassrls)
 AND EXISTS(SELECT FROM pg_roles WHERE rolname='authenticator' AND NOT rolsuper AND NOT rolbypassrls)
 AS baseline_matches \\gset
\\if :baseline_matches
\\else
\\quit 10
\\endif
SELECT jsonb_build_object('database',current_database(),'oid',(SELECT oid FROM pg_database WHERE datname=current_database()),
 'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
 'versions',(SELECT jsonb_agg(version ORDER BY version) FROM supabase_migrations.schema_migrations),
 'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY version) FROM supabase_migrations.schema_migrations h),
 'roles',(SELECT jsonb_agg(jsonb_build_object('name',rolname,'super',rolsuper,'bypass',rolbypassrls,'inherit',rolinherit) ORDER BY rolname) FROM pg_roles),
 'memberships',(SELECT jsonb_agg(to_jsonb(m) ORDER BY roleid,member,grantor) FROM pg_auth_members m),
 'extensions',(SELECT jsonb_agg(jsonb_build_object('name',extname,'version',extversion) ORDER BY extname) FROM pg_extension),
 'relations',(SELECT jsonb_agg(jsonb_build_object('name',c.oid::regclass::text,'owner',pg_get_userbyid(c.relowner),'acl',c.relacl::text,'rls',c.relrowsecurity,'force',c.relforcerowsecurity) ORDER BY c.oid::regclass::text)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','auth','storage') AND c.relkind IN ('r','p')));
ROLLBACK;
"""


def mutate(source, kind):
    if kind == 'harmless':
        return '// Synthetic harness harmless comment.\n' + source
    if kind == 'disabled':
        old = 'if (!missing) break;'
        assert source.count(old) == 1
        return source.replace(old, 'if (true) break; // disable recognized fallback')
    if kind == 'unrelated':
        # Only the initial literal projection changes; recognition groups stay intact.
        old = 'updated_at, jurisdiction_context, place_source'
        assert source.count(old) == 1
        return source.replace(old, 'updated_at, native_transport_unknown_column, place_source')
    if kind == 'permission':
        old = 'updated_at, jurisdiction_context, place_source'
        assert source.count(old) == 1
        return source.replace(old, 'updated_at, place_source')
    return source


def prepare():
    assert git('rev-parse', f'{SOURCE}:openplan').decode().strip() == APP_TREE
    assert git('rev-parse', 'HEAD:openplan').decode().strip() == APP_TREE
    prior = {}
    for name in ['TRANSPORT_RECIPE.md','PREREQUISITES.json','source-bindings.json',
                 'baseline418-migrations.tsv','preflight-readonly.sql','parent-cached-platform-identity.json',
                 'parent-cached-bootstrap-source-binding.json']:
        data = (PREVIOUS/name).read_bytes()
        prior[name] = sha(data)
    bindings = json.loads((PREVIOUS/'source-bindings.json').read_text())
    for entry in bindings['sources']:
        data = git('show', f"{SOURCE}:{entry['path']}")
        assert sha(data) == entry['sha256']
    rows = list(csv.DictReader((PREVIOUS/'baseline418-migrations.tsv').read_text().splitlines(), delimiter='\t'))
    paths = git('ls-tree','-r','--name-only',BASE,'openplan/supabase/migrations').decode().splitlines()
    assert [row['gitPath'] for row in rows] == [p for p in paths if p.endswith('.sql')]
    assert len(rows) == 418 and rows[-1]['version'] == '20261017000015'
    for row in rows:
        data = git('show', f"{BASE}:{row['gitPath']}")
        assert sha(data) == row['sha256'] and len(data) == int(row['bytes'])
        assert git('rev-parse', f"{BASE}:{row['gitPath']}").decode().strip() == row['gitBlob']
    # Read and hash static bootstrap sources, but do not print their bodies.
    for entry in json.loads((PREVIOUS/'parent-cached-bootstrap-source-binding.json').read_text()):
        data = (PREVIOUS/entry['privateCopy']).read_bytes()
        assert sha(data) == entry['sha256'] and len(data) == entry['bytes']
        prior[entry['privateCopy']] = sha(data)
    # The r2 private cache and prior-packet inventory may precede generation.
    # No generated fixture, runtime stage, receipt or manifest may be overwritten.
    PRIVATE.mkdir(mode=0o700,exist_ok=True)
    assert not (PRIVATE/'manifest.json').exists() and not (PRIVATE/'fixture.json').exists()
    assert {p.name for p in PRIVATE.iterdir()} <= {'home','tmp','cache','checks','old-private-before.json'}
    os.chmod(PRIVATE, 0o700)
    for name in ['sql','candidate','runs','home','tmp','cache']:
        (PRIVATE/name).mkdir(mode=0o700,exist_ok=name in ['home','tmp','cache'])
    fixture = {key:str(uuid.uuid4()) for key in ['actor','workspace','project']}
    fixture.update(reports={case:str(uuid.uuid4()) for case in CASES},
                   geometry={'type':'Polygon','coordinates':[[[-1,1],[-0.98,1],[-0.98,1.02],[-1,1.02],[-1,1]]]})
    write(PRIVATE/'fixture.json', json_bytes(fixture))
    write(PRIVATE/'sql/fixtures.sql', fixture_sql(fixture))
    write(PRIVATE/'sql/snapshot.sql', GUARD + snapshot_sql(fixture))
    source = git('show', f'{SOURCE}:{ROUTE}').decode()
    projection = source.split('const PACKET_PROJECT_COLUMNS = "')[1].split('";')[0]
    write(PRIVATE/'sql/preflight.sql', preflight_sql([r['version'] for r in rows], projection.split(',')))
    write(PRIVATE/'candidate/route.ts', source)
    write(PRIVATE/'candidate/original.ts', source)
    write(PRIVATE/'baseline418-migrations.tsv', (PREVIOUS/'baseline418-migrations.tsv').read_bytes())
    # No automatic migration runner: the parent's reviewed platform runner owns roles/history.
    manifest = {'schema':'openplan.pending-schema-native-preparation.v2',
                'sourceCommit':SOURCE,'appTree':APP_TREE,'baselineCommit':BASE,'pgImage':PG_IMAGE,
                'projection':projection,'priorInputs':prior,'runtimeExecuted':False,
                'bootstrapReceiptRequired':True,'files':{}}
    for name in ['fixture.json','sql/fixtures.sql','sql/snapshot.sql','sql/preflight.sql',
                 'candidate/route.ts','candidate/original.ts','baseline418-migrations.tsv','old-private-before.json']:
        path = PRIVATE/name
        if path.is_file(): manifest['files'][name] = sha(path.read_bytes())
    for path in sorted(PACKET.glob('*')):
        if path.is_file() and path.suffix in ['.py','.ts','.mts','.mjs','.sh']:
            manifest.setdefault('packetFiles',{})[path.name] = sha(path.read_bytes())
    correction = PACKET.parent/'2026-10-16-pr330-pending-schema-no-replay-correction'
    manifest['correctionFiles'] = {p.name:sha(p.read_bytes()) for p in sorted(correction.iterdir())
      if p.is_file() and p.suffix in ['.py','.mjs','.sh']}
    donor = Path('/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules')
    manifest['dependencyBindings'] = {name:sha((donor/name/'package.json').read_bytes())
      for name in ['vitest','vite','next','@supabase/supabase-js','@supabase/postgrest-js','zod']}
    manifest['dependencySourceBindings'] = {name:sha((donor/name).read_bytes()) for name in [
      '@supabase/supabase-js/dist/index.mjs','@supabase/supabase-js/src/SupabaseClient.ts',
      '@supabase/postgrest-js/dist/index.mjs','@supabase/postgrest-js/src/PostgrestClient.ts',
      '@supabase/postgrest-js/src/PostgrestBuilder.ts']}
    write(PRIVATE/'manifest.json',json_bytes(manifest))
    print(json.dumps({'prepared':True,'manifestSha256':sha((PRIVATE/'manifest.json').read_bytes()),'migrationCount':len(rows),'runtimeExecuted':False}))


if __name__ == '__main__':
    prepare()

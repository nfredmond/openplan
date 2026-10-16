import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, fsyncSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createClient as supabaseClient } from '@supabase/supabase-js';
import { canonicalizeActionPayload } from '@/lib/runtime/action-metadata';
import { jurisdictionReadinessRegistrySha256 } from '@/lib/jurisdiction-readiness/custody';
import { standaloneRequest } from './transport-adapter.mjs';

// Server-only is a Next packaging marker. No business module is replaced.
vi.mock('server-only', () => ({}));
const bridge = vi.hoisted(() => ({ client: null as unknown, service: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => bridge.client,
  createServiceRoleClient: () => bridge.service,
}));

type Json = Record<string, unknown>;
type Trace = { sequence: number; method: string; path: string; wirePath: string; query: string; requestSha256: string;
  status?: number; responseSha256?: string; response?: unknown; failure?: string };
const privateRoot = process.env.NATIVE_PRIVATE_ROOT!;
const runRoot = process.env.NATIVE_RUN_ROOT!;
const stage = process.env.NATIVE_STAGE!;
const fixture = JSON.parse(readFileSync(path.join(privateRoot, 'fixture.json'), 'utf8'));
const config = JSON.parse(readFileSync(path.join(privateRoot, 'connection.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(path.join(privateRoot, 'manifest.json'), 'utf8'));
const traces: Trace[] = [];
const sink: Array<{ path: string; bytes: Buffer; bucket: string }> = [];
let phase = 'inspection';
let sequence = 0;
let transportBlocked = false;
const nativeFetch = globalThis.fetch;
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
function save(name: string, data: unknown) {
  writeFileSync(path.join(runRoot, name), JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
}
function journal(event: Json) {
  const file = path.join(runRoot, 'transport-journal.jsonl');
  appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), phase, ...event }) + '\n', { mode: 0o600 });
  const fd = openSync(file, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// This wrapper observes native fetch results. It never manufactures a DB response.
async function realFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (transportBlocked) throw new Error('Earlier native mutator failed; no further dispatch admitted');
  const request = new Request(input, init);
  const url = new URL(request.url);
  const body = await request.clone().text();
  // Standalone PostgREST has no Supabase gateway prefix. Preserve query/body/headers.
  const wireRequest = standaloneRequest(request,config.supabaseUrl);
  const entry: Trace = { sequence: ++sequence, method: request.method, path: url.pathname,
    wirePath: new URL(wireRequest.url).pathname, query: url.search, requestSha256: sha(body) };
  traces.push(entry);
  const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  journal({ event: mutating ? 'x-intent' : 'read-intent', ...entry });
  try {
    const response = await nativeFetch(wireRequest, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    const raw = await response.clone().text();
    entry.status = response.status;
    entry.responseSha256 = sha(raw);
    try { entry.response = raw ? JSON.parse(raw) : null; } catch { entry.response = raw; }
    journal({ event: 'returned', ...entry });
    // RPCs may be read-only but still require durable dispatch and acknowledgement.
    if (mutating && !response.ok) throw new Error(`Native mutator refused: ${entry.sequence}/${response.status}`);
    return response;
  } catch (error) {
    if (mutating) transportBlocked = true;
    entry.failure = error instanceof Error ? error.name : 'unknown';
    journal({ event: 'failed-no-replay', sequence: entry.sequence, failure: entry.failure });
    throw error;
  }
}

function makeClient(token: string, actor: boolean) {
  const client = supabaseClient(config.supabaseUrl, config.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` }, fetch: realFetch },
  });
  if (actor) {
    // Explicit synthetic identity; no Auth service or cookie/session claim.
    client.auth.getUser = async () => ({ data: { user: {
      id: fixture.actor, aud: 'authenticated', role: 'authenticated',
      email: `pending-${fixture.actor}@example.invalid`, app_metadata: {}, user_metadata: {},
      created_at: '2026-10-16T00:00:00Z',
    } }, error: null });
  }
  // Object sink only. .from() and .rpc() on both clients stay native.
  Object.defineProperty(client, 'storage', { value: { from: (bucket: string) => ({
    upload: async (objectPath: string, bytes: Buffer, options: { contentType: string; upsert: boolean }) => {
      expect(bucket).toBe('report-artifacts');
      expect(options).toEqual({ contentType: 'text/html', upsert: false });
      expect(objectPath).toMatch(new RegExp(`^${fixture.workspace}/${fixture.reports[stage]}/[a-f0-9-]+\\.html$`));
      const material = Buffer.from(bytes);
      journal({ event: 'x-intent', operation: 'synthetic-object-sink', path: objectPath, sha256: sha(material) });
      const filename = `sink-${sink.length}.html`;
      writeFileSync(path.join(runRoot, filename), material, { mode: 0o600, flag: 'wx' });
      sink.push({ path: objectPath, bytes: material, bucket });
      journal({ event: 'returned', operation: 'synthetic-object-sink', path: objectPath, filename, sha256: sha(material) });
      return { data: { path: objectPath, id: objectPath, fullPath: `${bucket}/${objectPath}` }, error: null };
    },
  }) } });
  return client;
}

function columns(value: string | null) { return (value ?? '').split(',').map(v => v.trim()); }
function nativeMissing(entry: Trace, name: string) {
  const result = entry.response as { code: string; message: string };
  expect(entry.status).toBeGreaterThanOrEqual(400);
  expect(result.code).toMatch(/^(42703|PGRST\d+)$/);
  expect(result.message).toContain(name);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  expect(result.message).toMatch(new RegExp(`(?:column projects\\.${escaped} does not exist|Could not find the '${escaped}' column of 'projects' in the schema cache)`,'i'));
}
const disclosure = "SCHEMA-PENDING: Project jurisdiction could not be read because this deployment's database is missing the jurisdiction column. Declaration status, adopting authority and legal applicability are unknown. No jurisdiction readiness or support assessment is made. Study geography has a separate read state.";
function checkProject(row: Json) {
  expect(row.id).toBe(fixture.project);
  expect(row.workspace_id).toBe(fixture.workspace);
  expect(row).not.toHaveProperty('jurisdiction_context');
  expect(row.place_source).toBe('uploaded_file');
  expect(row.place_kind).toBeNull();
  expect(row.place_ref).toBeNull();
  expect(row.place_country_code).toBeNull();
  expect(row.place_subdivision_code).toBeNull();
  expect(row.place_label).toBe('Synthetic uploaded study boundary');
  expect(row.place_geometry_geojson).toEqual(fixture.geometry);
  expect([row.place_min_lon,row.place_min_lat,row.place_max_lon,row.place_max_lat]).toEqual([-1,1,-0.98,1.02]);
  expect(Number(row.estimated_cost_amount)).toBe(125000);
  expect(row.estimated_cost_currency).toBe('EUR');
  expect(row.estimated_cost_basis_year).toBe(2026);
  expect(row.estimated_cost_source_document_id).toBeNull();
  expect([row.latitude,row.longitude]).toEqual([1.01,-0.99]);
}

it('runs the pinned POST against real PostgREST with disclosed identity and object boundaries', async () => {
  const client = makeClient(config.actorJwt, true);
  const service = makeClient(config.serviceJwt, false);
  bridge.client = client;
  bridge.service = service;
  globalThis.fetch = realFetch;
  const reportId = fixture.reports[stage];
  const actorClaims = JSON.parse(Buffer.from(config.actorJwt.split('.')[1],'base64url').toString('utf8'));
  const serviceClaims = JSON.parse(Buffer.from(config.serviceJwt.split('.')[1],'base64url').toString('utf8'));
  expect(actorClaims.sub).toBe(fixture.actor);
  expect(actorClaims.role).toBe('authenticated');
  expect(serviceClaims.role).toBe('service_role');
  const expectedColumns = columns(manifest.projection).filter(v => v !== 'jurisdiction_context');
  let result: Json = { verdict: 'incomplete', stage };
  try {
    // Wide and narrow transport observations precede the baseline route only.
    if (stage === 'baseline') {
      const wide = await client.from('projects').select(manifest.projection).eq('id', fixture.project).maybeSingle();
      expect(wide.data).toBeNull();
      nativeMissing(traces.at(-1)!, 'jurisdiction_context');
      const narrow = await client.from('projects').select(expectedColumns.join(', ')).eq('id', fixture.project).maybeSingle();
      expect(narrow.error).toBeNull();
      checkProject(narrow.data!);
      save('initial-transport.json', { wide: traces.at(-2), narrow: traces.at(-1) });
    }
    const before = await client.from('reports').select('*').eq('id',reportId).single();
    expect(before.error).toBeNull();
    expect(before.data?.status).toBe('draft');
    const initialArtifacts = await client.from('report_artifacts').select('id').eq('report_id',reportId);
    expect(initialArtifacts.error).toBeNull();
    expect(initialArtifacts.data).toEqual([]);
    phase = 'route';
    const routeStart = traces.length;
    // The alias points at a private route copy whose exact bytes the controller seals.
    const { POST } = await import('native-candidate-route');
    const response = await POST(new NextRequest(`http://localhost/api/reports/${reportId}/generate`, {
      method: 'POST', headers: { 'content-type':'application/json' }, body: '{"format":"html"}',
    }), { params: Promise.resolve({ reportId }) });
    const payload = await response.json();
    const routeTrace = traces.slice(routeStart);
    expect(transportBlocked, 'No native write/RPC failure may be softened by the route').toBe(false);
    save('route-response.json', { status: response.status, payload });
    const projects = routeTrace.filter(t => t.path === '/rest/v1/projects');
    expect(projects.length).toBe(['disabled','unrelated','permission'].includes(stage) ? 1 : 2);
    for (const read of projects) {
      expect(read.method).toBe('GET');
      const query = new URLSearchParams(read.query);
      expect(query.get('id')).toBe(`eq.${fixture.project}`);
      expect([...query.keys()].sort()).toEqual(['id','select']);
    }
    const firstProjection = columns(new URLSearchParams(projects[0].query).get('select'));
    expect(firstProjection).toEqual(stage === 'unrelated'
      ? columns(manifest.projection).map(v => v === 'jurisdiction_context' ? 'native_transport_unknown_column' : v)
      : stage === 'permission' ? expectedColumns : columns(manifest.projection));
    phase = 'inspection';
    const artifacts = await client.from('report_artifacts').select('*').eq('report_id',reportId);
    const report = await client.from('reports').select('*').eq('id',reportId).single();
    expect(artifacts.error).toBeNull();
    expect(report.error).toBeNull();
    if (['disabled','unrelated','permission'].includes(stage)) {
      if (stage === 'permission') {
        expect((projects[0].response as Json).code).toBe('42501');
      } else nativeMissing(projects[0],stage === 'unrelated' ? 'native_transport_unknown_column' : 'jurisdiction_context');
      expect(response.status).toBe(500);
      expect(payload).toEqual({ error:'Failed to load report source records' });
      expect(artifacts.data).toEqual([]);
      expect(sink).toEqual([]);
      expect(report.data).toEqual(before.data);
      expect(routeTrace.filter(t => ['POST','PATCH','DELETE','PUT'].includes(t.method))).toEqual([]);
      result = { verdict: stage === 'disabled' ? 'targeted_behavior_failure' : 'refusal_observed', stage,
        status: response.status, projectReads:projects, artifactCount:0, sinkCount:0,
        failedAssertion:stage === 'disabled' ? 'expected route status 200' : null };
      if (stage === 'disabled') {
        // A kill requires the real route response and absence checks above first.
        save('result.json',result);
        expect(response.status, 'disabled fallback must fail the expected route status 200').toBe(200);
      }
      return;
    }
    nativeMissing(projects[0], 'jurisdiction_context');
    expect(routeTrace.filter(t => (t.status ?? 0) >= 400)).toEqual([projects[0]]);
    expect(projects[1].status).toBe(200);
    expect(columns(new URLSearchParams(projects[1].query).get('select'))).toEqual(expectedColumns);
    const rawProject = projects[1].response;
    if (Array.isArray(rawProject)) expect(rawProject).toHaveLength(1);
    const project = (Array.isArray(rawProject) ? rawProject[0] : rawProject) as Json;
    checkProject(project);
    expect(response.status).toBe(200);
    expect(payload.reportId).toBe(reportId);
    expect(payload.format).toBe('html');
    expect(artifacts.data).toHaveLength(1);
    const artifact = artifacts.data![0];
    expect(artifact.id).toBe(payload.artifactId);
    expect(artifact.report_id).toBe(reportId);
    expect(artifact.artifact_kind).toBe('html');
    expect(artifact.generated_by).toBe(fixture.actor);
    expect(artifact.storage_path).toBe(payload.storagePath);
    expect(sink).toHaveLength(1);
    expect(sink[0].path).toBe(artifact.storage_path);
    const html = sink[0].bytes.toString('utf8');
    expect(artifact.metadata_json.htmlContent).toBe(html);
    const context = artifact.metadata_json.sourceContext;
    expect(context.projectGeographyReadState).toBe('ok');
    const pending = context.jurisdictionReadiness;
    const expected = { schema:'openplan.report-project-jurisdiction-schema-pending.v1', scope:'external_handoff',
      projectId:fixture.project, projectRevision:project.updated_at,
      registrySha256:jurisdictionReadinessRegistrySha256(), jurisdictionReadState:'schema_pending',
      studyAreaReadState:'ok', disclosure };
    const hash = sha(canonicalizeActionPayload(expected));
    expect(pending).toEqual({ ...expected,payloadSha256:hash });
    const section = html.match(/<section id="project-jurisdiction-context">([\s\S]*?)<\/section>/)?.[1];
    expect(section).toBeDefined();
    const text = section!.replace(/<[^>]*>/g,' ').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&amp;/g,'&');
    for (const value of [disclosure,hash,expected.schema]) expect(text).toContain(value);
    expect(text).not.toMatch(/No separate declaration|explicitly unresolved|Legacy study-place context|Human-declared project context|Declared country|Recorded at:|Server-resolved identity/);
    expect(html).toContain('Synthetic uploaded study boundary');
    expect(html).toContain('class="geo-area"');
    expect(html).toContain('class="geo-marker"');
    expect(html).toMatch(/EUR\s*125,000/);
    expect(html).toContain('Price year 2026');
    expect(report.data.status).toBe('generated');
    expect(report.data.generated_at).toBe(artifact.generated_at);
    expect(report.data.latest_artifact_kind).toBe('html');
    expect(report.data.latest_artifact_url).toBe(payload.latestArtifactUrl);
    expect(report.data.metadata_json.queueTrace.actorUserId).toBe(fixture.actor);
    expect(report.data.metadata_json.artifactHistory).toBeDefined();
    expect(routeTrace.filter(t => t.path === '/rest/v1/report_artifacts' && t.method === 'POST')).toHaveLength(1);
    expect(routeTrace.filter(t => t.path === '/rest/v1/reports' && t.method === 'PATCH')).toHaveLength(1);
    expect(routeTrace.some(t => t.path === '/rest/v1/rpc/workspace_storage_bytes' && t.status === 200)).toBe(true);
    result = { verdict:'observed',stage,status:200,pending,htmlSha256:sha(html),artifactId:artifact.id,
      generatedAt:artifact.generated_at,projectRevision:project.updated_at,projectReads:projects,
      syntheticAuth:true,syntheticObjectSink:true };
  } finally {
    globalThis.fetch = nativeFetch;
    save('trace.json',traces);
    if (stage !== 'disabled' || result.verdict !== 'targeted_behavior_failure') save('result.json',result);
  }
}, 90000);

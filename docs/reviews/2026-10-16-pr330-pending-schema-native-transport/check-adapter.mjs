import assert from 'node:assert/strict';
import { readFileSync,writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { standaloneRequest } from './transport-adapter.mjs';

const base = 'http://127.0.0.1:31999';
async function check(fn) {
  const get = new Request(`${base}/rest/v1/projects?select=id%2Cname&id=eq.synthetic`, {
    headers:{ authorization:'Bearer synthetic-pure-control', accept:'application/json' },
  });
  const forwarded = fn(get,base);
  assert.equal(new URL(forwarded.url).pathname,'/projects','gateway prefix must be removed');
  assert.equal(new URL(forwarded.url).search,new URL(get.url).search);
  assert.equal(forwarded.headers.get('authorization'),get.headers.get('authorization'));
  assert.equal(forwarded.headers.get('accept'),get.headers.get('accept'));
  assert.equal(forwarded.method,'GET');
  const post = new Request(`${base}/rest/v1/rpc/workspace_storage_bytes`, {
    method:'POST',headers:{'content-type':'application/json'},body:'{"p_workspace_id":"synthetic"}',
  });
  const rpc = fn(post,base);
  assert.equal(new URL(rpc.url).pathname,'/rpc/workspace_storage_bytes');
  assert.equal(rpc.method,'POST');
  assert.equal(await rpc.text(),'{"p_workspace_id":"synthetic"}');
  assert.throws(() => fn(new Request('http://example.invalid/rest/v1/projects'),base),/escaped/);
  assert.throws(() => fn(new Request(`${base}/auth/v1/user`),base),/escaped/);
}
await check(standaloneRequest);
const source = readFileSync(new URL('./transport-adapter.mjs',import.meta.url),'utf8');
const load = async code => (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).standaloneRequest;
await check(await load('// Pure harmless comment.\n'+source));
const broken = source.replace("url.pathname = url.pathname.slice('/rest/v1'.length);",'// prefix adaptation disabled');
assert.notEqual(broken,source);
await assert.rejects(check(await load(broken)),/gateway prefix must be removed/);
await check(standaloneRequest);
const report = { scope:'pure Request adapter only',runtimeExecuted:false,networkCalls:0,
  harmless:'SURVIVED',disabledAdapter:'FAILED_FOR_PREFIX_ASSERTION',restored:'MATCH',
  sourceSha256:createHash('sha256').update(source).digest('hex') };
const privateRoot = '/home/nathaniel/.local/state/openplan/pr330-pending-schema-native-harness-20261016-r2';
assert(process.env.NATIVE_CHECK_OUTPUT?.startsWith(privateRoot+'/checks/'),'private check output must be configured');
const output = process.env.NATIVE_CHECK_OUTPUT+'/adapter-controls.json';
writeFileSync(output,JSON.stringify(report,null,2)+'\n',{mode:0o600,flag:'wx'});
process.stdout.write(JSON.stringify({output:'adapter-controls.json',sha256:createHash('sha256').update(JSON.stringify(report,null,2)+'\n').digest('hex'),networkCalls:0})+'\n');

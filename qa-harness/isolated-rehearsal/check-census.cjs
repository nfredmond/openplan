'use strict';
// Independent status observations. No result is supplied to the application.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const root = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Current/MapServer';
const layers = [[82, 'Plumas County', '06'], [28, 'Klamath Falls', '41'], [36, 'Pine Ridge Reservation', null]];
function request([id, place, state]) {
  const prefix = "UPPER('" + place + "%')";
  const where = "(UPPER(BASENAME) LIKE " + prefix + " OR UPPER(NAME) LIKE " + prefix + ")" +
    (state ? " AND STATE = '" + state + "'" : "");
  const fields = state ? 'GEOID,NAME,BASENAME,STATE' : 'GEOID,NAME,BASENAME,AIANNHFP1,AIANNHFP2,AIANNHFP3';
  return root + '/' + id + '/query?' + new URLSearchParams({
    where, outFields: fields, returnGeometry: 'false', orderByFields: 'BASENAME', resultRecordCount: '40', f: 'json'
  });
}
function classify(status, data) {
  if (status !== 200) return 'http';
  if (data?.error) return 'service';
  if (!Array.isArray(data?.features)) return 'invalid';
  return data.features.length ? 'available' : 'empty';
}
async function check(layer) {
  const start = Date.now(), result = { layer: layer[0], code: null };
  try {
    const res = await fetch(request(layer), { redirect: 'error', signal: AbortSignal.timeout(8000) });
    result.code = res.status;
    const data = await res.json().catch(() => null);
    result.outcome = classify(res.status, data);
    if (Number.isInteger(data?.error?.code)) result.serviceCode = data.error.code;
    if (Array.isArray(data?.features)) result.rows = data.features.length;
  } catch (err) {
    result.outcome = err.name === 'TimeoutError' ? 'timeout' : 'transport';
    if (/^(?:EAI_AGAIN|ENOTFOUND|ECONNRESET|ETIMEDOUT|ECONNREFUSED|UND_ERR_CONNECT_TIMEOUT)$/.test(err.cause?.code))
      result.networkCode = err.cause.code;
  }
  result.ms = Date.now() - start;
  return result;
}
async function main() {
  assert.equal(classify(200,{features:[{}], metadata:{unrelated:true}}),'available');
  assert.equal(classify(200,{features:[]}), 'empty');
  assert.equal(classify(200,{features:[{}],error:{code:400}}), 'service');
  assert.equal(classify(200,{}), 'invalid');
  assert.equal(classify(503,{features:[{}]}),'http');
  if (process.argv[2] === '--check') return;
  assert.equal(process.env.CI, 'true');
  assert.ok(/^ci\d+a\d+$/.test(process.argv[3] || ''));
  const results = [];
  for (const layer of layers) results.push(await check(layer));
  fs.writeFileSync(process.argv[2], JSON.stringify({ results, observed: new Date().toISOString() }), {flag:'wx',mode:0o600});
}
main().catch(()=>{process.exitCode=1;});

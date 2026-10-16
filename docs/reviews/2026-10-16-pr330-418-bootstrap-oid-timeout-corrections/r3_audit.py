"""Read-only seals/preservation audit. No native bootstrap client is invoked."""
import json
from pathlib import Path
import r3_core as core
from r3_sources import ORIGINAL, ORIGINAL_MANIFEST


def main():
    manifest_raw=core.private_file(core.PRIVATE/'manifest.json')
    manifest=json.loads(manifest_raw)
    profile_raw=core.private_file(core.PRIVATE/'source-bindings.json')
    profile=json.loads(profile_raw);core.source_gate(profile)
    assert core.sha(profile_raw)==manifest['sourceBindingsSha256']
    for name,digest in manifest['files'].items():assert core.sha(core.private_file(core.PRIVATE/name))==digest,name
    for name,digest in manifest['packetFiles'].items():assert core.sha((core.PACKET/name).read_bytes())==digest,name
    assert core.sha((ORIGINAL/'manifest.json').read_bytes())==ORIGINAL_MANIFEST
    for name,item in profile['preservedOriginal']['files'].items():
        p=ORIGINAL/name
        assert core.sha(p.read_bytes())==item['sha256'] and p.stat().st_mode & 0o777 == item['mode'],name
    for name,digest in profile['preservedOriginal']['failedAndControlReceipts'].items():
        assert core.sha((ORIGINAL/name).read_bytes())==digest,name
    for p in core.PRIVATE.rglob('*'):
        assert not p.is_symlink(),str(p)
        assert p.stat().st_mode & 0o777 == (0o700 if p.is_dir() else 0o600),(str(p),oct(p.stat().st_mode & 0o777))
    for name in ['admission.json','plan.json','postgres.env','postgrest.env','connection.json','pgpass','runs']:
        assert not (core.PRIVATE/name).exists(),name
    for p in core.PACKET.iterdir():
        if p.is_file():assert '\u2014' not in p.read_text(),p.name
    controls=sorted((core.PRIVATE/'controls').glob('trial-*/result.json'))[-1]
    data=json.loads(controls.read_text())
    record={'manifestSha256':core.sha(manifest_raw),'sourceBindingsSha256':core.sha(profile_raw),
      'sealedInputs':len(manifest['files']),'preservedOriginalInputs':len(profile['preservedOriginal']['files']),
      'latestControlsSha256':core.sha(controls.read_bytes()),'controlCount':len(data['controls']),
      'counts':{key:sum(v['result']==key for v in data['controls']) for key in sorted({v['result'] for v in data['controls']})},
      'packetFiles':manifest['packetFiles'],'nativeAcceptance':False,'admissionPresent':False,
      'runtimeExecuted':False,'privateModes':'directories0700/files0600'}
    core.write(core.PRIVATE/'final-audit.json',core.canonical(record))
    print(json.dumps(record))


if __name__=='__main__':main()

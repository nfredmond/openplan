"""Explicit parent-authorized harness repair, reusing sealed completed controls."""
import ast
import json
import os
from pathlib import Path
import subprocess
import r4_core as core
import r4_checks as checks
import r4_keeper_checks as keeper
from r4_prepare import derived_inputs

PRIOR_FAILURE='05306342aa9a4bdc771dd7ccc324581e99a6d22b1007419560df7529fe391fed'


def permitted_adaptation(name,raw):
    if name=='pure_manager.py':
        return raw.replace(b"PACKET/'r4_checks.py'",b"PACKET/'r4_resume.py'")
    if name=='r4_keeper_checks.py':
        text=raw.decode().replace('SimpleNamespace(Popen=launch,TimeoutExpired=subprocess.TimeoutExpired)',
          'SimpleNamespace(Popen=launch,TimeoutExpired=subprocess.TimeoutExpired,PIPE=subprocess.PIPE)')
        text=text.replace('def run(root,results,fail,profile,files):',
                          'def run(root,results,fail,profile,files,resume_keeper_only=False):')
        lo=text.index('    count,semantic_hash=continuity(profile,files)',text.index('def run('))
        hi=text.index("    folder=root/'keeper-startup-custody'",lo)
        text=text[:lo]+'    if not resume_keeper_only:\n'+''.join('    '+line for line in text[lo:hi].splitlines(keepends=True))+text[hi:]
        return text.encode()
    return raw


def subject_pin(name,before,current):
    assert current==permitted_adaptation(name,before),'completed control subject changed: '+name


def main():
    os.umask(0o077)
    root=core.PRIVATE/'controls/trial-02';root.mkdir(mode=0o700)
    results=checks.RESULTS
    try:
        prior_raw=core.private_file(core.PRIVATE/'controls/trial-01/failure.json')
        assert core.sha(prior_raw)==PRIOR_FAILURE,'prior failed control seal differs'
        prior=json.loads(prior_raw)
        assert prior['failureType']=='AttributeError' and prior['reason']=="'types.SimpleNamespace' object has no attribute 'PIPE'"
        assert len(prior['controls'])==117,'completed control count differs'
        intent=core.private_json(core.PRIVATE/'test-units/controls-01/intent.json')
        snapshot=core.PRIVATE/'failed-controls-01-source'
        for name,digest in intent['packetFiles'].items():
            before=core.private_file(snapshot/name)
            assert core.sha(before)==digest,'failed source snapshot differs: '+name
            subject_pin(name,before,(core.PACKET/name).read_bytes())
        results.extend(prior['controls'])
        source_hashes={p.name:core.sha(p.read_bytes()) for p in core.PACKET.iterdir() if p.suffix in ['.py','.sh']}
        profile,files=derived_inputs()
        # The completed continuity function remains byte-for-byte unchanged.
        before_ast=ast.parse((snapshot/'r4_keeper_checks.py').read_text())
        after_ast=ast.parse(Path(keeper.__file__).read_text())
        function=lambda tree:ast.dump(next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='continuity'))
        assert function(before_ast)==function(after_ast),'completed continuity function changed'
        keeper.run(root,results,checks.expect_failure,profile,files,resume_keeper_only=True)
        checks.expect_failure('resume rejects changed runtime pin',
          lambda:subject_pin('r4_services.py',b'original',b'changed'),'completed control subject changed: r4_services.py')
        direction=subprocess.run(['/usr/bin/npm','run','product:direction:check'],cwd=core.REPO/'openplan',capture_output=True,timeout=30)
        core.write(root/'direction.stdout',direction.stdout);core.write(root/'direction.stderr',direction.stderr)
        assert direction.returncode==0,'nested direction check failed'
        results.append({'control':'actual nested offline direction check','result':'MATCH',
          'stdoutSha256':core.sha(direction.stdout),'stderrSha256':core.sha(direction.stderr)})
        assert source_hashes=={p.name:core.sha(p.read_bytes()) for p in core.PACKET.iterdir() if p.suffix in ['.py','.sh']},'resume subject bytes changed'
        record={'controls':results,'copiedR3ControlCount':113,'reusedCompletedControls':117,
          'newControlCount':len(results)-117,'priorFailedControlSha256':PRIOR_FAILURE,
          'harnessFailureRetained':True,'runtimeCorrectionChangedDuringRepair':False,
          'sourceHashes':source_hashes,'runtimeExecuted':False,'nativeAcceptance':False,
          'blinds':['native SQL parsing/execution/serialization','initialized histories/seeds/roles/settings/grants/ownership',
            'transactions, backend cancellation and external outcomes','native image startup and real client/backend counts',
            'Auth/Storage/CLI binary parity and clean installation','HTTP418/report/workbook/PDF/browser/390px/hosted/recovery/science/human acceptance',
            'SIGKILL/host loss/repeated interruption/disk or cleanup failure']}
        core.write(root/'result.json',core.canonical(record))
        print(json.dumps({'controls':len(results),'reused':117,'new':len(results)-117,
          'sha256':core.sha(core.canonical(record)),'runtimeExecuted':False}))
    except BaseException as error:
        core.write(root/'failure.json',core.canonical({'failureType':type(error).__name__,'reason':str(error),'controls':results}))
        raise


if __name__=='__main__':main()

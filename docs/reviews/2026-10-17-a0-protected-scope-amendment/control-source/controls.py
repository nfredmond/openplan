"""Held 18-observation source. Only a separately granted entry may call run()."""
import builtins
import importlib.util
import json
import os
from pathlib import Path
import selectors
import subprocess
import sys
import time
import traceback
from types import SimpleNamespace

import inert_fixture as f
from inert_io import JsonFacade, Ownership, Paths, os_facade
from pipe_surface import Selector, Surface
from readers import exact_named, reader_cases

HERE = Path(__file__).resolve().parent
NAMES = ('catalogue_policy', 'catalogue_transport', 'catalogue')
MISSING = object()
ARTIFACT_LIMIT = 67108864
ANCHORS = {
 'call': '    amended_scope=derive_scope_amendment(bindings)',
 'hash': "    p.same(AMENDMENT_RECORD_PIN['sha256'],p.digest(record_raw),'scope-amendment-record-hash-before-json')",
 'descriptor': "    same(AMENDMENT_RECORD_PIN,{'bytes':len(record_raw),'sha256':p.digest(record_raw),'mode':info.st_mode&0o777,'uid':info.st_uid,'gid':info.st_gid},'record-descriptor')",
 'typed': "    p.equal(derived,record,'scope-amendment-complete-typed-record')",
 'live': "    p.same(expected['scopeSHA256'],value['scope'],'amended-protected-scope')",
}
MUTATIONS = {
 'T1': [('call', '    amended_scope=SCOPE_SHA')],
 'T2': [('hash', '    pass  # paired TEST removal: raw hash'),
        ('descriptor', '    pass  # paired TEST removal: descriptor hash')],
 'T3': [('typed', '    pass  # TEST removal: complete typed record')],
 'T4': [('live', '    pass  # TEST removal: live scope')],
 'T5': [('live', "    p.same(SCOPE_SHA,value['scope'],'amended-protected-scope')")],
}
CASES = [
 {'id':'harmlessFIRST', 'record':'original', 'requests':7, 'expected':None},
 {'id':'baseline', 'record':'original', 'requests':7, 'expected':None},
 {'id':'intact-bad-record', 'record':'bad', 'requests':0,
  'expected':'ValueError:scope-amendment-record-hash-before-json'},
 {'id':'intact-version-bool', 'record':'version-bool', 'requests':0,
  'expected':'ValueError:scope-amendment-complete-typed-record'},
 {'id':'intact-event-true', 'record':'event-true', 'requests':0,
  'expected':'ValueError:scope-amendment-complete-typed-record'},
 {'id':'intact-old-live-scope', 'record':'original', 'wrongScope':True, 'requests':4,
  'expected':'ValueError:amended-protected-scope'},
 {'id':'T1', 'record':'bad', 'requests':0,
  'expected':'AssertionError:scope-prerequisite-before-transport'},
 {'id':'T2', 'record':'bad', 'requests':0,
  'expected':'AssertionError:scope-record-unhashed-decode'},
 {'id':'T3', 'record':'version-bool', 'requests':0,
  'expected':'AssertionError:scope-complete-record-mismatch-accepted'},
 {'id':'T4', 'record':'original', 'wrongScope':True, 'requests':7,
  'expected':'AssertionError:scope-wrong-live-value-accepted'},
 {'id':'T5', 'record':'original', 'requests':4,
  'expected':'AssertionError:scope-valid-amendment-rejected'},
 {'id':'restored', 'record':'original', 'requests':7, 'expected':None},
]


def typed(a, b):
    if type(a) is not type(b): return False
    if type(a) is dict: return a.keys() == b.keys() and all(typed(a[k], b[k]) for k in a)
    if type(a) is list: return len(a) == len(b) and all(typed(x, y) for x, y in zip(a, b))
    return a == b


def strict(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            f.check(key not in result, 'control-json-duplicate')
            result[key] = value
        return result
    def constant(_): raise ValueError('control-json-nonfinite')
    return json.loads(raw, object_pairs_hook=pairs, parse_constant=constant)


def descriptor(path):
    info = path.lstat()
    f.check(path.is_file() and not path.is_symlink(), 'control-data-kind')
    raw = path.read_bytes()
    return {'bytes':len(raw), 'sha256':f.sha(raw), 'mode':info.st_mode & 0o777,
            'uid':info.st_uid, 'gid':info.st_gid}


def durable(path, raw, exclusive=True):
    """Retain a primary failure; attempt each owned close independently."""
    fd = directory = None
    primary = None
    issues = []
    try:
        flags = os.O_WRONLY | os.O_NOFOLLOW
        flags |= (os.O_CREAT | os.O_EXCL) if exclusive else os.O_TRUNC
        fd = os.open(path, flags, 0o600)
        os.fchmod(fd, 0o600)
        pending = memoryview(raw)
        while pending:
            count = os.write(fd, pending)
            f.check(count > 0, 'control-evidence-zero-write')
            pending = pending[count:]
        os.fsync(fd)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        os.fsync(directory)
    except BaseException as error:
        primary = (error, error.__traceback__)
    finally:
        for item in (directory, fd):
            if item is not None:
                try: os.close(item)
                except BaseException as error: issues.append(error)
    if primary is not None:
        if hasattr(primary[0], 'add_note'):
            for error in issues: primary[0].add_note('owned evidence close: ' + repr(error))
        raise primary[0].with_traceback(primary[1])
    if issues: raise RuntimeError('control-evidence-close-failure') from issues[0]


def record(path, value):
    raw = f.wire(value)
    f.check(len(raw) <= 4194304, 'control-record-byte-bound')
    durable(path, raw)


def mkdir(path):
    path.mkdir(mode=0o700)


def pin_inputs(config):
    for name, pin in config['readOnly'].items():
        f.check(typed(pin, descriptor(Path(name))), 'control-readonly-pin:' + name)
    for item in [config['record'], config['bindings'], *config['runtime'].values()]:
        f.check(typed(item['pin'], descriptor(Path(item['path']))), 'control-fixed-subject-pin')


def rewrite(path, raw):
    # Only a new owned TEST overlay is mutable. Failed journals are never removed.
    f.check(path.is_file() and not path.is_symlink(), 'control-overlay-kind')
    durable(path,raw,exclusive=False)
    f.check(path.read_bytes() == raw and path.stat().st_mode & 0o777 == 0o600,
            'control-overlay-restored')


def model(case_root, config, base, case, bad_record):
    source_root = case_root / 'source-root'; mkdir(source_root)
    runtime = source_root / 'runtime'; mkdir(runtime)
    for name, raw in base.items(): durable(runtime/name, raw)
    bindings = strict(Path(config['bindings']['path']).read_bytes())
    source_review = b'INERT_SOURCE_REVIEW_NOT_AUTHORITY\n'
    operation_review = b'INERT_OPERATION_REVIEW_NOT_AUTHORITY\n'
    durable(source_root/'source-review.md', source_review)
    durable(source_root/'operation-review.md', operation_review)
    now = int(time.time())
    admission = {'schema':1, 'stage':'catalogue', 'target':f.TARGET, 'oid':6227945,
       'systemIdentifier':f.SYSTEM, 'source':'f8a571bb0a18b8b6501870acb5ef1e760d487e1c',
       'app':'d577a9cd955018b3253f42b3d9af2a96a9a10b53',
       'connector':'228ce912b1cf63dba408445422dc6e2b690d91f4', 'unit':f.UNIT, 'uid':1000,
       'nativeOperationGranted':True, 'exclusive':True, 'memoryBytes':536870912,
       'swapBytes':0, 'cpuPercent':50, 'tasksMax':64, 'runtimeSeconds':180,
       'sourceReviewSHA256':f.sha(source_review), 'operationReviewSHA256':f.sha(operation_review),
       'notBefore':now-1, 'notAfter':now+179, 'INERT_MODEL_ONLY':True}
    def join():
        bindings['runtime'] = {name:f.sha((runtime/name).read_bytes()) for name in base}
        binding_raw = f.wire(bindings)
        admission['bindingsSHA256'] = f.sha(binding_raw)
        return binding_raw, f.wire(admission)
    original_bindings, original_admission = join()
    durable(source_root/'catalogue-bindings.json', original_bindings)
    durable(source_root/'catalogue-admission.json', original_admission)
    text = base['catalogue.py'].decode('utf-8')
    if case['id'] == 'harmlessFIRST': text += '\n# Harmless supplied source comment.\n'
    for key, replacement in MUTATIONS.get(case['id'], []):
        f.check(text.count(ANCHORS[key]) == 1, 'control-mutation-anchor-unique')
        text = text.replace(ANCHORS[key], replacement, 1)
    rewrite(runtime/'catalogue.py', text.encode('utf-8'))
    binding_raw, admission_raw = join()
    rewrite(source_root/'catalogue-bindings.json', binding_raw)
    rewrite(source_root/'catalogue-admission.json', admission_raw)
    system = case_root/'supplied-system'; mkdir(system)
    values = {'/proc/self/status':'Uid:\t1000\t1000\t1000\t1000\n',
       '/proc/self/cgroup':'0::/INERT_A0/'+f.UNIT+'.service\n'}
    prefix = '/sys/fs/cgroup/INERT_A0/'+f.UNIT+'.service/'
    values.update({prefix+k:v+'\n' for k,v in {'memory.max':'536870912',
        'memory.swap.max':'0', 'cpu.max':'50000 100000', 'pids.max':'64'}.items()})
    system_files = {}
    for i, (logical, value) in enumerate(values.items()):
        path = system/str(i); durable(path, value.encode('ascii')); system_files[logical] = path
    supplied_record = bad_record if case['record']=='bad' else Path(config['record']['path'])
    return source_root, runtime, supplied_record, system_files, original_bindings, original_admission


def load_subject(case_root, runtime, paths, owner, surface, facade, observer_events, case):
    logical_path = paths.path_class()
    scoped_os = os_facade(paths, owner, surface)
    actual_import = builtins.__import__
    modules = {}
    for name in NAMES:
        record(case_root/('subject-import-intent-'+name+'.json'), {
            'module':name, 'logicalFile':f.ROOT+'/runtime/'+name+'.py',
            'sourceSHA256':f.sha((runtime/(name+'.py')).read_bytes()),
            'effect':'INERT_MODULE_LOCAL_FACADES_ONLY', 'native':False})
        def importer(module_name, globals=None, locals=None, fromlist=(), level=0):
            if level == 0:
                if module_name in modules: return modules[module_name]
                if module_name == 'pathlib': return SimpleNamespace(Path=logical_path)
                if module_name == 'os': return scoped_os
                if module_name == 'json' and globals.get('__name__') == 'catalogue': return facade
                if module_name == 'subprocess': return SimpleNamespace(Popen=surface.popen, PIPE=-1)
                if module_name == 'selectors': return SimpleNamespace(DefaultSelector=lambda:Selector(surface),
                    EVENT_READ=selectors.EVENT_READ, EVENT_WRITE=selectors.EVENT_WRITE)
                if module_name == 'sys' and globals.get('__name__') == 'catalogue':
                    return SimpleNamespace(argv=[f.ROOT+'/runtime/catalogue.py','--capture-once'])
            return actual_import(module_name, globals, locals, fromlist, level)
        spec = importlib.util.spec_from_file_location(name, runtime/(name+'.py'))
        module = importlib.util.module_from_spec(spec)
        module.__file__ = f.ROOT+'/runtime/'+name+'.py'
        module.__builtins__ = dict(vars(builtins), __import__=importer, open=paths.open)
        modules[name] = module; sys.modules[name] = module
        spec.loader.exec_module(module)
    transport = modules['catalogue_transport']
    actual_class = transport.Transport
    def observed(*args, **kwargs):
        observer_events.append({'classModule':actual_class.__module__,
            'className':actual_class.__qualname__, 'args':[str(x) for x in args],
            'kwargs':dict(kwargs), 'delegated':False})
        f.check(actual_class is saved_class and len(args)==1 and not kwargs
                and str(args[0])==f.ROOT+'/catalogue-attempt', 'transport-observer-shape')
        if case['id']=='T1':
            f.check(f.sha(paths.physical(f.ROOT+'/scope-amendment-record.json').read_bytes())
                    ==facade.bad_sha and facade.events==[], 'oracle-skipped-bad-record')
            raise AssertionError('scope-prerequisite-before-transport')
        if case['id']=='T3':
            f.check(typed(facade.events,[{'rawSHA256':f.RECORD,'actualParserDelegatedFirst':True,
                     'counterfactual':'version-int-to-bool'}]), 'oracle-version-model-arrived')
            raise AssertionError('scope-complete-record-mismatch-accepted')
        observer_events[-1]['delegated'] = True
        return actual_class(*args, **kwargs)
    saved_class = actual_class
    transport.Transport = observed
    return modules, actual_class


def custody(root, surface, count):
    attempt = root/'catalogue-attempt'
    if count == 0:
        f.check(not list(attempt.glob('request-*')) if attempt.exists() else True,
                'oracle-no-popen-journal')
        return []
    names = sorted(x.name for x in attempt.glob('request-*'))
    f.check(names == ['request-%03d'%x for x in range(1,count+1)], 'oracle-request-sequence')
    joined = []
    for n in range(1,count+1):
        folder = attempt/('request-%03d'%n)
        intent = strict((folder/'intent.json').read_bytes())
        input_raw = (folder/'input.bin').read_bytes()
        f.check(typed(intent, {'argv':f.argv(n),'environment':f.environment(n),
            'purpose':'manager-self' if n==1 else 'native',
            'timeout':{1:5,2:10,3:5,4:45,5:45,6:45,7:10}[n],
            'streamByteLimit':{1:16384,2:65536,3:4096,4:8388608,5:8388608,6:8388608,7:65536}[n],
            'inputSHA256':f.sha(surface.inputs[n]),'inputFile':None,'uid':1000,
            'controllerPID':f.PID,'retry':'FORBIDDEN'}) and input_raw==surface.inputs[n],
            'oracle-request-intent-input')
        f.check(typed(strict((folder/'returned-process.json').read_bytes()),
                {'pid':710100+n,'ack':'process-returned-only'}), 'oracle-returned-pid')
        raw = (folder/'stdout.bin').read_bytes(); err = (folder/'stderr.bin').read_bytes()
        wanted = (f.manager_wire() if n==1 else f.wire(f.container()) if n in (2,7)
            else b'' if n==3 else f.wire(f.identity(n))+f.wire(f.body(surface.expected,
                    surface.inventory,n,surface.wrong_scope)))
        f.check(raw==wanted and err==b'', 'oracle-raw-stream')
        terminal = strict((folder/'terminal.json').read_bytes())
        fields = {'returncode','errorType','elapsedSeconds','timeoutSeconds','classification',
            'backend','commitACK','observedStdoutBytes','observedStderrBytes','stdoutBytes',
            'stderrBytes','stdoutSHA256','stderrSHA256'}
        f.check(set(terminal)==fields and type(terminal['elapsedSeconds']) in (int,float)
            and 0<=terminal['elapsedSeconds']<intent['timeout'], 'oracle-terminal-shape-time')
        remainder = {k:v for k,v in terminal.items() if k!='elapsedSeconds'}
        f.check(typed(remainder, {'returncode':0,'errorType':None,'timeoutSeconds':intent['timeout'],
            'classification':'terminal','backend':'unassessed','commitACK':'unassessed',
            'observedStdoutBytes':len(raw),'observedStderrBytes':0,'stdoutBytes':len(raw),
            'stderrBytes':0,'stdoutSHA256':f.sha(raw),'stderrSHA256':f.sha(b'')}), 'oracle-terminal-custody')
        if n in (4,5,6):
            surface.dependent_custody(n)
            f.check(typed(strict((folder/'ready.json').read_bytes()),f.identity(n)), 'oracle-ready-identity')
        joined.append({'request':n, 'stdoutSHA256':f.sha(raw), 'stdoutBytes':len(raw),
            'inputSHA256':f.sha(input_raw),'terminalSHA256':f.sha((folder/'terminal.json').read_bytes())})
    return joined


def completed_outputs(root, surface, case):
    attempt = root/'catalogue-attempt'
    observed_scopes = []
    for filename, n in [('before.json',4),('catalogue.json',5),('verification.json',6)]:
        output = strict((attempt/filename).read_bytes())
        f.check(typed(output, f.body(surface.expected,surface.inventory,n,surface.wrong_scope)),
                'oracle-saved-output-full')
        request = (attempt/('request-%03d'%n)/'stdout.bin').read_bytes().splitlines()[1]
        f.check(typed(strict(request),output), 'oracle-saved-output-raw-custody')
        observed_scopes.append(output['scope'])
    complete = strict((attempt/'complete.json').read_bytes())
    f.check(typed(complete, {'stage':'catalogue','status':'capture-complete',
        'source':'f8a571bb0a18b8b6501870acb5ef1e760d487e1c','app':'d577a9cd955018b3253f42b3d9af2a96a9a10b53',
        'sourceClosureComplete':False,'fixtureLaunchable':False,
        'priorPhysicalKindOrOIDEquivalence':'UNPROVED','unresolvedFunctionOIDs':[],
        'claim':'READ ONLY current catalogue observations only. Root must accept structural/source/permission findings separately.'}),
        'oracle-complete-flags')
    ack = strict((attempt/'manager-ack.json').read_bytes())
    f.check(ack['entry']['pid']==f.PID and ack['entry']['invocation']==f.INV
        and ack['unitName']==f.UNIT and ack['request']=='request-001', 'oracle-manager-ack')
    if case['id']=='T4':
        f.check(typed(observed_scopes,[f.OLD,f.OLD,f.OLD]) and f.OLD!=f.NEW,
                'oracle-wrong-scope-model-arrived')
        if any(value!=f.NEW for value in observed_scopes):
            raise AssertionError('scope-wrong-live-value-accepted')
    for name in ('before.json','catalogue.json','verification.json'):
        f.check(strict((attempt/name).read_bytes())['scope']==f.NEW, 'oracle-derived-scope-all-three')


def run_case(scratch, config, base, case, bad_record, deadline):
    folder = scratch/case['id']; mkdir(folder)
    owner = Ownership(); modules = {}; saved_class = None; primary = None
    primary_text = None
    surface = None; observer_events = []; issues = []; joined = []
    saved_modules = {name:sys.modules.get(name,MISSING) for name in NAMES}
    saved_path = list(sys.path); old_umask = os.umask(0o077)
    saved_globals = (json.loads,json.dumps,os.open,subprocess.Popen,selectors.DefaultSelector)
    source_root = runtime = baseline_bindings = baseline_admission = None
    setup_complete = False
    facade = JsonFacade(case,f.sha(bad_record.read_bytes()))
    try:
        source_root,runtime,supplied,system,baseline_bindings,baseline_admission = model(
            folder,config,base,case,bad_record)
        setup_complete = True
        surface = Surface(config,source_root,f.retained(config),owner,case.get('wrongScope',False),deadline)
        paths = Paths(config,source_root,runtime,supplied,system,owner)
        modules,saved_class = load_subject(folder,runtime,paths,owner,surface,facade,observer_events,case)
        try:
            modules['catalogue'].main()
        except BaseException as error:
            if case['id']=='T5' and type(error) is ValueError and str(error)=='amended-protected-scope':
                raise AssertionError('scope-valid-amendment-rejected') from error
            raise
        f.check(case['requests']==7, 'oracle-intact-refusal-missing')
        joined = custody(source_root,surface,7)
        completed_outputs(source_root,surface,case)
    except BaseException as error:
        primary = (error,error.__traceback__)
        try:
            primary_text = ''.join(traceback.format_exception(type(error),error,error.__traceback__))
        except BaseException as formatting_error:
            issues.append({'phase':'primary-traceback-format','type':type(formatting_error).__name__,
                           'message':str(formatting_error)})
    finally:
        if modules and saved_class is not None: modules['catalogue_transport'].Transport = saved_class
        if surface is not None: issues.extend(surface.cleanup())
        issues.extend(owner.cleanup())
        for name, value in saved_modules.items():
            if value is MISSING: sys.modules.pop(name,None)
            else: sys.modules[name] = value
        sys.path[:] = saved_path
        try: os.umask(old_umask)
        except BaseException as error:
            issues.append({'phase':'umask-restoration','type':type(error).__name__,'message':str(error)})
        actions = [('global-delegates', lambda:f.check(
            (json.loads,json.dumps,os.open,subprocess.Popen,selectors.DefaultSelector)==saved_globals,
            'control-global-delegate-drift'))]
        if runtime is not None:
            actions.extend((name,lambda name=name,raw=raw:rewrite(runtime/name,raw))
                           for name,raw in base.items())
            actions.extend([
                ('scratch-bindings',lambda:rewrite(source_root/'catalogue-bindings.json',baseline_bindings)),
                ('scratch-admission',lambda:rewrite(source_root/'catalogue-admission.json',baseline_admission))])
        for item in [*config['runtime'].values(),config['bindings'],config['record']]:
            actions.append((item['path'],lambda item=item:f.check(
                typed(descriptor(Path(item['path'])),item['pin']), 'control-real-source-restoration')))
        for label, action in actions:
            try: action()
            except BaseException as error:
                issues.append({'phase':'restoration','label':label,
                               'type':type(error).__name__,'message':str(error)})
        if surface is not None:
            try:
                f.check(len(surface.calls)==case['requests'], 'oracle-popen-count')
                joined = custody(source_root,surface,case['requests'])
                if case['requests']==0: f.check(not surface.processes, 'oracle-no-transport-process')
                if case['id'] in ('T1','T3'):
                    f.check(len(observer_events)==1 and observer_events[0]['delegated'] is False,
                            'oracle-blocked-constructor')
                elif case['requests']>0:
                    f.check(len(observer_events)==1 and observer_events[0]['delegated'] is True,
                            'oracle-delegated-actual-constructor')
                else: f.check(observer_events==[], 'oracle-transport-forbidden')
                if case['id']=='intact-bad-record': f.check(facade.events==[], 'oracle-hash-before-parser')
                if case['id']=='T2': f.check(len(facade.events)==1 and facade.events[0]['actualParserDelegatedFirst'],
                                           'oracle-unhashed-parser-observation')
            except BaseException as error:
                issues.append({'phase':'independent-custody','type':type(error).__name__,'message':str(error)})
        report = {'id':case['id'], 'expected':case['expected'],
            'actual':None if primary is None else type(primary[0]).__name__+':'+str(primary[0]),
            'primaryTraceback':primary_text,
            'cleanupIssues':issues,'constructorObservations':observer_events,'jsonObservations':facade.events,
            'fakePopen':[] if surface is None else surface.calls,'requestCustody':joined,
            'ownedFDEvents':owner.events,'sourceRestored':setup_complete and not issues,
            'setupComplete':setup_complete,'native':False}
        try: record(folder/'outcome.json',report)
        except BaseException as error:
            issues.append({'phase':'outcome-record','type':type(error).__name__,'message':str(error)})
    if issues:
        if primary is not None:
            primary[0].add_note('CONTROL CLEANUP/CUSTODY FAILED: '+repr(issues))
            raise primary[0].with_traceback(primary[1])
        raise RuntimeError('control-cleanup-or-evidence-refusal:'+repr(issues))
    wanted = case['expected']
    if wanted is None:
        if primary is not None: raise primary[0].with_traceback(primary[1])
    else:
        kind, message = wanted.split(':',1)
        accepted = primary is not None and ((kind=='AssertionError' and exact_named(primary[0],message))
            or (kind=='ValueError' and type(primary[0]) is ValueError and str(primary[0])==message))
        if not accepted:
            if primary is not None: raise primary[0].with_traceback(primary[1])
            raise AssertionError('control-missing-exact-failure:'+case['id'])
    outcome = folder/'outcome.json'
    return {'id':case['id'],'expected':wanted,'actual':report['actual'],
            'outcome':str(outcome),'outcomeSHA256':f.sha(outcome.read_bytes()),
            'outcomeBytes':outcome.stat().st_size,'fakePopenCount':len(report['fakePopen']),
            'cleanupIssues':[],'sourceRestored':True,'native':False}


def run(scratch, deadline):
    config = strict((HERE/'SOURCE_INPUTS.json').read_bytes())
    f.check(os.getuid()==1000 and sys.dont_write_bytecode and scratch.is_dir(), 'control-held-entry')
    pin_inputs(config)
    base = {name:Path(item['path']).read_bytes() for name,item in config['runtime'].items()}
    for literal in ANCHORS.values():
        f.check(base['catalogue.py'].decode('utf-8').count(literal)==1, 'control-anchor-unique')
    original = Path(config['record']['path']).read_bytes()
    f.check(len(original)==17760 and original.startswith(b'{\n') and f.sha(original)==f.RECORD,
            'control-original-record-literal')
    data = strict(original)
    f.check(typed(data['expectedScope'], {'databaseRows':616,'valueBytes':85178,'valueSHA256':f.NEW})
        and data['originalScope']['databaseRows']==615 and data['originalScope']['valueBytes']==85047
        and data['originalScope']['valueSHA256']==f.OLD and data['insertion']['rowBytes']==129
        and data['insertion']['insertedBytes']==131, 'control-independent-record-literals')
    shared = scratch/'shared'; mkdir(shared)
    bad = shared/'bad-record.json'; durable(bad,original[:1]+b'\t'+original[2:])
    results = []
    for case in CASES:
        f.check(time.monotonic()<deadline,'control-deadline-stop')
        results.append(run_case(scratch,config,base,case,bad,deadline))
        total = sum(x.stat().st_size for x in scratch.rglob('*') if x.is_file())
        f.check(total<=ARTIFACT_LIMIT,'control-artifact-observed-bound')
    for name, error, expected in reader_cases():
        actual = exact_named(error,'scope-reader-exact-sentinel')
        f.check(type(actual) is bool and actual is expected, 'control-exact-reader:'+name)
        results.append({'id':name,'accepted':actual,'expected':expected,'native':False})
    pin_inputs(config)
    f.check(len(results)==18 and sum(x.get('fakePopenCount',0) for x in results)==36,
            'control-sealed-selection')
    record(scratch/'results.json',{'observations':results,'count':18,'survivors':3,
        'intactRefusals':4,'namedVariants':5,'logicalBoundaries':4,'readers':6,
        'fakePopen':36,'native':0,'sourceClosureComplete':False,'fixtureLaunchable':False})
    return {'observations':18,'fakePopen':36,'native':0}

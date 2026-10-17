"""Four held threshold/reason observations. No bwrap or sandbox execution."""

GUARD = "need(len(argv)-1<=9000,'wrapper-bwrap-cumulative-argument-limit')"
REASON = 'wrapper-bwrap-cumulative-argument-limit'


def insist(value, label):
    if not value: raise AssertionError(label)


def definitions(source, window):
    namespace = {'need':window.need}
    # Compilation and execution occur only in a separately granted pure window.
    exec(compile(source,'_a0_argument_limit_source_capsule.py','exec'),namespace)
    guard = namespace['guard']
    insist(guard.__globals__ is namespace and guard.__globals__['need'] is window.need,
           'argument-capsule-actual-need-globals')
    return guard


def refusal(call):
    try: call()
    except BaseException as error:
        if type(error) is not RuntimeError or str(error)!=REASON: raise
        return
    raise AssertionError('wrapper-argument-limit-missing-refusal')


def run(config, window):
    original = pin = None
    rows = []
    calls = 0
    primary = trace = None
    issues = []
    restoration = {'exact':False}

    def invoke(guard, length):
        nonlocal calls
        calls += 1
        guard(['INERT_ARGUMENT']*length)

    def pair(guard):
        invoke(guard,9001)
        refusal(lambda:invoke(guard,9002))

    try:
        original = window.raw(window.HERE/'window.py')
        pin = window.filepin(window.HERE/'window.py')
        insist(window.same(pin,config['inputs'][str(window.HERE/'window.py')]),
               'argument-capsule-full-window-pin')
        text = original.decode('utf-8')
        selected = [line.strip() for line in text.splitlines() if line.strip()==GUARD]
        insist(len(selected)==1 and text.count(GUARD)==1,'argument-capsule-unique-actual-line')
        capsule = 'def guard(argv):\n    '+selected[0]+'\n'

        start = calls
        pair(definitions('# Harmless capsule comment\n'+capsule,window))
        rows.append({'name':'harmlessFIRST','outcome':'SURVIVED','guardCalls':calls-start})

        start = calls
        pair(definitions(capsule,window))
        rows.append({'name':'intact-boundary','outcome':'SURVIVED','guardCalls':calls-start})

        start = calls
        try:
            refusal(lambda:invoke(definitions(capsule.replace(GUARD,'pass',1),window),9002))
        except BaseException as error:
            if type(error) is not AssertionError or str(error)!='wrapper-argument-limit-missing-refusal': raise
            rows.append({'name':'guard-omission','outcome':'KILLED',
                'fullClass':'builtins.AssertionError','message':str(error),'guardCalls':calls-start})
        else: raise AssertionError('argument-capsule-mutant-survived')

        start = calls
        pair(definitions(capsule,window))
        rows.append({'name':'restored','outcome':'SURVIVED','guardCalls':calls-start})
        insist(len(rows)==4 and [row['guardCalls'] for row in rows]==[2,2,1,2]
               and calls==7,'argument-capsule-finite-count')
    except BaseException as error: primary=error; trace=error.__traceback__
    finally:
        if original is not None and pin is not None:
            def check_source():
                insist(window.raw(window.HERE/'window.py')==original
                    and window.same(window.filepin(window.HERE/'window.py'),pin),
                    'argument-capsule-source-restoration')
                restoration['exact']=True
            window.attempt(issues,'argument-capsule-readonly-source',check_source)
        window.attempt(issues,'argument-capsule-record',lambda:window.write(
            window.ATTEMPT/'argument-limit-controls.json',{
                'cases':rows,'selectedGuardCalls':calls,'sourcePin':pin,
                'sourceBytesAndModeUnchanged':restoration['exact'],'cleanupIssues':list(issues),
                'completed':primary is None and not issues and len(rows)==4 and calls==7,
                'thresholdAndReasonCapsuleOnly':True,
                'actualNeedBindingConfirmedForCompletedCases':bool(rows),
                'realBwrapParserProved':False,'sandboxConstructionOrWiringProved':False,
                'kernelBehaviorProved':False,'native':False}))
    window.propagate(primary,trace,issues)

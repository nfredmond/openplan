"""Four NEW wrapper-only identity/stream controls, separately counted from18."""


def insist(value, label):
    if not value: raise AssertionError(label)


def refused(call, reason, label):
    try: call()
    except BaseException as error:
        insist(type(error) is RuntimeError and str(error)==reason,
               label+':wrong-refusal:'+type(error).__name__+':'+str(error))
        return
    raise AssertionError(label)


def definitions(source, window):
    namespace={'need':window.need,'same':window.same,'STREAMS':dict(window.STREAMS)}
    # Executed only inside the later separately granted pure window.
    exec(compile(source,'_a0_scope_new_wrapper_guard_source.py','exec'),namespace)
    insist(all(namespace[n].__globals__ is namespace for n in ['identity_policy','stream_policy']),
           'wrapper-control-actual-function-globals')
    return namespace


def scenario(core):
    core['identity_policy'](1000,1000,[[1000,1000,1]],[[1000,1000,1]])
    refused(lambda:core['identity_policy'](0,1000,[[0,1000,1]],[[1000,1000,1]]),
            'wrapper-uid-gid-map','wrapper-identity-missing-refusal')
    core['stream_policy']('stdout',3,3,3)
    refused(lambda:core['stream_policy']('stdout',1048577,1048577,1048577),
            'wrapper-parent-stream-accounting','wrapper-stream-missing-refusal')


def run(config, window):
    original=window.raw(window.HERE/'window.py'); pin=window.filepin(window.HERE/'window.py')
    text=original.decode('utf-8')
    first=text.index('\ndef identity_policy('); last=text.index('\ndef artifact_policy(',first)
    selected=text[first:last]
    identity="need(type(uid) is int and type(gid) is int and uid==gid==1000 and same(uid_map,[[1000,1000,1]]) and same(gid_map,[[1000,1000,1]]),'wrapper-uid-gid-map')"
    stream="need(name in STREAMS and all(type(x) is int and x>=0 for x in [observed,retained,actual]) and retained==actual and retained<=observed<=STREAMS[name],'wrapper-parent-stream-accounting')"
    insist(selected.count(identity)==selected.count(stream)==1,'wrapper-control-unique-new-anchors')
    rows=[]; primary=trace=None; issues=[]
    try:
        scenario(definitions('# Harmless NEW wrapper comment\n'+selected,window))
        rows.append({'name':'harmlessFIRST','outcome':'SURVIVED','guardCalls':4})
        for name,anchor,label,calls in [
            ('identity',identity,'wrapper-identity-missing-refusal',2),
            ('stream',stream,'wrapper-stream-missing-refusal',4)]:
            try: scenario(definitions(selected.replace(anchor,'pass',1),window))
            except BaseException as error:
                if type(error) is not AssertionError or str(error)!=label: raise
                rows.append({'name':name,'outcome':'KILLED','fullClass':'builtins.AssertionError',
                    'message':str(error),'guardCalls':calls})
            else: raise AssertionError('wrapper-mutant-survived:'+name)
        scenario(definitions(selected,window))
        rows.append({'name':'restored','outcome':'SURVIVED','guardCalls':4})
        insist(len(rows)==4 and sum(x['guardCalls'] for x in rows)==14,'wrapper-control-finite-count')
    except BaseException as error: primary=error; trace=error.__traceback__
    finally:
        window.attempt(issues,'wrapper-control-readonly-source',lambda:insist(
            window.raw(window.HERE/'window.py')==original and window.same(window.filepin(window.HERE/'window.py'),pin),
            'wrapper-source-restoration'))
        window.attempt(issues,'wrapper-control-record',lambda:window.write(window.ATTEMPT/'wrapper-controls.json',{
            'cases':rows,'selectedGuardCalls':sum(x['guardCalls'] for x in rows),'cleanupIssues':list(issues),
            'sourceBytesAndModeUnchanged':not issues,'native':False,
            'actualFilesystemFailureCoverageProved':False,'wholeWrapperFailureCoverageProved':False}))
    window.propagate(primary,trace,issues)
    window.module(window.HERE/'argument_limit_controls.py',
        'a0_scope_argument_limit_controls',config).run(config,window)

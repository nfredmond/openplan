"""Held H8 controls: supplied actions, actual helper and owned real FDs only."""
import copy
import os
from pathlib import Path
import stat
import sys
import types

import m1_harness_finalization as F
import m1_harness_control_support as S

LATER_CLOSE_ANCHOR = b'    for operation, action in actions:\n'
PRIMARY_ANCHOR = b'        raise BaseException.with_traceback(primary, saved_tb) from secondary  # ORIGIN:preserve-primary\n'
FOREIGN_ANCHOR = b'    if sys.modules.get(name) is not module:\n        raise refusal  # ORIGIN:foreign-registry-refusal\n'


class SuppliedHarnessError(RuntimeError):
    pass


def _primary_error():
    primary = SuppliedHarnessError('harness:supplied-primary')
    cause, context = RuntimeError('harness:prior-cause'), ValueError('harness:prior-context')
    primary.__cause__, primary.__context__, primary.__suppress_context__ = cause, context, False
    try:
        raise primary  # ORIGIN:original-primary
    except SuppliedHarnessError as caught:
        return caught, caught.__traceback__, cause, context


def _owned_file(root, name, tokens):
    path = root / name
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o600)
    token = F.FDToken(fd,name)
    tokens.append(token)
    token.capture_identity()
    offset = 0
    raw = b'M1FD0001'
    while offset < len(raw):
        used=os.write(fd,raw[offset:])
        S.require(used>0,'harness:fixture-short-write')
        offset+=used
    return token,path


def _fixture_check(path):
    found=path.lstat()
    S.require(stat.S_ISREG(found.st_mode) and stat.S_IMODE(found.st_mode)==0o600
        and found.st_uid==found.st_gid==1000 and path.read_bytes()==b'M1FD0001', 'harness:fixture-restoration')


def _control_slot_restore(name, allowed):
    found=sys.modules.get(name)
    if found is None:
        return
    S.require(any(found is module for module in allowed),'harness:foreign-control-slot')
    del sys.modules[name]


def exercise_cleanup(subject, label, scratch, spec, state_sink, refs):
    S.actual_functions(subject,('finish_owned','remove_owned_module'))
    S.require(type(subject.FDToken.close_once) is types.FunctionType
        and subject.FDToken.close_once.__globals__ is vars(subject)
        and subject._REAL_CLOSE is os.close and subject._REAL_FSTAT is os.fstat,'harness:actual-helper-delegates')
    root=Path(scratch)/label
    root.mkdir(mode=0o700)
    prefix='m1_harness_owned_'+label.replace('-','_')
    names=(prefix+'_alpha',prefix+'_beta')
    S.require(all(n not in sys.modules for n in names),'harness:slot-collision')
    alpha,beta,foreign=(types.ModuleType(n) for n in (names[0],names[1],prefix+'_foreign'))
    bad=label not in ('H00-harmless-first','H01-baseline','H07-restored')
    tokens,paths,ledger=[],[],[]
    original=saved=cause=context=None
    pending=pending_tb=None
    caught=None
    sys.modules[names[0]]=foreign if bad else alpha
    sys.modules[names[1]]=beta
    state=dict(id=label,targetReturned=False,beforeControlCleanup=None,afterControlCleanup=None)
    state_sink.append(state)
    try:
        for filename in ('first.bin','second.bin'):
            token,path=_owned_file(root,filename,tokens)
            paths.append(path)
        first,second=tokens
        # Tokens use the canonical real primitive; helper variants change only selected finalizer fences.
        def close_first():
            first.close_once()
            ledger.append('first-real-close-returned')
            if bad:
                error=OSError('harness:supplied-close-after-return')
                first.wrapper_error=error
                raise error  # ORIGIN:deliberate-post-close
        def close_second():
            second.close_once()
            ledger.append('second-real-close-returned')
        if label in ('H02-primary-and-issues','H05-primary-replacement'):
            original,saved,cause,context=_primary_error()
        def remove_alpha():
            subject.remove_owned_module(names[0],alpha,AssertionError('reader:module-replaced-before-restoration'))  # FRAME:alpha-call
        def remove_beta():
            subject.remove_owned_module(names[1],beta,AssertionError('reader:module-replaced-before-restoration'))
        actions=[('registry.alpha',remove_alpha),
                 ('fd.first',close_first),('fd.second',close_second),
                 ('registry.beta',remove_beta),
                 ('final.check',lambda:ledger.append('final-check-attempted'))]
        try:
            subject.finish_owned(original,saved,actions)  # FRAME:target-finalization
            state['targetReturned']=True
        except BaseException as error:
            if label in ('H02-primary-and-issues','H05-primary-replacement'):
                if error is not original and not (label=='H05-primary-replacement'
                    and type(error) is subject.HarnessFinalizationError and str(error)=='harness:finalization-failed'):
                    raise
            elif type(error) is not subject.HarnessFinalizationError or str(error)!='harness:finalization-failed':
                raise
            caught=error
        state['beforeControlCleanup']=dict(states=[t.state for t in tokens],attempts=[t.close_attempts for t in tokens],
            ledger=list(ledger),foreignRetained=sys.modules.get(names[0]) is foreign,
            subjectError=None if caught is None else S.error_view(caught))
        aggregate=caught.__cause__ if caught is original and caught is not None else caught
        state['beforeControlCleanup']['issues']=copy.deepcopy(aggregate.issues) if type(aggregate) is subject.HarnessFinalizationError else None
        if label=='H06-foreign-deletion' and sys.modules.get(names[0]) is not foreign:
            raise AssertionError('harness:foreign-registry-object-removed')  # ORACLE:H06
        if label=='H05-primary-replacement' and caught is not original:
            raise AssertionError('harness:original-primary-replaced')  # ORACLE:H05
        if label=='H04-later-close-omission' and second.state!='CLOSED_RETURNED':
            raise AssertionError('harness:later-owned-close-not-attempted')  # ORACLE:H04
        S.require(first.state==second.state=='CLOSED_RETURNED'
            and [t.close_attempts for t in tokens]==[1,1],'harness:known-close-completion')
        S.require(ledger==['first-real-close-returned','second-real-close-returned','final-check-attempted'],
            'harness:independent-action-order')
        if not bad:
            S.require(caught is None and state['targetReturned'],'harness:baseline-failed')
            return dict(value='OWNED_ACTIONS_RETURNED',error=None)
        S.require(type(aggregate) is subject.HarnessFinalizationError,'harness:aggregate-type')
        S.require(S.typed_equal(aggregate.issues,spec['subjectIssues']),'harness:ordered-issue-details')
        S.require(first.close_error is None and first.wrapper_error is aggregate.raw_errors[1][1],
            'harness:exact-post-close-wrapper-error')
        if original is not None:
            S.require(caught is original and aggregate.original_primary_cause is cause
                and aggregate.original_primary_context is context
                and aggregate.original_primary_suppress_context is False,'harness:original-chain-preservation')
            cursor=caught.__traceback__
            while cursor is not None and cursor is not saved:
                cursor=cursor.tb_next
            S.require(cursor is saved,'harness:saved-primary-traceback')
        return dict(value=None,error=S.exact_error(caught,spec))
    except BaseException as error:
        pending,pending_tb=error,error.__traceback__
        raise
    finally:
        extra=[]
        for token in tokens:
            extra.append(('control.close:'+token.label,token.ensure_closed))
        for name,allowed in ((names[0],(alpha,foreign)),(names[1],(beta,))):
            extra.append(('control.slot:'+name,lambda n=name,a=allowed:_control_slot_restore(n,a)))
        for path in paths:
            extra.append(('control.fixture:'+path.name,lambda p=path:_fixture_check(p)))
        def final_state():
            state['afterControlCleanup']=dict(states=[t.state for t in tokens],attempts=[t.close_attempts for t in tokens],
                namesAbsent=all(n not in sys.modules for n in names))
            S.require(all(t.state=='CLOSED_RETURNED' and t.close_attempts==1 for t in tokens)
                and all(n not in sys.modules for n in names),'harness:control-restoration-incomplete')
        extra.append(('control.final-state',final_state))
        S.restore(pending,pending_tb,[],refs,extra)


def run_cleanup_controls(raw, scratch, specs, refs, announce):
    S.validate_refs(refs)
    S.bind_buffer(raw,'m1_harness_finalization.py',refs)
    rows,states,owned=[],[],[]
    primary=saved=None
    try:
        for label in ('H00-harmless-first','H01-baseline','H02-primary-and-issues','H03-cleanup-only',
                      'H04-later-close-omission','H05-primary-replacement','H06-foreign-deletion','H07-restored'):
            announce(dict(event='BEFORE_HARNESS_OBSERVATION',id=label,operatingAuthority=False))
            subject=F
            if label=='H00-harmless-first':
                subject=S.load(raw+b'\n# Harmless supplied annotation.\n','m1_harness_fin_H00',announce,owned)
            elif label=='H04-later-close-omission':
                variant=S.mutate(raw,LATER_CLOSE_ANCHOR,
                    b"    for operation, action in (item for item in actions if item[0] != 'fd.second'):\n")
                subject=S.load(variant,'m1_harness_fin_H04',announce,owned)
            elif label=='H05-primary-replacement':
                variant=S.mutate(raw,PRIMARY_ANCHOR,b'        raise secondary  # Omitted primary preservation only.\n')
                subject=S.load(variant,'m1_harness_fin_H05',announce,owned)
            elif label=='H06-foreign-deletion':
                variant=S.mutate(raw,FOREIGN_ANCHOR,b'    pass\n\n')
                subject=S.load(variant,'m1_harness_fin_H06',announce,owned)
            elif label=='H07-restored':
                subject=S.load(raw,'m1_harness_fin_H07',announce,owned)
            if label in ('H04-later-close-omission','H05-primary-replacement','H06-foreign-deletion'):
                message={'H04-later-close-omission':'harness:later-owned-close-not-attempted',
                    'H05-primary-replacement':'harness:original-primary-replaced',
                    'H06-foreign-deletion':'harness:foreign-registry-object-removed'}[label]
                error=S.kill(lambda:exercise_cleanup(subject,label,scratch,specs[label],states,refs),
                    message,specs[label])  # CALL:H-KILL
                rows.append(dict(id=label,status='KILLED',value=None,error=error))
            else:
                found=exercise_cleanup(subject,label,scratch,specs[label],states,refs)  # CALL:H-INTACT
                status={'H00-harmless-first':'SURVIVED','H01-baseline':'PASS','H07-restored':'RESTORED'}.get(label,'REFUSED')
                rows.append(dict(id=label,status=status,**found))
    except BaseException as error:
        primary,saved=error,error.__traceback__
        raise
    finally:
        S.restore(primary,saved,owned,refs)
    S.check_rows(rows,specs,('H00-harmless-first','H01-baseline','H02-primary-and-issues','H03-cleanup-only',
        'H04-later-close-omission','H05-primary-replacement','H06-foreign-deletion','H07-restored'))
    return dict(rows=rows,restoration=states)

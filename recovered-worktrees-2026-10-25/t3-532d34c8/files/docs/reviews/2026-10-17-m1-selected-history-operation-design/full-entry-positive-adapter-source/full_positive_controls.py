"""Five held observations only. No runner, request, fixture authority or native subject."""
import hashlib
import sys
import types

from m1_harness_finalization import finish_owned
import full_positive_adapter as A
import full_positive_reader as R

ARGV_ANCHOR = b"        require(type(argv) in (list,tuple) and tuple(argv)==ARGV,'full-positive:popen-argv')  # FENCE:literal-popen-argv\n"
PRIVATE_SOURCE = '/home/nathaniel/.local/state/openplan/m1-selected-history-operation-design-20261017/full-entry-positive-adapter-source/full_positive_adapter.py'
VIRTUAL_OMISSION = '/m1-full-positive-control/m1_full_protocol_omission.py'


def kwargs():
    return dict(stdin=-3,stdout=-1,stderr=-1,cwd=A.OUT,env=dict(A.ENV),start_new_session=True,close_fds=True)


def ownership(module):
    R.require(type(module.ProcessProtocol.popen) is types.FunctionType
        and module.ProcessProtocol.popen.__globals__ is vars(module)
        and module.Model.popen is module.ProcessProtocol.popen,'full-positive-control:actual-shared-protocol')


def protocol_unit(module, harmless=False, wrong=False):
    protocol=module.ProcessProtocol()
    primary=saved=None
    try:
        given=kwargs()
        if harmless:
            given['env']={k:given['env'][k] for k in reversed(tuple(given['env']))}
        argv=list(A.ARGV)
        if wrong:argv[-1]='/SUPPLIED_WRONG_LITERAL_ONLY'
        process=protocol.popen(argv,**given)  # FRAME:protocol-unit-call
        R.require(type(process) is module.SuppliedProcess and process.pid==4242 and process.returncode is None
            and len(protocol.processes)==1,'full-positive-control:supplied-process')
        return dict(suppliedProcess=True,realPopen=False,pipePairs=2,wholeEntry=False)
    except BaseException as error:
        primary,saved=error,error.__traceback__
        raise
    finally:
        protocol.finish_protocol(primary,saved)


def intact_refusal(spec):
    protocol=A.ProcessProtocol();primary=saved=None
    try:
        argv=list(A.ARGV);argv[-1]='/SUPPLIED_WRONG_LITERAL_ONLY'
        try:
            protocol.popen(argv,**kwargs())  # FRAME:intact-argv-call
        except A.FullPositiveRefusal as error:
            if type(error) is not A.FullPositiveRefusal or str(error)!='full-positive:popen-argv':raise
            R.require(not protocol.owners and not protocol.processes,'full-positive-control:refusal-before-allocation')
            return R.negative(error,spec)
        raise AssertionError('full-positive:intact-argv-refusal-missing')
    except BaseException as error:
        primary,saved=error,error.__traceback__
        raise
    finally:
        protocol.finish_protocol(primary,saved)


def missing_refusal(module):
    protocol_unit(module,wrong=True)
    raise AssertionError('full-positive:missing-literal-argv-refusal')  # ORIGIN:missing-literal-argv-refusal


def omission(raw, spec, announce):
    R.require(type(raw) is bytes and raw.count(ARGV_ANCHOR)==1,'full-positive-control:unique-argv-anchor')
    variant=raw.replace(ARGV_ANCHOR,b'        pass  # Omit only the literal argv fence.\n',1)
    R.require(variant.count(b'\n')==raw.count(b'\n'),'full-positive-control:line-preserving-omission')
    name='m1_full_protocol_omission'
    R.require(name not in sys.modules,'full-positive-control:module-collision')
    module=types.ModuleType(name);module.__file__=VIRTUAL_OMISSION
    primary=saved=None
    announce(dict(event='BEFORE_PROTOCOL_OMISSION_DEFINITION',sha256=hashlib.sha256(variant).hexdigest(),operatingAuthority=False))
    sys.modules[name]=module
    try:
        exec(compile(variant,VIRTUAL_OMISSION,'exec'),vars(module))
        ownership(module)
        try:
            missing_refusal(module)  # FRAME:omission-oracle-call
        except AssertionError as error:
            if type(error) is not AssertionError or str(error)!='full-positive:missing-literal-argv-refusal':raise
            return R.negative(error,spec)
        raise AssertionError('full-positive-control:omission-oracle-did-not-fail')
    except BaseException as error:
        primary,saved=error,error.__traceback__
        raise
    finally:
        def remove():
            R.require(sys.modules.get(name) is module,'full-positive-control:foreign-omission-module')
            del sys.modules[name]
        finish_owned(primary,saved,[('omission.registry',remove)])


def full_positive(source_buffers,candidate_raw,bindings,raw_routes,namespace_links,announce):
    """ROOT must enforce kernel process/exec denial before importing any subject."""
    model=None;primary=saved=None;summary=None
    try:
        model=A.Model(source_buffers,candidate_raw,bindings,raw_routes,namespace_links,announce)
        entry=model.construct()
        result=entry.run_operation(entry.ExternalBindings(*bindings))  # FRAME:published-original-entry
        summary=R.positive(model,result)
        return summary
    except BaseException as error:
        primary,saved=error,error.__traceback__
        raise
    finally:
        if model is not None:model.finish(primary,saved)


def run_five(source_buffers,candidate_raw,bindings,raw_routes,namespace_links,adapter_raw,specs,announce):
    """Held call contract, not an admission. Future ROOT supplies separately pinned TEST inputs."""
    ownership(A)
    R.require(type(adapter_raw) is bytes and hashlib.sha256(adapter_raw).hexdigest()==specs['adapterSHA256'],
              'full-positive-control:adapter-source-binding')
    rows=[]
    for label in ('FP00-harmless-first','FP01-full-positive','FP02-wrong-literal-argv','FP03-protocol-omission','FP04-restored'):
        announce(dict(event='BEFORE_FULL_POSITIVE_OBSERVATION',id=label,tier=A.TIER,operatingAuthority=False))
        if label=='FP00-harmless-first':
            value=protocol_unit(A,harmless=True);status='SURVIVED';error=None
        elif label=='FP01-full-positive':
            value=full_positive(source_buffers,candidate_raw,bindings,raw_routes,namespace_links,announce);status='PASS';error=None
        elif label=='FP02-wrong-literal-argv':
            value=None;status='REFUSED';error=intact_refusal(specs['FP02-wrong-literal-argv'])
        elif label=='FP03-protocol-omission':
            value=None;status='KILLED';error=omission(adapter_raw,specs['FP03-protocol-omission'],announce)
        else:
            value=protocol_unit(A);status='RESTORED';error=None
        rows.append(dict(id=label,status=status,value=value,error=error))
    R.require([r['id'] for r in rows]==list(specs['ids']),'full-positive-control:population')
    R.require(hashlib.sha256(adapter_raw).hexdigest()==specs['adapterSHA256'],'full-positive-control:source-restoration')
    report=dict(tier=A.TIER,rows=rows,observations=5,completeEntryConstructions=1,originalModuleDefinitions=5,
        sourceOmissionDefinitions=1,oldCohortsReplayed=False,accepted=False,history='UNASSESSED',productionOracleApproval=None,
        nativeToolCalls=0,firstR3Report='ABSENT_NOT_CONSTRUCTED',parentAggregateAudit='ROOT_REQUIRED_SEPARATELY')
    return R.check_report(report,specs)

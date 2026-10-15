"""Isolated new app-tree guard control. Other boundaries are explicit stand-ins."""
import json
import os
from pathlib import Path
import types
import uuid

from verify_preparation import disable_reason

HERE=Path(__file__).resolve().parent
PRIVATE=Path('/home/nathaniel/.local/state/openplan/pr330-memory-preview-20261015')
TEXT=(HERE/'templates/app_binding_v1.py').read_bytes()


def exercise(source, wrong=False):
    m=types.ModuleType('identity_specimen');m.__file__=str(HERE/'templates/app_binding_v1.py')
    exec(compile(source,m.__file__,'exec'),m.__dict__)
    root=PRIVATE/'fixtures'/('identity-'+uuid.uuid4().hex);root.mkdir(mode=0o700)
    app=root/'candidate/openplan';app.mkdir(parents=True,mode=0o700)
    (root/'app-v1.env').write_bytes(b'STAND_IN=true\n');(app/'.env.local').write_bytes(b'STAND_IN=true\n')
    (app/'node_modules').symlink_to(m.DEPS)
    m.ROOT=root;m.CANDIDATE=app.parent;m.APP=app
    m.app_values=lambda r:{};m.dependencies=lambda:'stand-in';m.migrations=lambda:'stand-in'
    def command(argv,**kwargs):
        if argv[-1]=='HEAD':
            return m.APP_HEAD.encode()
        if argv[-1]=='HEAD:openplan':
            return ('0'*40 if wrong else 'c89e9ec4eeddfc973641e8683df7bc9d38113838').encode()
        if 'status' in argv:
            return b''
        raise AssertionError('unexpected identity seam')
    m.command=command
    return m.app_check(None)


def main():
    os.umask(0o077)
    exercise(TEXT)
    exercise(TEXT+b'\n# harmless identity control\n')
    try:
        exercise(TEXT,wrong=True)
    except ValueError as e:
        assert str(e)=='app-tree'
    else:
        raise AssertionError('wrong tree accepted')
    # Removing the real guard accepts the wrong-tree observation. The selected
    # assertion would fail. This proves only this guard, not the stubbed seams.
    exercise(disable_reason(TEXT,'app-tree'),wrong=True)
    assert (HERE/'templates/app_binding_v1.py').read_bytes()==TEXT
    result={'preparedOnly':True,'harmless':'survived','wrongTree':'app-tree refusal',
        'removedGuard':'wrong tree accepted; refusal assertion detects missing guard',
        'templateUnchanged':True,'blindCategories':['Git result, dependencies, migration and app values are stand-ins',
            'not a real candidate checkout or application acceptance']}
    (PRIVATE/'records/identity.json').write_text(json.dumps(result,indent=2)+'\n')
    (HERE/'identity.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({'identityControl':'pass','templateUnchanged':True}))


if __name__=='__main__':
    main()

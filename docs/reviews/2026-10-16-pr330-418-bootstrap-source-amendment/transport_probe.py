"""Actual manager child namespace probe. No socket, native client or donor import."""
import json
from pathlib import Path
import sys
import os
from r2_prepare import derived_inputs
import r2_core
import r2_controller
profile,files = derived_inputs()
print(json.dumps({'name':'bootstrap418_r2_transport','cwd':str(Path.cwd()),
                  'script':str(Path(__file__).resolve()),'cgroup':Path('/proc/self/cgroup').read_text().strip(),
                  'loadedCommon':'common' in sys.modules,'core':r2_core.__file__,
                  'controller':r2_controller.__file__,'sourceInputs':len(files),
                  'kernelRootRO':bool(os.statvfs('/').f_flag & os.ST_RDONLY),
                  'kernelPacketRO':bool(os.statvfs(Path(__file__).resolve().parent).f_flag & os.ST_RDONLY),
                  'auth':len(profile['auth']['migrations']),'storage':len(profile['storage']),
                  'runtimeExecuted':False}))

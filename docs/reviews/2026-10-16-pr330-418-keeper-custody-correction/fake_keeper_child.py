"""Pure stdin/stdout instrument. Never imports a database or evaluates SQL."""
import json
from pathlib import Path
import re
import sys
for line in sys.stdin:
    match = re.fullmatch(r"\\i '([^']+)'\n",line)
    if not match: raise SystemExit(9)
    raw = Path(match.group(1)).read_text()
    if '-- FAKE_LOST_ACK' in raw:
        print('synthetic terminal diagnostic',file=sys.stderr,flush=True)
        raise SystemExit(7)
    reply = next(line.removeprefix('-- FAKE_REPLY ') for line in raw.splitlines() if line.startswith('-- FAKE_REPLY '))
    print(json.dumps(json.loads(reply)),flush=True)
    marker = re.search(r'\\echo (R2_ACK_[0-9a-f]+)',raw)
    print(marker.group(1),flush=True)
print('synthetic EOF diagnostic',file=sys.stderr,flush=True)

# Parent owns one capture grant and any later OBSERVE admission

This recipe proposes actions. It grants none. The prepared private root is
`/home/nathaniel/.local/state/openplan/budget-native-observe-preparation-20261016`.
All names below are relative to that root unless stated otherwise.

## Inspect source before deciding on a capture grant

Read the runner, fixed query, request and source manifest directly. The request
pins all six executable/input preparation files. No subject import or parser
runs in preparation. Reusing the original four runtime files leaves the
reviewed 422 bindings unchanged. Candidate SQL20 belongs to separate M11
source423 and is not included.

The capture dispatch is exactly `/bin/bash NEWROOT/run-capture-window.sh`.
The wrapper makes one nonblocking exclusive acquisition of the existing
`/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock`.
It does not create a replacement lock, wait for availability or retry. The
parent must also own the cross-lane native/catalog/role/settings exclusion.
A free lock supplies no authority.

The single proposed user unit is `openplan-budget-catalog-capture-20261016`.
Its argv sets RuntimeMaxSec=90, MemoryMax=512M, MemorySwapMax=0, CPUQuota=50%,
TasksMax=64 and UMask=0077. The runner verifies actual memory/swap/CPU/tasks
cgroup values and actual INVOCATION_ID before native dispatch. The pre-existing
PostgreSQL container is outside those limits. Parent capacity accounting must
include it separately. No capacity check or runtime preflight occurs here.

## Retain intent before the one fixed dispatch

If the parent grants capture, it writes NEW 0600 `capture-review.md`,
`capture-window.json` and `capture-grant.json`. The grant has these fields:

- `stage`: `catalog-capture`; `unitName`: the exact unit above; `uid`: actual
  parent user UID, not operating-system root and not a guessed UID.
- `requestSHA256`: exact `catalog-capture-request.json` bytes.
- `reviewSHA256` and `windowSHA256`: exact nonempty parent record bytes.
- `exclusive` and `nativeOperationGranted`: true only after parent grants them.
- `notBefore` and `notAfter`: actual integer epoch seconds, currently valid,
  with a positive window of at most 600 seconds.

The window repeats stage, exclusivity, native grant, times and request hash.
Root is the responsible parent, not a claim of hostile same-user protection.
Parent retains grant/review provenance through its existing outer journal.

Before launching the wrapper, use that existing outer journal to reserve an
immutable operation intent with request/grant hashes, exact argv, input files,
fixed transport environment, UID, outer PID and explicit resource limits.
Use a 115-second outer deadline, stdout at most 1 MiB and stderr at most 64 KiB.
Retain returned tool/session/process IDs immediately and follow the returned
session to terminal. A tool yield is not completion. Do not use unbounded shell
capture, expose environment values or infer a grant from these instructions.

The child permanently reserves `capture-attempt/` before Docker/native dispatch.
Existing or partial reservation refuses replay. Existing journal.Transport
retains each request intent, input bytes/hash, fixed argv/environment, returned
local process PID, bounded separate streams and terminal/error classification.
No host or container credential environment is output. Container execution
uses env-i, an internal socket, fixed supabase_admin, no password prompt, no
psqlrc, and /dev/null for password/service files. There is no TCP fallback.

The three fixed native requests are container inspect, the READ ONLY query,
then container inspect. The exact ID/image/name/project/network/state must match
the reviewed policy before and after. Inspect uses only selected fields, never
Config.Env. Each inspect has a 10-second deadline and 64 KiB per stream. The
query has a 30-second transport deadline and 1 MiB per stream. SQL statement,
lock and idle-transaction limits are 15, 3 and 10 seconds. Unexpected stderr,
extra output, wrong identities, non-read-only state or missing scope refuses.

SCOPE matches the reviewed controller expression. Its pg_authid and global
settings leave only digests. Per-database settings can contain secrets, so the
query returns only a constant refusal if any such row exists. It does not
return that scope or attempt redaction, altered digests or repair. This narrow
restriction may refuse a harmless installation. A refusal needs a separate
parent source decision; it does not authorize another capture.

## Preserve manager and outer terminal independently

After systemd-run returns, the wrapper reads only the listed manager properties
with one fixed systemctl show while still holding the same exclusion. Parent
retains the raw output. If the transient unit is unavailable or any identity,
result, stream or terminal is uncertain, preserve that outcome and stop.
Do not query repeatedly, retry the wrapper, remove the unit or kill a backend.

After actual manager and wrapper terminal success, parent creates separate
`capture-manager-terminal.json` and `capture-outer-terminal.json`. Each includes
`status: terminal-success`, the exact actual invocation, unitName, requestSHA256
and integer returncode 0. The manager record derives invocation and successful
ExecMainCode/ExecMainStatus/Result from actual retained manager output. The outer
record also retains actual tool/session/PID identifiers, stream hashes/lengths
and the terminal tool receipt. Do not create success records from child complete
alone. Never place an unknown exit in a success envelope. Resource readbacks,
manager terminal and outer terminal are distinct evidence.

## Assemble an OBSERVE proposal only after capture custody

`capture-attempt/catalog.json` supplies actual catalog/role OIDs.
`capture-attempt/original-scope.json` supplies fresh originalScope.
`capture-attempt/complete.json` binds their exact hashes, query, request, grant
and actual manager invocation. No target absence is claimed by this capture.

The parent prepares NEW `observe-review.md`, `observe-window.json` and
`observe-publication.json` here, then fills `observe-bindings.actual.json`
using the field list in `observe-bindings.required.json`. Every SHA names an
actual nonempty file, not a null or hash-shaped approval. Both JSON records
repeat stage=observe, source=3f3639f54243f40dfe7ff093dbb7f4e982a18cbc,
app=44e638d6d79378042343bf5b18408f09ee991d57, exact target and input hash,
concrete integer notBefore/notAfter with duration at most 600 seconds, and
exclusive=false/nativeOperationGranted=false. The review addresses the actual
capture and proposed stage. The fixed independent review commit is
7d9875a25ea513fadc231fd402bb82caaf0d87da; metadata response is
91fbccd5e52abad57713843d7477c8e4772bd749. Neither supplies native approval.

The exact preparation-only builder argv is `/usr/bin/python3 -B
NEWROOT/build_observe_proposal.py --prepare-only`. This child does not execute
it. It hashes all concrete capture/terminal/review/window/publication/input/
package/plan files and validates the actual identity. Its exclusive output is
NEW `observe-proposal.json`. It writes no file under the old controller root.

The proposal includes concrete catalogIdentity, originalScope, UID, review,
window, publication, package, plan and payload hashes. OBSERVE has no native
predecessor, so predecessorSHA256 is legitimately null. That null is not a
review approval. Other required actual fields cannot be null placeholders.
Admission flags remain false. The independent review and metadata response
pins remain attached as provenance, not translated into operating authority.

For a later separately approved OBSERVE, root alone publishes fresh final
records in the existing controller layout, recalculates changed window and
publication hashes, constructs its final admission and owns a new exclusive
operation window. The original reviewed observe profile is 300 seconds, not
this capture's 90-second profile. Neither is executed here. No allocation,
render, restore, migration, ordinary caller or write stage follows automatically.

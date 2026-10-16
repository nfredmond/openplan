# One conditional R5 allocation proposal has bounded source support

October 16, 2026. Independent source/metadata review of the exact unpublished
`allocate-proposal.json`, SHA-256
`a11610478409b5905342fcb973eb79aa62d27f02d8008804da787322e99c52ab`.

**Disposition: scoped no finding, conditional approval for root's consideration.
No P1 or P2 defect is established in this proposal's bindings or allocation
source footprint.** This review publishes no admission, executes no allocation
and does not establish current target availability. Root must consume this report,
recheck the conditions below and decide separately whether to publish these exact
bytes and invoke one allocation stage. No successor authority follows.

## The predecessor is an actual completed observation

The retained R5 `stages/observe` now contains an actual `observed.json`, child
`complete.json` and parent `manager-terminal.json`. Their SHA-256 values are:

- Observation: `411dec3ec7121c759aece1dbc5fbc72d39e453a1ebd099d263d7f286a910128d`.
- Completion: `716ffd49c825e30154781fd8dc9692a804482b5f18f3fc600259d4ab7334698f`.
- Manager terminal: `5b31fdfea607e975715b1cf63969ead77cb8fa0baff53b4ae9672d63492cf7a5`.

Direct readback finds 12 child requests: five Git, four container inspections
and three fixed catalog SQL requests. Each retains input and output hashes,
positive returned process ID and exit zero. A separate `manager/request-001`
retains exit zero, the fixed manager command and sanitized environment.
Its retained stream reports success, 808 ms, 30.2M peak and zero swap. Child
completion alone is not the evidence used here; manager acknowledgement exists.

The separate outer observation journal records exit zero in 1.021861 seconds.
Its active-unit receipt records invocation
`22ab6f83ab1d4c23971d22bd17d9ae78`, memory1073741824, swap0 and CPU500ms per
second. Its final receipt records inactive/dead, successful exit and no successor.
Final collected-unit properties revert to unspecified/infinity; the active
receipt, rather than those later properties, establishes the retained outer
resource observation. No new manager query occurs. The inner controller checks
its actual cgroup before the first child request. It does not retain a raw inner
cgroup census or invocation ID, and this review invents neither.

The two recorded native identity reads agree on database `postgres`, numeric
OID5, system identifier `7683856985084612646`, session/current role
`supabase_admin`, admin superuser true, postgres superuser false and service-role
bypass RLS true. Their different positive backend PIDs are consistent with two
connections. All four retained container projections agree with the observation
and fixed container/image/network policy. Original scope contains 614 database
catalog identities and global role, membership and configuration digests.
Those private catalog records do not prove protected database content preservation.
No catalog names or raw census are reproduced in this report.

Root's 95-file actual-proof manifest matches current retained bytes, lengths and
modes. Its SHA-256 is
`ddbe84e537078042ee9fb2451baf9c8bd314d18983ea1d335b518fd71f35131c`.
The actual observe admission matches its reviewed proposal hash
`9d0d1b6d582df52646645df80c4d8595ba4b2e850cd472449510271732dfdf07`.
The full observe-admission report at exact
`ebfcb6ca413d85fb8bd43df449f9b0f8ec325518` matches SHA-256
`d47ba1272938c29d0d2226d83b6bb38459b2023ba7d336ea8ce5758c34e23012`.
Its source-only approval did not itself authorize allocation.

The root prepublication reader's earlier mode error remains recorded. It
incorrectly required0600 for the sealed0700 launcher and stopped before manager,
admission or stage creation. The corrected reader did not chmod that launcher.
The retained publication and operation records show one observe invocation.
This metadata-reader correction is not a native retry.

## Every proposal binding matches the reviewed chain

The proposal selects `allocate`, binds the actual observe completion and
observation above, and supplies the recorded system identifier. Package SHA-256
is `d60ec17464613f7dcc36532480cf7524ab7d34dc072b236c8913a583279aafc2`;
plan SHA-256 is
`2a2b4ede1913f2f8fa6a5dde9afe97af926651653fb68704b158ba611ffec19a`.
Resource fields are integer1073741824 memory bytes, integer0 swap and integer50
CPU percent. Direct metadata inspection checks type as well as value.

Runtime/preparation candidate remains exact
`1b21ef6dbc3c9a75872ad6d36e6b7d369c6fda9a` in
`/home/nathaniel/.t3/worktrees/openplan/t3-ac91cc52`. Application source remains
`f8a571bb0a18b8b6501870acb5ef1e760d487e1c`; application tree is
`d577a9cd955018b3253f42b3d9af2a96a9a10b53`; connector tree is
`228ce912b1cf63dba408445422dc6e2b690d91f4`. These identify different layers.
Git ancestry, exact HEAD trees, clean author status and unchanged tracked
application/connector bytes match. All 34 candidate-directory Git files match
the working files; all nine private runtime copies match their package hashes.

The proposal binds the actual independent source report at
`133e1957e188382fbf57df10ca6590e2d41aa52c`, SHA-256
`3b4bc006137f360fb6065306eddeca7d5135d891e2bcd72b5d8c621f1de99287`.
That full report source-approves the R5 case OID correction, with no native
admission or operating acceptance. Its four Git files and the observe review's
four Git files match. Selected private evidence and seals match as described below.

`ready()` and `policy.admission()` require exact stage, package, plan,
predecessor, application identities and resources. `ready()` also requires the
observe completion and a private terminal manager receipt. Allocation separately
compares actual observation hash and admitted system identifier before creation.
The review-hash field is syntactically checked, not authenticated by policy.
Root must actually consume this review and bind its publication decision to
these exact proposal bytes. Prose in `rootDecision` is not an executable guard.

`functionPins` and `priorFunctionPins` are null appropriately for allocation.
This stage invokes neither function inspection nor migrations. Separate later
admissions, preceding completions and the later explicit non-null function-pin
checks remain required. Null values grant no authority for restore, SQL17,
SQL18, fixtures, cases, provider work or any other stage.

## Allocation checks fresh absence before one fixed creation command

Source references here identify the sealed private
`a0-usage-limit-native-wrapper-20261016-r5/templates/controller.py`, not a
controller in this review checkout. The matching authored file is
`docs/reviews/2026-10-16-a0-case-temp-oid-correction/runtime/controller.py`
in the exact candidate checkout.

`Controller.run()` lines412–443 first performs the five journaled Git checks
and a fresh catalog identity. `allocate()` lines221–232 then performs another
fresh catalog identity and original-scope equality comparison. Each SQL request
first checks the fixed container projection and prepends same-backend database,
session/current role and observed system-identifier guards. Native JSON projects
OID through `::pg_catalog.int8`; policy requires a positive nonboolean integer.

Next, the actual catalog query reads all database names. The source requires the
plan-pinned target to be absent before it dispatches creation. It then checks
the admitted system and actual observation hash, validates the exact command
allowlist, inspects the container again, and issues one fixed request:

`createdb -h /var/run/postgresql -p 5432 -w -U supabase_admin -T template0 --owner postgres --encoding UTF8 --lc-collate en_US.UTF-8 --lc-ctype en_US.UTF-8 --locale-provider icu --icu-locale en-US openplan_a0_limit_c2e1f4598374c1bf439baa3b`

The transport prefixes that command with `/usr/bin/docker exec -i` and the
exact pinned container ID. No shell interpolates the database name. Plan and
policy restrict it to the new target and exclude protected names. The command
selects the empty template0 base, not an existing application database or the
retained419 archive. It fixes owner and locale choices. A locale, privilege,
socket or creation failure refuses; no fallback changes those arguments.
The admin transport may create a database owned by nonsuperuser `postgres`.
Later migrations separately set and check nonsuperuser `postgres`; allocation
with `supabase_admin` does not approve superuser migration execution.

Creation is a separate `createdb` request outside the earlier SQL transaction
contexts. There is no enclosing rollback that could undo a successful creation.
The absence read is also not a lock on the future name. PostgreSQL's exclusive
creation of a named database supplies the collision boundary: an intervening
existing name makes creation fail rather than select, overwrite or drop it.
The source contains no replace, deletion, cleanup or existing-target reuse path.
This static review does not execute PostgreSQL to prove its collision behavior.

After a zero creation exit, a new target connection validates its database,
cluster, roles, positive numeric OID, PID and application name. It writes
`target.json`, then requires original-scope equality again before writing stage
completion. The first target identity establishes the OID; it is not compared
to a preinvented OID. Later stages use that actual OID pin. Native identity does
not read back database owner or locale, so this review supports the fixed
creation arguments, not an independently observed owner/locale result.

The source-derived successful allocation path has 19 child requests: five Git,
seven inspections, six SQL and one creation request. A separate manager request
and root outer journal are additional. This count is static, not an actual
allocation trace. Original scope excludes the new target but compares every
retained original database identity and global digests. An unrelated concurrent
catalog change can therefore refuse completion even after creation succeeds.

## The recipe's availability requirement remains a runtime condition

The full parent recipe requires current target availability before allocation.
Observe does not establish it: original scope deliberately excludes the proposed
target, and observation has no independent name-absence receipt. This report
makes no current catalog availability claim.

For this conditional proposal, the actual in-stage absence query satisfies that
ordering before creation. Publication would authorize checking the condition
and creating only if it passes. An unconditional present-availability claim
would be unsupported. No extra standalone catalog operation, broad installation
recovery campaign or precreated fixture is needed to replace the existing
source guard. Root still must accept this conditional meaning explicitly,
provide a fresh exclusive window and preserve every refusal without replay.

## Durable custody fences failures and unknown acknowledgements

`launch()` reserves the stage exclusively before its manager request. Manager
and child requests use separate directories. Each request reserves/fsyncs intent,
environment, input and returned PID, then fsyncs streams and records exit/hashes
before a dependent request. Ordinary commands receive fixed PATH, HOME and LANG;
only the manager adds the real-UID runtime directory. No inherited host provider,
Docker-host or PostgreSQL credential environment supplies authority.

A creation error, lost acknowledgement, timeout, invalid OID, changed scope or
missing manager terminal receipt leaves the stage reserved. If creation succeeds
but a subsequent read fails, the database can remain. The wrapper has no rollback
or deletion remedy for that outcome. Reinvocation cannot acquire the same stage;
root must preserve partial receipts and the unresolved database state. It must
not repair journals, reuse the name or automatically start a successor.

The parent recipe requests outer memory1GiB, swap0, CPU50, RuntimeMaxSec540 and
UMask0077. Inner manager transport waits480 seconds; ordinary requests wait90.
The inner command has no separate RuntimeMaxSec and its compiler flock blocks.
These limits do not prove outer termination cancels the inner unit or
Docker-owned database work. The database container is outside the wrapper's
resource cgroup. Root must establish exclusion before dispatch, retain exact
outer intent/returned identity/streams/terminal custody and treat ambiguous
outcomes as fenced. This review requests no compiler or manager window.

Root must recheck exact proposal/report/candidate/runtime/binding/source bytes
and private ownership/modes before publication. It must confirm absence of
`admissions/allocate.json`, `stages/allocate`, partial reservations and dangling
links, plus actual unit and operating-window availability through its authorized
operating process. If root proceeds, only the exact reviewed proposal may be
published with exclusive creation and durable custody, file0600/directory0700.
Invoke only allocate once. No restore or automatic next stage follows.

## Metadata coverage is selected and operating acceptance stays open

This assigned checkout starts clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f`, branch
`t3/a0-r5-allocate-admission-review`, in
`/home/nathaniel/.t3/worktrees/openplan/t3-dff93f3e`. Ownership covers only this
new docs directory and private
`/home/nathaniel/.local/state/openplan/a0-r5-allocate-admission-independent-20261016`.
No nested agent is used. Root reports other serial TEST work and source-only
lanes; this review neither queries their manager state nor takes their window.

Independent comparisons match nine runtime files, five package-bound bindings,
652 source pins, seven preceding helpers and all95 actual-observe pins. Both
prior review public seals match three public files each. The source review's
16 selected private pins match, with its private manifest hash checked but its
1,232-file campaign not repeated. All seven observe-review private manifest
entries and its seven selected pins match. Counts overlap. This review does
not repeat the author's17,376-file campaign, regenerate56 SQL bodies, execute
controls, import a subject module or change any test or guard.

The full original STATUS and indexed independent reports332925/857453/7468c58/
6c12e7e/133e195, R5 STATUS/HANDOFF/PARENT_RECIPE and actual runtime receive
read-only inspection. Earlier namespace, provider-tuple/caller-type,
manager-location and OID findings retain their historical dispositions.
The original R3 failed observe's62-entry inventory matches retained before and
after records. Its seven child requests and request007's289 bytes at hash
`98037722bca388ec99cc548a35841057e5db13629b0126120a398d936121b908`
remain; observed, completion and manager-terminal files remain absent. No retry
or retrospective native success is inferred. Its entire wider historical
campaign and parent failure root are not rehashed here.

AGENTS, planner-writing, prove-it and Supabase source-review guidance apply.
Explicit offline restrictions exclude operational skill steps. The actual
candidate contract, roadmap early A0/T1/T15 direction, capability, architecture
and known limitations preserve the full v1 destination. Retained same-app
independent direction evidence records exit0 against the author nested app;
it is read rather than rerun. It is neither a fresh direction execution nor
release acceptance. Read-path mistakes involving nonexistent documentation or
log suffixes are retrieval errors, not candidate findings or test failures.

Root discloses one intentional addition during review:
`parent-runner-preparation.json` in its proposal directory. Final preservation
accounts for that addition while requiring the proposal bytes unchanged.
Root also discloses an unexecuted outer-runner namespace correction in its
separate correction record. The preparation note names the earlier runner hash;
the correction record names a later hash. This review reads those metadata
records but does not review, import, run or approve the new outer-runner code.
That disclosure changes neither the proposal nor the sealed allocation runtime.

Final before/after comparisons preserve selected source files, runtime,
bindings, observation/admission/stage evidence and prior report metadata. The
single disclosed proposal-directory addition is recorded, not hidden as a
perfect inventory match. Real admissions contain only `observe.json`; real
stages contain only `observe`. Exact allocation admission and stage paths remain
absent through lstat checks, including dangling-link detection. New private
review files use0600 and directories0700. Existing proof modes receive no chmod.

The first review seal refuses four newly owned files at mode0664. Their prior
bytes, modes and failed report/check outputs remain private. Only those four
review files change to0600, with identical hashes. The initial reader and failed
seal remain intact; metadata sealing resumes without tests or operations.

Hashes detect retained changes, not every transient effect, hostile same-user
mutation or physical power-loss durability. Static source review and historical
observe receipts cannot establish future SQL parsing, locale support, target
availability, creation, actual OID/owner/locale, cancellation or restoration.
No source fix, test/flock, dependency, manager, Docker, SQL/catalog/socket, HTTP,
provider/account, browser, build/service, allocation, admission publication,
push/PR/main or release operation occurs in this review.

Native route retention/readback, reader UI, desktop390px artifacts, installed
client compatibility, consented provider recordings, independent installation
and recovery, human/scientific evidence, T1, T15 and full v1 remain open.
Generic Codex reset timing remains unknown. Null function pins supply no later
stage approval. Root alone owns any publication and single-stage operation.

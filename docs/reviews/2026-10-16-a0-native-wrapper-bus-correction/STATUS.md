# Manager bus-location correction remains preparation only

October 16, 2026. This candidate addresses P2-R2-1 in independent review
`857453290c6c490beede5f328079243e0fb091fd`. It starts from clean local commit
`3c79ca18f344adcceaaca61c20ec367feb94b513`. **A fresh independent review is
required before root admits any native stage.** Root alone later admits,
allocates and executes. No wrapper stage or database is admitted or allocated.

I agree with the finding. The previous inert subprocess replacement ignored
the environment passed by the real transport. Its passing composition therefore
missed the launch prerequisite. The full review, environment differential,
installed systemd/libsystemd evidence and retained failures receive review and
byte/mode verification. The original `d20e587` wrapper, first review, r2 response,
new review and donor-cache incident remain unchanged. No earlier test or result
is regraded.

## The manager request derives one local location

`journal.Transport.start()` builds the same fixed PATH, HOME and LANG environment
for ordinary requests. A keyword-only `manager` selector adds only
`XDG_RUNTIME_DIR=/run/user/<os.getuid()>`. The one real `launch()` manager request
selects it. The address comes from the current numeric user ID, with no inherited
DBUS address, runtime directory, user configuration, authentication or provider
environment. Installed offline evidence supports this local user-manager lookup.
This correction does not try to connect to the subject bus or authenticate it.

The exclusive request intent records the exact selected environment before
`Popen`. It still precedes returned identity, streams and terminal receipt. The
separate manager/controller namespaces, child completion, manager acknowledgement,
failure/lost-ack fences and one-stage-per-call behavior remain. There is no
automatic retry. Only `controller.py` and `journal.py` change in the existing
wrapper source directory. The new r3 root and unit prefix avoid reuse of r2.

The provider fixture builders, caller type qualification, SQL shadows, production
function checks, installed proconfig, service-only grants, native identity guards,
source exclusions, bounded SQL and separate-session race protocol are unchanged.
No application, connector or SQL18 bytes change.

## Environment-sensitive controls compose the actual code

The new campaign runs the real `launch()`, child `main()`, `Controller.run()` and
both real `Transport` objects. Only subprocess execution and native observation
are replaced. At the inert `Popen` boundary it inspects the actual environment,
requires the exact derived manager location, excludes every extra manager key,
requires the three-key ordinary environment and compares it with the already
written exclusive intent. It retains captured environments privately.

The test process supplies deliberately false runtime/bus/config/auth canaries.
None may enter the manager or ordinary request environment. The campaign tests
success, lost manager acknowledgement and child failure, retaining all request
identities, streams and terminal/failure fences. Subject manager commands are
always intercepted; constructing their argv is not manager execution.

All 24 trials meet their expected result: baseline and restored baseline pass,
four harmless source comments survive, and 18 targeted faults fail their exact
named assertions. Seven new faults remove the location, omit the launch selector,
select another UID, add an authentication canary, leak location to ordinary
requests, inherit the test environment, or omit the environment intent. The
11 preceding binding/composition/provider/type faults reproduce as well. An
arbitrary setup exception cannot count as a named kill. Every copied subject
restores its exact source hashes and modes. Final campaign `controls-trial-02`
also retains the exact mutated source input and executed subject hashes/modes
before dispatch. Its preceding 24-trial campaign stays intact. The final runner
controls likewise retain baseline, harmless and broken source inputs.

The bounded-parent refusal also has baseline, harmless-comment, targeted guard
omission and restored controls. Missing memory, swap and CPU settings each refuse
with `MISSING_BOUNDED_PARENT`. This tests the pure value guard. Actual cgroup
values are independently read inside each test unit.

These controls establish source and inert behavior. They do not establish an
available/authenticated bus, real systemd stage launch, PostgreSQL compilation,
complete fixture compatibility, actual provider refusals or production function
entry. The finite provider tuple/model/mode audit and catalog-type source audit
retain their prior native blind categories.

## New r3 packet and unchanged custody

All new private work is under
`/home/nathaniel/.local/state/openplan/a0-usage-limit-native-wrapper-20261016-r3`.
The new target proposal is `openplan_a0_limit_23a0fea0c300fe8f2044eceb`. It has
not been allocated. New synthetic fixture UUIDs and token digest avoid reuse of
the original/r2 target identities. The draft notice remains retained privately.
Files use 0600 and directories 0700; the staged launcher uses 0700.

New bindings pin the source, both reviews, preceding helpers, nine runtime files,
five binding files, plan and 56 emitted SQL artifacts. All 56 strings rebuild
exactly from the corrected builders and r3 plan. Inventory remains 70 stages,
50 ordinary cases, five native mutation controls and eight concurrency cases.
The retained419 fixture, reviewed17 then candidate18 order and excluded original
databases remain unchanged. No419 downgrade or invented platform function is
introduced. This prepares representative fixture proof, not install or recovery.

Complete before/after inventories match the original private root's 1,393 entries,
r2's 4,386 entries and the latest review private root's 2,831 entries. Equality
covers every entry, kind, byte count, hash and mode. This includes original seals,
all 1,052 original evidence files, 56 original SQL files and prior failed trials.
All 3,416 r2 private pins and 2,253 new-review private pins match, as do 13 r2
public pins, two new-review public pins and their selected private evidence.
No protected private packet is written.

The actual corrected launch refuses `MISSING_ROOT_ADMISSION:observe` before any
subprocess boundary. The new root contains no real admissions or stage directory.
An admission example is an unusable placeholder with null review, observation,
system identifier and installed-definition inputs. Actual container-local socket
and `supabase_admin` identity, container/image/system ID/OID/session role, original
scope, bootstrap history, preceding finish pins and installed definition/config/
ACL evidence still require independent admission and later observation. No file
or credential stands in for those missing inputs.

## Bounded private tests are separate harness infrastructure

The initial brief both required bounded tests and prohibited manager contact.
The agent cgroup had unlimited memory/swap and no CPU controller. Preparation
requested a bounded parent and held the campaign. Root then explicitly authorized
the user manager solely to create new private Python TEST units. This is no
admission of the wrapper's subject manager or native stages.

Five new harness units run preparation, two control campaigns and two final
checks. Each requests
1 GiB memory, zero swap, CPU50, RuntimeMaxSec=300 and UMask=0077, then verifies
actual cgroup values and acquires the shared compiler flock before Python work.
They terminate successfully. Preparation peaks at 28.7M; control campaigns peak
at 57.4M and 56.4M; final checks peak at 39M and 34.1M. All report zero swap.
Exclusive harness intents, exact argv/environment,
returned manager CLI PIDs, terminal streams and stream hashes remain private.
The prepare CLI prints its invocation ID. The first controls CLI does not, so its
retained identity is unit name/PID; no invocation ID is invented. Final checks
and the second control campaign capture the actual in-unit INVOCATION_ID and
cgroup path. Python subprocess
environments remain fixed. No tests execute in the unbounded agent cgroup.

The private runner gains a factored pure limit guard between prepare and controls,
then an in-unit invocation/cgroup receipt before final checks. Terminal receipts
retain the actual earlier limit evidence. Final source is pinned; these helper
receipt improvements do not change the runtime package or campaign subjects.
The second bounded campaign adds preservation of mutated source inputs; the
second final check preserves its own guard inputs. Both pass and keep earlier
results intact.
An initial read uses an absent `final-trial02/manager-library.json` path; the
correct root file is then read. This is a retained read-path mistake, not a test
failure or mutation kill. No r3 campaign baseline fails.

This follow-up runs only private Python checks. The unchanged r2 direction check
and its notifier/audit/fund=false, private-cache receipts remain the dated
direction evidence; there is no new npm, install, build or full-suite run.
Source syntax and `git diff --check` pass. Byte seals detect retained changes,
not power-loss durability or hostile-owner tampering.

## Remaining acceptance boundary

Application tree remains `d577a9cd955018b3253f42b3d9af2a96a9a10b53`, connector
tree `228ce912b1cf63dba408445422dc6e2b690d91f4`, and SQL18 SHA-256
`655e625878b3e62f332a7f17d6e126879813cc2bf881ca745593978d8eed6559`.
Source base remains `f8a571bb0a18b8b6501870acb5ef1e760d487e1c`.

There is no subject native transport, SQL, DB/socket/Docker/network, provider or
account operation, browser, application service, push, PR, merge or release.
The only new manager contact creates the explicitly authorized bounded test
infrastructure. Root's cached native Codex schema proof stays separate and does
not establish this wrapper's acceptance. Route-to-DB reader/UI/provider-account
proof, installed CLI compatibility, clean418 install/recovery, human acceptance,
T1, T15 and full v1 remain open. Generic Codex reset timing remains unknown.

The next step is a NEW independent review of this exact local candidate and its
retained trials. Root alone may later admit and execute one bounded native stage
per call after resolving every missing input and the separate disk boundary.

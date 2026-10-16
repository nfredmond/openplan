# The exact R5 proposal supports consideration of one observe admission

October 16, 2026. Independent source/metadata review of ROOT-PROPOSED
`observe-proposal.json`, SHA-256
`9d0d1b6d582df52646645df80c4d8595ba4b2e850cd472449510271732dfdf07`.

**Disposition: scoped no finding. No P1 or P2 defect is established in this
proposal's bindings or first-stage source footprint.** The exact proposal is
consistent with the sealed R5 runtime's first `observe` admission requirements.
This report supplies a necessary independent review condition for root's later
publication decision. It publishes no admission and grants no native acceptance.
Root must consume this report and satisfy the conditions below before deciding
whether to publish and execute one observe. All successors remain unadmitted.

## The proposal binds actual approved source and evidence

The reviewed proposal and `proposal-custody.json` remain in
`/home/nathaniel/.local/state/openplan/a0-r5-observe-admission-proposal-20261016`.
The proposal's actual bytes match the dispatched SHA-256. Its stage is
`observe`; resources are 1,073,741,824 memory bytes, zero swap and CPU50.
Predecessor, system identifier, observed receipt, installed function pins and
prior function pins are null. Null is appropriate for this first observation.
It supplies no allocation or migration authority.

Actual `policy.admission()` at runtime lines 76–82 requires exact stage,
package, plan, predecessor, application source/tree and resource values with
type-sensitive comparisons. The proposal matches each value. Its review hash
also satisfies the policy's syntax requirement. That syntax alone is insufficient
approval: this review separately reads the entire actual independent report,
matches its Git object and working bytes, and checks its subject and disposition.

The pinned independent report is
`docs/reviews/2026-10-16-a0-case-temp-oid-r5-independent/REVIEW.md` at exact
`133e1957e188382fbf57df10ca6590e2d41aa52c`, SHA-256
`3b4bc006137f360fb6065306eddeca7d5135d891e2bcd72b5d8c621f1de99287`.
It source-approves the P2-R4-1 correction at exact runtime/preparation candidate
`1b21ef6dbc3c9a75872ad6d36e6b7d369c6fda9a`, with no new P1 or P2 finding.
Its operating limits and prohibition on automatic native admission remain.

Actual package manifest SHA-256 is
`d60ec17464613f7dcc36532480cf7524ab7d34dc072b236c8913a583279aafc2`.
Actual private plan SHA-256 is
`2a2b4ede1913f2f8fa6a5dde9afe97af926651653fb68704b158ba611ffec19a`.
Application source remains `f8a571bb0a18b8b6501870acb5ef1e760d487e1c`, with
application tree `d577a9cd955018b3253f42b3d9af2a96a9a10b53` and connector tree
`228ce912b1cf63dba408445422dc6e2b690d91f4`. The distinct runtime/preparation
commit identifies review metadata and wrapper code. It does not replace the
application source pin. Exact source ancestry, Git trees and unchanged tracked
app/connector working bytes match. No checkout advance or integration occurs.

The root decision names that exact source review and subject. Its scope permits
the first container/catalog observation and forbids allocation, restore,
migration, fixture, provider/account/recording, hosted work and successor
admission. It preserves the original failed R3 stage. Policy does not interpret
the prose decision or independently authenticate a review hash; root's actual
review and this byte binding supply that trusted same-user decision boundary.

## The first-stage success path contains 12 child requests

The following is a source-derived success path, not a new execution trace.
`Controller.run()` lines 412–443 and `observed()` lines 214–219 establish it.
Each child request uses the real `controller/request-NNN` namespace:

1. Git verifies application-source ancestry against author HEAD.
2. Git reads `HEAD:openplan` and checks the application tree.
3. Git reads `HEAD:workers/planner_agent_connector`.
4. Git reads that connector tree at the application source commit and compares.
5. Git checks tracked app/connector changes against HEAD.
6. Docker inspects the fixed container through the whitelisted projection.
7. Socket psql reads the initial native catalog identity in `postgres`.
8. Docker supplies the container observation retained in `observed.json`.
9. Docker inspects again before the retained native identity query.
10. Socket psql supplies that retained native catalog identity.
11. Docker inspects again before the original-scope query.
12. Socket psql reads original database identities and global role/configuration
    digests through `postgres`.

There are five Git reads/checks, four container inspections and three SQL
requests. One separate durable `manager/request-001` launches and waits for
the child. The outer root-owned parent command has its own future custody.
The original R3 failure's seven-request prefix is not the full R5 success path.
No R5 request count is claimed as actually observed.

The container pin is
`a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce`;
image is
`sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f`.
Policy pins the retained project, network ID and running/unpaused state.
The inspect projection includes identity and port mapping, excludes Config.Env
and never performs a container operation beyond inspection and fixed exec.
The three SQL commands use `/usr/bin/docker exec -i` for that exact container,
`psql -XqAt`, Unix socket `/var/run/postgresql`, port5432, `-w`,
`-U supabase_admin`, `-d postgres` and `ON_ERROR_STOP=1`.

Each SQL input sets application name and finite statement/lock/idle-transaction
timeouts, then checks same-backend database and session/current role in a DO
block. The two identity reads project the database OID through
`::pg_catalog.int8` before JSON. Policy still requires a positive Python integer
and refuses strings and booleans. It checks actual roles, PID, application name
and a numeric-text cluster identifier. First observe has no preexisting cluster
pin. Original scope reads database name/OID/owner/ACL/configuration, excluding
the proposed target name, and hashes roles, memberships and global settings
inside PostgreSQL. It does not emit password rows or hash protected DB contents.

No allocate, restore, migration, fixture, case, race, provider/account/model,
installed CLI, browser, HTTP, hosted or secret-writing branch is reachable from
the fixed `observe` selector. Imports define the other stages without running
them. The retained dump and prepared case SQL are not consumed by observe.
The session SET statements and identity DO block are not a READ ONLY transaction
or rollback proof. This review establishes the emitted operation footprint,
not PostgreSQL execution or transaction semantics.

## Launch and receipt custody stay separate from admission

`ready('observe')` lines 78–100 validates the private root and plan, target name,
source/package/binding hashes and an actual private root admission. Its
predecessor is null. Missing admission refuses before launch reserves a stage
or issues a manager request. The null later-stage pins are not generic approval
for any other selector.

`run_stage.sh` accepts exactly one argument, sets `-eu` and umask077, and invokes
the private controller with `/usr/bin/python3 -B --launch observe`.
`launch()` first reserves the stage exclusively and records admission/package/
plan hashes, then reserves its manager namespace. The inner manager argv fixes
the unit to `openplan-a0-limit-r5-observe`, uses `--user --wait --pipe`,
MemoryMax1G, MemorySwapMax0, CPUQuota50%, UMask0077 and exactly
`/usr/bin/python3 -B <sealed templates/controller.py> --run observe`.
It permits no caller command or automatic next stage.

The journal replaces each external-request environment with fixed PATH, HOME
and LANG. Only the manager request adds `/run/user/<real UID>` as
XDG_RUNTIME_DIR. It inherits no authentication, provider, Docker-host or bus
address values. Each request reserves and fsyncs intent/environment, input,
stream files and returned PID, then fsyncs output and records exit and hashes
before a dependent request. The child reserves its own exclusive controller
namespace and validates its actual cgroup memory/swap/CPU values and admission
hash against the parent intent.

The parent recipe specifies an outer unique root-owned unit, the same resource
bounds, RuntimeMaxSec540 and UMask0077. The inner manager wait has a 480-second
transport timeout; ordinary requests have a 90-second transport timeout. The
inner argv has no separate RuntimeMaxSec, and the shared compiler flock blocks.
Those are the actual source bounds, not proof that outer termination cancels
the inner unit or a Docker-owned backend. Root must provide an exclusive
operating window and retain ambiguous outcomes without retry. This review
does not certify cancellation or add an unreviewed runtime change.

After all reads, the child records real `observed.json` and then `complete.json`.
Only a zero manager transport exit plus validation of that completion permits
the parent's `manager-terminal.json`. A returned PID or child completion alone
is insufficient. Output and PostgreSQL errors remain in private streams; the
controller prints a stable refusal without exception text. No raw stream or
secret value enters this public report.

## Publication requires a fresh root decision and exclusive state

Before publication or dispatch, root must complete these bounded conditions:

1. Consume this final report and recheck the exact proposal, report, candidate,
   package, plan, runtime and binding bytes and private ownership/modes. Do not
   transplant or rebind the sealed runtime. Confirm the author app/connector
   still match the pinned Git identity.
2. Recheck that real R5 `admissions` and `stages` are absent, including dangling
   symlinks and partial reservations. Recheck the intended unit and compiler
   window through root's authorized operating process. This review neither
   contacts the manager nor certifies that future unit state.
3. If root decides to proceed, publish only these exact proposal bytes as the
   private `admissions/observe.json` with exclusive creation and durable custody.
   Keep the directory0700 and file0600. Reserve and journal the unique outer
   parent intent, exact command/environment, returned process/unit identity,
   streams, hashes and terminal exit before any dependent operation. Use the
   recipe's explicit outer resource/time/mode bounds and the sealed inner
   command; do not expose private outputs or supply credential environment.
4. Invoke observe once. Any failure, partial intent, unknown acknowledgement or
   missing receipt permanently fences it. Do not overwrite admission, repair
   journals, repeat observe, start a successor or reuse the failed R3 namespace.
5. Independently review the actual observation, container/socket/roles/cluster,
   original scope and current target availability before considering a separate
   allocation proposal. Allocation and every subsequent stage require their
   own exact inputs and admission. No future function pin can be inferred here.

Proposed target `openplan_a0_limit_c2e1f4598374c1bf439baa3b` remains unallocated
by this review. Offline checks cannot establish its current catalog availability,
the current cluster, socket authentication or manager usability. Observe exists
to obtain its scoped facts. Historical diagnostics cannot supply those receipts.

## Evidence matches without another execution campaign

Direct metadata comparisons match 34 exact candidate Git files and four exact
source-review Git files. The authored seal matches 33 public, 17,376 private and
20 selected pins; the independent source-review seal matches three public,
1,232 private and 16 selected pins. Runtime checks match nine private template
copies, five binding files, 652 source pins and seven preceding helpers.
Counts overlap and do not count distinct artifacts. File hashes, lengths and
declared private modes/ownership match. Private manifest hashes are
`3fce9ddbef5aa5f8ab3acbd009efbd532747303d9475df6c7b58e2f644a76e74`
for preparation and
`f5a034bfad1b3b442f75d8cc729ed9802a4c3e64cec4f1eb2929a9e1ce14cc1b`
for the source review. The independent source report is an actual match, not
root's claimed match count alone.

The full original STATUS and indexed independent reports332925/857453/7468c58/
6c12e7e/133e195, R5 STATUS/HANDOFF/PARENT_RECIPE/OID audit, actual controller/
policy/journal/launcher, preceding diagnostic report and relevant source receive
read-only review. Earlier namespace/provider/JSONB and manager-location findings,
P2-R4-1, responses, failed harness trials and diagnostic limits remain preserved.
This task does not repeat their full test campaigns or regrade native evidence.

The original R3 request007 remains 289 bytes at SHA-256
`98037722bca388ec99cc548a35841057e5db13629b0126120a398d936121b908`.
Its seven child exits remain zero, parent failure remains exit1, and observed,
complete and manager-terminal receipts remain absent. Source pins also bind its
historical intent/manager/parent records. The recorded raw-OID failure is not a
retrospective success or an R5 observation. The separate root cast diagnostic
and R4 inert temporary-schema differential keep their original narrower scope.

No new pure control, guard or test is executed. No compiler flock or TEST unit
is requested or acquired, and no subject module is imported. Read-only file/Git
metadata comparison is separate from runtime or pure-control execution. No useful
unresolved source question requires another campaign. Root acknowledges the
12-child-plus-one-manager footprint and the no-window decision before completion.

Existing same-candidate direction evidence is read instead of rerun: the prior
independent review's `direction.json` records exit0 in the author nested app;
its pinned stdout records review2026-10-06, deadline2026-11-06, two independent
contexts, reviewv0.66.0/packagev0.68.0. That is retained same-app proof, not a
fresh direction run or release approval. AGENTS, contract, roadmap A0, capability,
architecture, direction and known limitations preserve T1/T15 and full v1.
Planner-writing, prove-it and Supabase source-review guidance apply with the
explicit offline override. No operational skill step runs.

## The review preserves real absence and its evidence boundary

This assigned checkout is
`/home/nathaniel/.t3/worktrees/openplan/t3-9f567cd4`, branch
`t3/a0-r5-observe-admission-review`, initially clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f`. Ownership covers only this new
docs directory and
`/home/nathaniel/.local/state/openplan/a0-r5-observe-admission-independent-20261016`.
Live T3 metadata identifies root and separate Keeper/Money lanes. No nested
agent is used. Root later reports their TEST windows terminal and released;
this review does not independently query their manager state.

Final before/after inventories match R5 private/source, the proposal and the
independent source-review public/private roots, including bytes, modes, owners,
kinds and entry sets. Real R5 `admissions` and `stages` remain absent at both
observations. New review-private files use0600 and directories0700. No source,
old proof, admission or runtime bytes/modes receive a write. No user bus, manager,
Docker, SQL/catalog/socket, HTTP/provider/account/CLI, app service/build/install,
browser, hosted, push/PR/merge or release operation occurs.

Hash comparisons detect retained differences; they do not prove every transient
effect, physical durability or hostile same-user resistance. Static footprint
review does not prove SQL parsing, casts, actual PID/OID, roles, RLS, rollback,
restoration, process lifetime or future observation success. Reader/route/UI,
desktop390px artifacts, installed-client/provider acceptance, separate
installation/recovery, human/scientific evidence and T1/T15/full v1 remain open.
Root alone owns any subsequent publication and single observe decision.

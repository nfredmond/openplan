# Three P2 findings prevent native admission of this wrapper

October 16, 2026. Independent preparation-only review of candidate
`d20e58787072ca05b7414c26fe16355f20056d49`, based on
`f8a571bb0a18b8b6501870acb5ef1e760d487e1c`. Application tree
`d577a9cd955018b3253f42b3d9af2a96a9a10b53`; connector tree
`228ce912b1cf63dba408445422dc6e2b690d91f4`.

**Disposition: retain PREPARATION ONLY. Correct the three findings and obtain
fresh review before native admission. No P1 finding is established.** These
findings concern this new wrapper. They do not reopen or supersede the earlier
source review `579c496`, which resolves the original three source P2 findings.
No database, native SQL, provider or application acceptance is established here.

## P2-1: Parent and child reserve the same request directory

Location: `../2026-10-16-a0-usage-limit-native-wrapper/controller.py:117` and
`:130`, with `journal.py:47` and `:53`.

`launch()` constructs `Transport(path)` for the systemd manager request. Its
first request exclusively creates `path/request-001` before dispatch. The
child's `Controller` constructs a new `Transport(self.path)` with the same path
and an index reset to zero. `Controller.run()` immediately requests its first
Git read. That request also exclusively creates `path/request-001` and fails
with `FileExistsError`. No native observation can begin. The retained stage
reservation then correctly prevents retry, leaving the proposed first stage
permanently fenced without a completion or manager-terminal receipt.

An independent inert reproduction uses the exact journal bytes and two
transport instances. Baseline, harmless repeated setup and restored shared-path
trials collide on `request-001`. A differential trial places the child journal
in a separate directory; both inert requests complete. No systemd launch stage,
controller stage, Git subprocess, Docker command or SQL request runs in this
reproduction. `seams.json` and `seams.log` retain the results.

Give manager requests and child requests separate durable namespaces. Preserve
exclusive reservations and the lost-acknowledgement fence. Add an inert test
that exercises both transport instances together. The current pure launch
control replaces `Transport` with a constructor that throws, so it cannot reach
this integration defect.

## P2-2: Other-provider setup violates the retained schema before the assertion

Location: `../2026-10-16-a0-usage-limit-native-wrapper/cases.py:109` through
`:113`, with `fixture.py:29` through `:34`.

The fixture creates the tested connection and turn as Codex, using model
`owned-model` and mode `chatgpt`. The Claude and OpenCode refusal cases update
only the turn's provider and mode. They retain its Codex connection identity.
Migration `20261011000001_assistant_claude_connections.sql:25` adds the composite
foreign key that includes `provider` and `auth_mode`; the subsequent OpenCode
migration preserves it. The changed turn cannot reference that unchanged
connection. Claude also requires a model beginning `claude-`, while this turn
retains `owned-model`.

Those setup statements sit outside `expect_state`. They fail before the
validator or finish refusal assertions can exercise SQL18. An ordinary case
failure blocks its stage and prevents final completion. Python generation of
the SQL strings does not detect either schema conflict. Independent builder
inspection and `seams.json` record the incompatible setup. This is a source
finding; no PostgreSQL error or SQLSTATE is claimed as observed.

Prepare provider-compatible synthetic connections, models and turns, or make
all required setup changes consistently inside the owned transaction. Then
exercise the actual validator and finish refusal without weakening the foreign
key, model check, caller identity or expected error.

## P2-3: The shadow probe also shadows its own receipt cast

Location: `../2026-10-16-a0-usage-limit-native-wrapper/fixture.py:10` through
`:11`, `sql/shadows.sql:6` and `controller.py:156` through `:163`.

The fresh-backend shadow case creates `pg_temp.jsonb` as a domain over text.
`fixture.jsql()` then supplies its receipt argument using unqualified
`::jsonb`. The wrapper sets application name and timeouts, but neither sets nor
pins the caller's session search path. With the ordinary search path that does
not explicitly put `pg_catalog` before the temporary schema, the caller's cast
resolves to the temporary domain. The receipt argument no longer has the
required catalog JSONB type before either production function runs. The probe
can therefore fail in its own call construction rather than test the functions'
explicit temporary-schema ordering.

The preceding prepared `NATIVE_CONFIGURATION_PROBE.sql` uses
`pg_catalog.jsonb` variables and casts for this reason. The wrapper's new
builder loses that qualification. `shadow-review.json` records the source
comparison. This is a source finding under a permitted session configuration,
not a claim that PostgreSQL parsed or rejected the candidate in this review.

Qualify caller-side built-in types with `pg_catalog`, including generated
receipt casts. Keep the temporary shadow domains and the production functions'
existing pinned search paths. A future native run must show that the call
reaches both production functions before treating this as a shadowing control.

## Exact custody and bounded checks

The assigned checkout is
`/home/nathaniel/.t3/worktrees/openplan/t3-cbdab587`, branch
`t3/review-a0-usage-limit-native-wrapper`. It starts clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f`. After an ancestry check, it advances
locally with `git merge --ff-only` to the exact candidate. The candidate's
23-file delta from its stated base stays entirely in the original wrapper
review directory. Application and connector trees match their assigned pins.
Active-thread inventory confirms that root's disk preview and the official
source-collection child remain separate work. No original checkout or proof
source is edited by this review.

Ownership covers this new public directory and
`/home/nathaniel/.local/state/openplan/a0-usage-limit-native-wrapper-independent-20261016`.
The review reads AGENTS, planner-writing, prove-it, the source-review portions
of the Supabase skill, the product contract, roadmap, capability matrix, current
direction review, known issues and architecture. The user's no-network and
no-database instructions exclude operational skill steps. The full wrapper
packet is read, including controller, policy, journal, builders, SQL, manifests,
retained trial results and failure records. Relevant preceding helper source,
SQL17, SQL18, effective prior search-path ALTER, real RPC signatures, table
constraints, grants and RLS policies are inspected independently.

All 22 public evidence entries, 1,052 private entries, 56 prepared SQL entries,
463 source pins, 15 package pins and seven preceding-helper entries match their
bytes and hashes. Counts overlap; they are manifest entries, not distinct
artifacts. All 56 prepared SQL bodies rebuild from the exact builders. The
inventory matches 70 stages, 50 ordinary cases, five native mutation controls
and eight concurrency cases. The private plan SHA-256 is
`63a801944821d4e85e9120717011a92f8faaa23eb3ebc289c88621d9ec5dbc84`.
The package manifest SHA-256 is
`a863bcdd07279ce5ff0a2593d39592f0caac53f1ea499e3d01a0ac0fd95f7e28`.

The direction check runs with `npm_config_update_notifier=false`,
`npm_config_audit=false`, `npm_config_fund=false` and private npm cache/logs.
It exits zero and retains its expired-review, version and intervening-change
reminders. No dependency installation runs. This check neither closes a review
hold nor establishes release acceptance.

The original pure-control campaign reproduces in an exact private copy:
59 baseline and restored cases, two harmless survivors, 58 targeted policy
kills and eight journal kills. The named journal assertions cover partial
intent refusal, intent/directory fsync, both stream fsyncs, returned process
identity and nonzero exit refusal. The exclusive-record control reaches its
retained overwrite-refusal assertion, which has no custom message. All private
policy and journal mutation subjects restore exact original SHA-256 bytes.
The original failed first trial remains intact, including its unintended
`KeyError`; it is not counted as a named kill. Sixty-eight retained trial-four
failure records are read, including two nested transport failure receipts.

Pure tests and the direction check run serially under the shared compiler
flock in owned transient units requesting 1 GiB memory, zero swap and 50 percent
CPU. The pure suite reports 15.6 MiB peak memory and zero swap; direction
reports 110 MiB and zero swap. The additional inert seam check waits for the
shared lock, then finishes with 10.6 MiB peak memory and zero swap. Read-only
manifest hashing is separate from these test units. Scripts run with Python
bytecode disabled. New private files and directories finish at 0600 and 0700.

## Prepared controls retain useful scope, but native proof remains open

The source still refuses missing root admission before any real transport.
The original private root has no admissions or native stages after review.
The pure suite's authored inert admission fixture does not admit a real stage.
The new review admits and executes no native stage.

The proposed target name, fixed container/image/network, observed native system
identifier and allocation OID are distinct pins. Allocation requires a fresh
catalog identity and reviewed observation hash. Fixed socket transport disables
password prompting and uses no credential discovery. The code proposes actual
admin/postgres/service-role observations before allocation, independently
reviewed preceding finish pins before SQL17/18, and reviewed two-function pins
before fixtures and cases. The effective preceding finish configuration includes
`20261014000032_application_temporary_schema_order.sql:60`. No invented platform
function, 419 downgrade, global role mutation or protected-database write is
added by this candidate.

The ordinary cases prepare rollback, same-backend temporary-object absence,
backend termination, complete target table/sequence hashes and exact restored
function definition/configuration/ACL checks. Expected native mutations require
named assertions, not arbitrary SQL failure. The original database catalog,
global roles, memberships and role settings receive before/after checks.
Protected database contents are not rehashed; fixed target writes are the
additional boundary. This remains a trusted same-user wrapper.

The concurrency source starts fresh owned sessions, invokes a production RPC
or actual access change first, and observes its blocker through a third
connection. It uses finite deadlines and no artificial application-row prelock.
Both transactions roll back. This prepares a finite ordering experiment, not
every interleaving or a committed-race proof. RLS cases propose actual installed
roles and `auth.uid()` over synthetic local claims; they cannot authenticate a
JWT or prove a current login.

The pure tests mutate local policy comparisons and journal behavior. They do
not parse PostgreSQL, enforce the retained schema, authenticate native identity,
exercise the full admitted parent/child workflow, observe real manager custody,
prove physical power-loss durability or detect a hostile local owner. The three
findings illustrate those blind categories. Source inspection cannot close
native fixture compatibility, role denial, shadow resolution, RLS, concurrency
or restoration acceptance.

No native transport, database/SQL, Docker, network/provider/account, browser,
application service, build, install, push, PR, integration merge or release runs.
The only merge is the explicitly authorized local fast-forward into this
isolated review checkout. No nested delegation occurs. Native route retention,
reader/UI navigation, identified-build desktop/390px evidence, provider frames,
installed CLI compatibility, clean418 bootstrap, recovery, T1, T15 and the full
v1 destination remain separate. The reported-reset SQL branch remains structural;
current generic Codex failures still have unknown causal resets.

# One new P2 finding keeps the corrected wrapper in preparation

October 16, 2026. Independent Round 2 review of exact correction
`3c79ca18f344adcceaaca61c20ec367feb94b513`, following original wrapper
`d20e58787072ca05b7414c26fe16355f20056d49` and independent review
`332925ed4c9763300d846101293f60a6e0156448`. Source base remains
`f8a571bb0a18b8b6501870acb5ef1e760d487e1c`, application tree
`d577a9cd955018b3253f42b3d9af2a96a9a10b53`, and connector tree
`228ce912b1cf63dba408445422dc6e2b690d91f4`.

**Disposition: retain PREPARATION ONLY. The three prior findings are addressed
at the reviewed source and inert boundaries. One new P2 finding remains before
native admission. No P1 finding or native acceptance is established.** The
application source review `579c496` stays separate. This review changes no
application code, SQL18, wrapper runtime, original report or existing proof.

## P2-R2-1: The manager request loses its user-bus location

Location: `../2026-10-16-a0-usage-limit-native-wrapper/journal.py:62` through
`:65`, called by `controller.py:122` through `:127`.

The real `launch()` dispatches `/usr/bin/systemd-run --user --wait --pipe` through
the real journal transport. That transport replaces the subprocess environment
with exactly `PATH`, `HOME` and `LANG`. It supplies neither
`DBUS_SESSION_BUS_ADDRESS` nor `XDG_RUNTIME_DIR`, and the manager command supplies
no alternate user-manager transport address. `HOME` does not supply that bus
location.

The installed systemd and libsystemd packages are `259.5-0ubuntu3.4`. Their
installed `sd_bus_open_user(3)` documentation identifies
`DBUS_SESSION_BUS_ADDRESS` as the user-bus address and documents `-ENOMEDIUM`
when the user session bus is unavailable because `XDG_RUNTIME_DIR` is unset.
`manager-reference.json` pins the installed manual, executable and excerpts.
The installed shared library also retains the matching missing-environment
diagnostics; its user-manager connection routine returns `-ENOMEDIUM` when the
runtime-directory lookup is empty. Read-only binary evidence is pinned in
`manager-library.json` and `manager-user-disassembly.txt`. No bus API runs.
This is offline primary evidence, not a new manager connection.

The independently reproduced composition captures the exact environment at the
inert `Popen` boundary. Its first request is the manager command, with only those
three environment keys. The new assertion fails with
`manager-user-bus-location-missing`. A private differential adds the fixed
current-user runtime-directory path to the sanitized environment. That passes;
a harmless comment also passes; removing the location fails the named assertion;
the restored differential passes. Every copied journal restores its original
bytes and mode. No proposed fix is applied to the candidate.

The consequence is a source-established launch prerequisite failure under the
normal local user-manager path. After admission, `launch()` reserves the stage
before this request. Failure to contact the manager leaves that reservation
fenced, correctly preventing a retry but preventing the first native stage from
starting. The correction campaign replaces `Popen` and ignores its environment,
so its passing composition cannot establish this prerequisite.

Supply a narrowly derived or independently pinned local user-bus location to
the manager request. Preserve credential/environment exclusions and no-retry
ordering. Add an environment-sensitive inert assertion. Later actual manager
acceptance belongs to a separately authorized operation. **This review does not
claim an observed native manager error, database failure or actual stage launch.**

## Prior P2-1: Separate request namespaces address the collision

`launch()` exclusively reserves `manager`, while `main()` reserves `controller`.
The two real `Transport` instances can each create their own `request-001`.
Case failure and cleanup readers now follow the child transport root.

The exact correction campaign reproduces in new private copies. Its successful
case composes real `launch()`, `main()`, `Controller.run()` and both transports,
with subprocess and native observation boundaries replaced. It retains one
manager request and seven child requests with separate input, returned identity,
streams, hashes and exits. A lost manager acknowledgement retains child
completion but lacks manager-terminal acknowledgement. A child failure also
prevents acknowledgement. Both retain retry and successor fences.

Sending the child back into the manager namespace fails the named collision
assertion. Removing the manager-terminal write fails the named acknowledgement
assertion. Harmless controller comments survive. This closes the prior namespace
source defect, while P2-R2-1 remains a distinct real-manager prerequisite.

## Prior P2-2: Matching provider rows address the fixture conflict

The actual corrected seed emits distinct Claude and OpenCode connections,
requests, turns and attempts. Each turn's six-field connection identity matches
its corresponding connection. Claude uses `claude_subscription` and
`claude-owned`; OpenCode uses `opencode_api` and `owned-model`. Their token
digests are distinct. The refusal calls select those turns and use their matching
connection, attempt and token, with a null user argument.

Independent source inspection checks the retained original table constraints,
Claude composite foreign key/model rule, subsequent OpenCode mode/model rules,
and SQL18 caller ordering. The reproduced finite INSERT audit inspects emitted
rows and calls. These two refusal cases contain no provider-changing UPDATE.
Their validator and finish expectations still reject the Codex v2 report, with
finish expecting `22023`. The validator, finish function, foreign key, model
checks and service-only permissions are unchanged.

Crossing the connection provider, choosing an invalid Claude model/mode, and
using the Codex token each fail their specific assertions. Harmless fixture
comments survive. This addresses the reported setup contradiction. It does not
prove complete fixture compatibility or observed PostgreSQL SQLSTATE behavior.

## Prior P2-3: Catalog-qualified callers address type shadowing

`fixture.jsql()` now emits `::pg_catalog.jsonb`. Caller variables, casts,
assertion helpers, function signature strings and rollback lookups qualify their
built-in types. Application composite types remain in `public`. The shadow
relations and `pg_temp.jsonb`/`pg_temp.uuid` domains remain. The wrapper does not
hide them by setting a caller search path.

The reproduced real `Controller.case('shadow')` construction includes both
production function calls and the temporary shadows. Its transport and journal
retain the assembled input. Removing qualification from the receipt cast, an
API variable, or a signature argument fails the corresponding named assertion.
Harmless caller comments survive. All 56 retained SQL strings independently
rebuild exactly from the assigned builders and r2 plan.

This addresses the specific caller construction defect. Source scans and inert
output cannot establish PostgreSQL type resolution, PL/pgSQL compilation,
privileges or actual entry into either production function.

## Identity and evidence remain bound to the exact correction

The assigned checkout is
`/home/nathaniel/.t3/worktrees/openplan/t3-cc95851f`, branch
`t3/a0-native-wrapper-r2-review`. It starts clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f`. An ancestry check precedes its local
fast-forward to exact `3c79ca18`. The correction checkout at
`/home/nathaniel/.t3/worktrees/openplan/t3-a858767e` is clean at that same commit.
The live thread inventory identifies root, the separate budget implementation
and official bootstrap-source collection. This review performs no nested work.

Ownership covers this new public directory and
`/home/nathaniel/.local/state/openplan/a0-native-wrapper-r2-independent-20261016`.
The review reads AGENTS, planner-writing, prove-it, Supabase source-review
guidance, the contract, sole roadmap, capability matrix, current direction
review, known limitations and architecture. The user's no-network/no-database
boundary excludes operational skill steps. Original brief, prior findings,
full correction response, runtime source, retained failure records, builders,
relevant schema constraints, SQL18, grants and RLS source receive review.

Independent checks match 13 correction public pins, 3,416 r2 private file pins,
12 selected private pins, 477 source pins, nine runtime files, five package
bindings, seven preceding-helper pins and 56 SQL artifact pins. The original
22 public pins match their original commit; they are historical pins, not seals
for the six intentionally corrected files. All 1,052 original private evidence
pins match. Counts overlap and are not distinct artifacts.

The r2 inventory remains 70 stages, 50 ordinary cases, five native controls and
eight concurrency cases. Package SHA-256 is
`17f133d3aab079fd4186614e6e4f1d6415be91c1be384d29ffd7669b8583dc5a`;
plan SHA-256 is
`0a765b262f89a7b207c03cc8596b3b7a2135c6ed93001b32c001468a3018a34f`.
SQL18 remains
`655e625878b3e62f332a7f17d6e126879813cc2bf881ca745593978d8eed6559`.

Before/after inventories match exact bytes, modes and entries across the entire
original private root (1,393 entries), r2 private root (4,386 entries, including
directories), both source report/runtime directories and the prior independent
private proof. No real admissions or stages appear. The actual missing-admission
probe returns `MISSING_ROOT_ADMISSION:observe` with every subprocess intercepted
as a forbidden boundary; no interception is reached.

## Checks retain failures and state their blind categories

The reproduced correction campaign has 16 trials: baseline, three harmless
survivors, 11 named assertion failures and restored baseline. All copied mutation
subjects restore their assigned SHA-256 bytes. The additional environment
campaign has five trials and restores exact journal bytes/modes. Its repaired
private baseline and harmless survivor demonstrate that its oracle can pass;
the removed bus location demonstrates its named failure. Capturing the actual
transport environment does not contact or authenticate a manager.

The first review preservation driver omits its inventory return statement and
writes a null after-snapshot. Its failed assertion and driver remain intact;
it is no candidate failure or mutation kill. The corrected driver records actual
inventories and matches all protected roots. Its own control survives an mtime
change, rejects a byte change with `inventory-owned-bytes-changed`, and restores
exact bytes. Original evidence never changes. The candidate's earlier retained
formatting failure also stays intact and is not regraded as a kill.

Pure checks run serially under the shared compiler flock, with 1 GiB maximum
memory, zero swap, 50 percent CPU and finite timeouts. The reproduced campaign
reports 44.7M peak memory; environment controls report 34.4M; corrected final
checks report 47.6M. All report zero swap. Direction exits zero with private npm
cache/logs and notifier, audit and fund set false; it reports 78.4M and retains
expired-review/version/intervening-change reminders. No install runs. These are
bounded test units, not subject runtime or application services.

Hashing detects changed retained bytes, not native correctness or every transient
effect. The finite provider audit covers named emitted tuple/model/mode/caller
constraints, not the complete PostgreSQL grammar or retained schema. Catalog
qualification scans cannot prove native shadow resolution. Replaced subprocess
and observation boundaries cannot prove actual Git, manager, Docker, socket,
role, system identifier, target OID or process lifetime. Journal controls do not
prove physical power-loss durability or constrain a hostile local owner.

## Native scope and acceptance remain unchanged

Source retains the fixed container/image/network, new target pattern and excluded
original identities; actual native identity, roles, system identifier and OID
still require later observation. Reviewed preceding finish pins and installed
two-function pins remain admission requirements. Restore uses the retained419
archive, then exact17 and18. This review does not inspect donor row bodies or
refresh the supplied dump's custody. No419 downgrade or surrogate platform
function is introduced.

The source prepares service-only execution and actual anon/authenticated role
refusals, synthetic local-claim RLS scope, cancellation and replay. Each case
prepares rollback, same-session temporary-object absence, backend termination,
complete target table/sequence digests and exact function/ACL restoration.
Original database identities and global roles/settings/memberships have before
and after comparisons. Protected database contents are not independently
rehashed. Concurrency cases use actual production operations first, observe
blocking through another backend, and roll both sessions back. They cover finite
ordering, not every interleaving or committed races.

No database/SQL/native transport, Docker, network, provider/account, browser,
application service/build, install, full suite, push, PR, integration merge or
release runs. The authorized local fast-forward is the sole merge operation.
Root's disk build and separate offline bootstrap-source work stay separate.
No stage is admitted, no live authentication is reached, and no native
acceptance is claimed. Route retention, reader/UI, desktop/390px journeys,
provider recordings, installed CLI compatibility, clean418 install/recovery,
T1, T15 and full v1 remain open. Generic Codex reset timing remains unknown.

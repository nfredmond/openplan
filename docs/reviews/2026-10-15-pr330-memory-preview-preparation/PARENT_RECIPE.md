# Root operates one reviewed stage at a time after rebind

The adjacent shell script currently refuses every invocation with exit two.
Source correction, independent delta review and capacity admission remain open.
This is a concrete stage recipe for that later reviewed revision. It is not
authorization to execute this obsolete-source packet or the retained V6 packet.
There is no later-stage loop. Root reads the actual exit, invocation, resources,
private diagnostics and domain receipt before requesting another stage.

## Storage and memory precede database allocation

Private durable root is
`/home/nathaniel/.local/state/openplan/pr330-memory-preview-20261015`.
The reserved, currently uncreated working root is
`/dev/shm/openplan-pr330-preview-20261015`. All candidate source, `.next`, private
environment snapshots, build logs and working caches belong beneath the latter.
Dependencies remain the one read-only donor at
`/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules`.
No install, download, old cache copy or global deletion is part of this recipe.

Root uses the same compiler lock for every operating and archival stage:
`/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock`.
Build cap stays 10 GiB, zero swap, 6 GiB Node heap, CPU 50 percent. Startup stays
512 MiB, zero swap, 320 MiB heap, CPU 50 percent. Each original helper stays
512 MiB, Docker memory-swap equal to memory, 0.5 CPU and 128 PIDs. The existing DB
server remains uncapped; this is a disclosed limit, not a capped-system claim.

The full checkout contains 528,230,211 tracked bytes. Its draft controller gets
1 GiB instead of V6's 512 MiB because tmpfs source pages are charged to the
writer. Build-created tmpfs output pages count within its 10 GiB cgroup. Existing
staged pages reduce host MemAvailable and must not be counted as free memory.
The draft also reserves 512 MiB for evidence and 2 GiB for the rest of the host.
The 3 GiB output reservation is planning headroom, not a measured result or hard
application-output limit. Runtime cgroup counters and measured file inventories
must establish actual usage. Unexpected pressure, OOM, swapping or larger output
means stop, retain evidence and review. Do not widen limits to force completion.

The original 8 GiB filesystem-free and 10 GiB available-memory floor remain in
`app_binding_v1.headroom()` and helper guards. They now inspect the memory working
filesystem. Additional memory and durable-archive guards apply as well. Rootfs
free space does not satisfy those old guards and is never substituted for tmpfs
space. Tmpfs free space is not additional host memory.

`findmnt` currently reports `/dev/shm` as `rw,nosuid,nodev` without `noexec`.
Root must reacquire the exact mount type/options and statvfs, then directly execute
an owned small shebang probe after allocation. A new `noexec`, failed namespace
mapping, executable resolution or native-loader constraint means refusal. Do not
remount the host or bypass a guard. Node reads JavaScript, while `.node` modules
and npm's executable links still require their actual donor/loader paths.

The inner V6 bwrap wrapper mounts `/dev` before restoring `/dev/shm` and binding
the new memory root. Candidate and execution bindings follow. The `/tmp` bind
comes afterwards and points to that root's private tmp directory. Donor paths
stay under `/home`, not `/tmp`; otherwise `/tmp` would hide them. Retain the outer
read-only wrapper for active-check and checkout and the inner read-only host,
private `/run`, exact env and no-network build wrapper. The memory namespace
probe remains distinct from a real memory-backed application build.

## Every step has a separate result

| Order | Single step | Required result before continuing |
| --- | --- | --- |
| 0 | Final rebind and review | Follow REBIND.md. Final source, custody and hashes accepted. Draft `executionBlocked` removed only in the reviewed revision. |
| 1 | Capacity admission | Fresh mount/statvfs/MemAvailable and donor/tool snapshots. At present durable free is below the conservative archive reservation. No allocation until that refusal is resolved without deleting protected work. |
| 2 | Allocate working root | Exclusive mode-0700 mkdir of the exact reserved path, copy only final sealed small inputs from private templates, verify hashes/modes and fsync private allocation intent/result. No candidate yet. Preserve all partial copies on failure. |
| 3 | `preflight` | Original source fingerprint, fixed dump, full old packet files/modes, Storage, helper state/configuration, old DB snapshots and fresh nonce host observation. Check exclusive database/helper names and bindability for both ports now. No fresh dump/source oracle. |
| 4 | `restore` | Create only the new proposed database, record exact OID/owner, restore the fixed 419/latest-16 dump with one worker and one transaction. Original row/history/sequence/property digests and copied Storage match before `clone-ready.json`. |
| 5 | `upgrade` | Exact candidate 17 and original function/history guard. One transaction adds 17 and its history. Actual 420/latest-17, original 419 history digest, body/stored SQL/all versions and both full CHECK definitions match. |
| 6 | `services` | Four new Auth/REST/Storage/Kong IDs with original images/env/resources and new DB/origins. Save each returned ID before start. No restart/recreate after partial startup or lost acknowledgement. |
| 7 | `active-check` | Read-only fresh service health/configuration, upgraded schema and all protected state. An initial services failure remains failed even if later health is good. Root first disposes partial state; this observer does not retry a mutator. |
| 8 | `checkout` | Fresh shared local clone at final accepted root commit, full app tree, all 420 migration bytes, clean app, sealed `.env.local` and read-only donor symlink. No `.next` exists. New 1 GiB checkout cap must be reviewed and measured. |
| 9 | `build` | One webpack build at the fixed limits. Save exit, invocation, peak/events/swap, exact inputs/env/tools, generated manifest, BUILD_ID and complete output inventory. Timeout/OOM/lost acknowledgement is not completion. No automatic retry. |
| 10 | Durable archive | After root confirms the build unit has ended and no startup exists, capture the entire owned working root including source, private env, exact successful OR failed output, inputs, logs, intents and available BUILD_ID/manifests. Capture outer terminal exit/journal/cgroup evidence privately too. Stream gzip to an exclusive mode-0600 file, fsync, stream readback of every member/hash/mode/link and publish manifest once. No extracting or modifying a retained archive. |
| 11 | `start` | Only a successful bound build plus a completed verified durable archive permits the one web request. `startup_archive()` rechecks archive hash/member contents and exact candidate inventory. Failed/incomplete archive or candidate drift refuses. Start acceptance alone is not readiness. |
| 12 | `attest` | New listener ready. Original strict host attestor reacquires actual PID/cwd/cgroup/environment/npm PATH, build inventory, full head binding, fresh health and source/helper preservation. Health says expected 420/latest-17 and `database:not_checked`; it does not establish the live DB census. |
| 13 | Root browser journeys | Use normal sign-in/navigation and only the needed states created through forms. Capture final source/BUILD_ID/process/DB provenance, desktop and 390px, console and actual artifacts as described below. |
| 14 | `post-journey` | Reacquire helper/old source/global/DB/Storage/packet/host-web preservation through the original one-shot observer. Retain both new journey evidence and final receipt durably; exclude intended new preview rows from old-state comparisons. |

The current proposed DB name and exact helper names are in `packet.json`. The DB
prefix is `openplan_pr330_preview_<24hex>`, API is `http://127.74.19.13:29952`, web
is `http://127.74.19.13:3587`. No present name/port absence or bindability is claimed.
Only cluster `a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce`,
container `/supabase_db_openplan-restore-target-2026091050`, may receive the new DB.
Original helper commands/guards and fixed dump producer remain the V6 design.

The dump stays 16,232,305 bytes, SHA-256
`181caa01d5ebe66b50da9dcba1242b225e75cfdc8bd0fe03e3c4a9ae86e4d398`.
Candidate 17 stays
`b129f80e37aa9be71069683acd42df3fb6fdb94078ed0458f20b6e9c5155a41b`.
Original source DB remains `openplan_jurisdiction_native_3d281df106064b8cbb9e0c82_up`.
Never refresh its anchor to conceal a mismatch. The native target OID 6165620's
unaccepted `pg_class` digest difference remains cause-unknown. Full catalog
preservation is not established by ordinary data preservation.

The archive reserves raw projected bytes plus overhead and 256 MiB disk margin,
without assuming compression savings. The current draft requires 4,597,625,316
durable free bytes. Recompute at final source and again against actual inventory.
An archive capacity refusal leaves intent/partial output intact and bars startup.
It never authorizes deletion of older proofs. A compressed byte archive is not
tested recovery, standalone installation or an independent backup of the DB.

## The corrected journeys remain unperformed

Import and workbook: front door, Projects, Import; retained mixed CSV; one valid
create and invalid skip, preserved EUR 125000/unknown year and actor/source/audit
custody; repeat-import identity. Download workbook through UI, compare IDs, exact
counts, values and presentation sort against the new preview's actual records.
Keep the existing native keyset/edit-reorder proof separate. No browser claim of
an atomic content snapshot or full native spreadsheet acceptance follows.

Project authority: use copied existing accounts and real workspace/membership
forms. Arrange an active-workspace owner with project-workspace viewer, then the
reverse. Navigate to the other workspace's project through a real link. Verify
the owning-workspace role controls identity/jurisdiction, stage/delivery/cost/map
and other write controls while navigation context remains active-workspace based.
For the writer, perform a reversible form edit and inspect authenticated readback;
for the viewer, verify disabled/absent controls and refusal of an actual attempted
write where the product exposes one. Missing/unknown/error roles stay separate
source/synthetic cases unless the UI can create them truthfully. Do not seed SQL
memberships or pretend a hidden control alone establishes RLS.

Reports: through Reports/Projects, generate and download an ordinary report from
the fresh 420 preview. Check jurisdiction/place, exact payload/hash/revision,
HTML disclosure and actual stored/downloaded bytes. A fully migrated 420 DB
cannot exercise a genuinely missing jurisdiction column. Mark the
`schema_pending` runtime branch unperformed on this preview. Do not drop columns,
alter old DBs, fake a ready schema or inject browser fixtures. A separate reviewed
older-schema installation or explicit transport-fault study is needed for that
runtime/artifact boundary. Synthetic route tests remain the evidence until then.

For every journey retain 1280px and 390 by 844 screenshots, actual navigation,
scroll/overflow checks, console errors/warnings, exact downloaded artifacts and
their content inspection. Root checks T3 preview status/open first, then follows
the repository's documented fallback only when its prerequisites apply. No
browser opens during preparation. Agent journeys do not establish practitioner,
participant, accessibility, scientific, hosted, release or production acceptance.

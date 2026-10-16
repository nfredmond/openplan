# One P2 keeps the OID packet in preparation

October 16, 2026. Independent round 4 source/preparation review of exact
`e71352b8c4d8befcb5ec370ce6130db4e76879c5`.

**Verdict: retain PREPARATION ONLY. One P2 source finding remains; no P1 finding
is established. Correct the case-session OID projection and obtain fresh review
before subject admission.** This review admits no stage and establishes no
native wrapper acceptance. The main identity-query correction has the bounded
source support described below.

## P2-R4-1: Case cleanup projects another uncast OID

Location: [controller.py](../2026-10-16-a0-usage-limit-native-wrapper/controller.py),
lines 308 and 327 through 334. The copied shadow control is in
`../2026-10-16-a0-native-oid-correction-preparation/run_controls.py:221`.

`Controller.case()` generates
`json_build_object('caseTempSchema',pg_my_temp_schema())`. The function returns
an OID. The retained cluster's recorded diagnostic establishes that an uncast
OID becomes a JSON string, while `::pg_catalog.int8` becomes a JSON number.
The controller then requires `type(fields['caseTempSchema']) is int`.

This source/type combination predicts refusal with
`case-native-session-custody`, even when the case SQL exits zero and reports
successful same-backend rollback. That refusal occurs inside `finally`, before
the new-backend absence query, target snapshot, installed-function restoration
comparison and original-scope comparison. No case receipt can follow. The shared
path covers the 50 ordinary cases and five native mutation stages. An expected
mutation failure would also encounter this cleanup boundary. This finding does
not predict an immediate failure in `observe`; it prevents accepting the whole
prepared case and restoration path.

The authored shadow composition supplies `{'caseTempSchema':888}` directly.
Its numeric reply bypasses the SQL type conversion under review. The new OID
campaign exercises `Controller.native()` but does not exercise this second
projection. Their passing results therefore cannot exclude this defect.

An independent seven-trial experiment retains real `Controller.case()`,
`native()`, `sql()`, `inspect()`, `argv()`, `identity_guard()`, definitions,
snapshots, scope comparisons and `journal.Transport`. Only `Popen` is inert.
Every generated SQL input and sanitized environment remains journaled. Explicit
synthetic replies supply the surrounding observations; no SQL parses or runs.

The candidate and a harmless comment both stop at
`case-native-session-custody` after five SQL requests. Neither reaches post-case
readback or writes `case.json`. Supplying the authored numeric reply makes the
same candidate pass, demonstrating the existing control's blind category.
A private differential adds `::pg_catalog.int8` to this projection. It reaches
the absence and restoration readbacks after nine SQL requests. Its harmless
comment survives. Removing that cast fails the independent oracle with
`case-temp-oid-readback-not-reached`; restored differential source passes again.
Exact executed controller inputs, hashes, streams and original-byte restoration
are retained in private `case-temp-oid-caseoid04/`.

Cast this projection before JSON construction and retain the strict consumer
type check. Extend the inert composition to distinguish OID strings from numeric
cast results, including the expected-failure cleanup branch. Native case parsing,
temporary-schema identity and restoration still require separately admitted
evidence. **This review observes an inert reproduction and makes a source/type
inference. It does not claim an actual native case failure or an observed native
`pg_my_temp_schema()` result.** No candidate repair is applied here.

## The main identity correction retains strict validation

Relative to reviewed r3 `53e17b03b48e07a564346487adb55aadd93c2632`, four controller
lines change: the new root, assigned author checkout, r4 unit prefix and database
OID cast. The other eight runtime files match r3. `Policy.native()` still requires
a positive integer, rejects strings and booleans, and compares the expected OID
without coercion. Original-scope and ACL projections also carry OIDs, but their
reviewed consumers compare retained JSON values rather than require integers.
The additional strict integer consumer identified above remains unresolved.

The copied nine-trial OID campaign reproduces baseline, two harmless survivors,
five exact named faults and restored baseline. It reaches the actual native
query construction and real transport. The generated catalog input matches
captured r3 request007 with the cast alone added. Target construction retains
database, cluster and expected-OID guards. Both old and corrected builders still
reject the captured string response. Numeric success uses an explicitly
synthetic reply. Removing the cast, coercing strings, accepting boolean/zero or
removing expected-OID comparison each fails its specified assertion.

The recorded native diagnostic remains a separate evidence tier. Its source,
READ ONLY transaction, role/database guard, query, stdout, terminal streams,
result and final 18 pins receive review. It records equal raw/cast OIDs, string
versus number JSON types, rollback, strict refusals and invocation
`1e1c402741824926a10cfeb09be8f1b3`. Its report hash is
`05290735f0d89b386a0458b9c6db0e349b1178f7d7fb777a964287b4cda6d8e1`.
The recorded 0664-to-0600 normalization, failed pin check and subsequent report
correction commits remain historical evidence. Nothing reruns or repairs them.
That diagnostic proves neither the new wrapper's observation nor its case path.

The r3 actual failed stage remains fenced. All seven child requests exit zero;
request007 retains 289 bytes and SHA-256
`98037722bca388ec99cc548a35841057e5db13629b0126120a398d936121b908`.
Its string OID fails `native-oid`. The parent exits one; its pure ready diagnostic
passes. There is no observed, complete or manager-terminal receipt. No old stage
is retried and no allocation, restore, migration, fixture or account follows.

## Earlier source corrections and operating requirements remain

The review reads the full original reports, responses and independent rounds
`332925ed4c9763300d846101293f60a6e0156448`,
`857453290c6c490beede5f328079243e0fb091fd` and
`7468c58b8c84c860dbaf3a484d7c7e274a480e48`, along with the application receipt
review/correction, runtime, controls, seals, builders and relevant schema.
Earlier findings, failures and approvals keep their original evidence scope.
P2-R4-1 was not excluded by those bounded controls. This report preserves the
earlier approvals and records the new objection separately.

The final copied composition repeats all 24 expected trials: four harmless
survivors, 18 named failures, baseline and restored baseline. Manager/controller
request namespaces, returned identities, exact environment intents, sole derived
manager location, ordinary credential exclusions and failure/lost-ack fences
remain. The six UID trials and one inert manager-unavailable probe also
reproduce their specified UID/selector and retry/successor results. No subject
manager connects.

Claude/OpenCode fixtures retain matching six-field connection tuples, models,
auth modes and tokens without provider-changing setup updates. Caller casts,
declarations and signatures remain catalog-qualified. Temporary shadows remain
in the generated case. SQL18 retains both functions' explicit
`pg_catalog,public,pg_temp` ordering and service-only grants. Effective prior
finish configuration includes migration `20261014000032`, not its CREATE alone.
The finite source audits do not establish full fixture compatibility or function
entry in PostgreSQL.

The plan preserves fixed container/image/network/socket transport, protected
database exclusions, non-superuser migration role, retained419 then17 then18,
reviewed preceding/installed definitions, owners, ACLs and full configuration.
Every stage retains separate admission and predecessor/manager acknowledgement
requirements. There is no automatic successor or retry. The proposed target
`openplan_a0_limit_ddd9aebe490637a5f99c1934` is unallocated by this work; availability
has not been checked in a live catalog. Fixture UUIDs and token digest are fresh.
All other plan fields match r3. The 56 r4 SQL artifacts rebuild exactly, and
substituting r3 identities reproduces all 56 retained r3 artifacts.

Native RLS roles with synthetic claims, bounded two-session races without
application prelocks, transaction rollback, same-backend temporary-object checks,
backend termination and full target/definition restoration remain requirements.
P2-R4-1 prevents treating their source preparation as an executable accepted path.
Finite rollback races would still not prove all interleavings or committed races.
No whole-installation recovery prerequisite is invented for this retained fixture.

## Exact custody and review checks

The assigned checkout starts clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f`, branch
`t3/a0-native-oid-r4-review`, in
`/home/nathaniel/.t3/worktrees/openplan/t3-3b7ffe1a`. An ancestry check precedes
its authorized local fast-forward to exact e71352b8. Live T3 inventory identifies
this review, the completed author thread and separate active lanes. The author
checkout remains clean at the reviewed commit when inspected. No nested agent,
author/root edit, push, PR or integration merge occurs.

Ownership covers this new report directory and private
`/home/nathaniel/.local/state/openplan/a0-native-oid-r4-independent-20261016`.
AGENTS, contract, roadmap A0, milestones T1/T15, capability matrix, current direction
review, known issues, architecture and planner-writing/prove-it/Supabase/Postgres
guidance inform the review. Explicit offline restrictions exclude operational
skill steps. The nested direction check exits zero with its existing expiry,
version and intervening-change reminders. It uses private HOME/cache/logs and
notifier/audit/fund=false. No dependency donor is needed.

All 20 preparation public pins, 3,604 private pins, 598 source pins, 421 migration
pins, nine runtime files, five bindings and seven preceding helpers match.
Earlier manifests also match: original 22 public/1,052 private; r2 correction
13/3,416; r3 correction 15/4,746; original review 2/365; r2 review 2/2,253; r3
review 3/2,574. Counts overlap. Historical controls and 231 original private
failure records receive read-only inspection; no failed trial is regraded.
Fourteen protected inventories match exact entries, kinds, lengths, hashes and
modes after the final controls, including all ten author-protected roots, r4
private state and runtime/report sources. Inventory/manifest controls retain
harmless mtime survivors, named byte/mode/symlink refusals and restoration.

Application tree remains `d577a9cd955018b3253f42b3d9af2a96a9a10b53`; connector
tree remains `228ce912b1cf63dba408445422dc6e2b690d91f4`. SQL18 SHA-256 remains
`655e625878b3e62f332a7f17d6e126879813cc2bf881ca745593978d8eed6559`.
Runtime package SHA-256 is
`cf0502533a04c14ecf0a78312929b436f5279060624f767788f105b21ab6824e`;
plan SHA-256 is
`f61f45e3d89eea3e4b1e7bcbdad4eab0a085659d2c5362f0ca8b919577f6e0f5`.
The actual launcher refuses `MISSING_ROOT_ADMISSION:observe` before inert Popen.
Real r4 admissions and stages remain absent.

All review experiments use owned TEST units with actual 1 GiB memory, zero swap,
CPU50, finite 300-second runtime and the shared compiler flock. Kernel mounts
make the host, proof sources and historical private roots read-only before Python
work; write-open probes receive EROFS. Network namespaces are unshared. Python
uses -B. Subject Popen is inert throughout. Exact unit commands, environments,
CLI PIDs, actual cgroup/invocation records and terminal streams remain private.
The bounded-limit guard has a harmless survivor, named omitted-guard failure and
restored baseline.

Three initial review-driver failures remain: an unmatched parenthesis, a test
assumption that scope queries use the target rather than `postgres`, and comparison
of equivalent mode spellings `0600` and `0o600`. Fresh TEST units correct these
harness errors. None counts as a candidate failure or mutation kill. The first
copied composition retains its authored real trial-process HOME. A new copied
campaign changes that harness HOME to private storage and repeats all 24 trials.
Inert production environment assertions stay unchanged. Both campaigns retain
the same host read-only and network boundaries. The final case campaign also
retains exact executed controller bytes before dispatch and original-byte
restoration afterward. Earlier trials remain intact.

## Evidence limits remain open

Inert replies cannot prove PostgreSQL parsing, cast execution, real temporary
schema identity, privileges, provider refusal, RLS, concurrency, actual restoration,
Docker or manager operation. Source/type inference is not a native failure
receipt. Hashes and inventories detect retained changes, not all transient effects,
physical power-loss durability or a hostile local owner. The wrapper remains a
trusted same-user mechanism. The new private differential is review evidence,
not an applied correction or new admission.

Current generic Codex resets remain unknown. Account windows, default buckets,
credits, model names and prose do not establish a causal failure reset. The
reported-reset SQL branch remains structural. Native route retention/readback,
reader/UI navigation, identified-build desktop/390px artifacts, consented provider
recordings, installed CLI compatibility, real accounts, independent installation/
recovery, human/scientific acceptance, T1, T15 and full v1 remain open.

No subject launch, SQL/database/catalog/socket, Docker, network service, provider,
account, browser, application service, build, full suite, install, hosted change
or release occurs. This docs-only local checkpoint grants no future admission.

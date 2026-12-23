# Existing live-RLS CI is a suitable additional home, with explicit limits

Recommend preparing the viewport native controls inside the existing serial
live-RLS suite, using its owned schema-copy mechanism. This avoids a new local
platform bootstrap. It is a separate CI proof tier, conditional on the isolation,
capture and cleanup work below. The private migration-only proposal remains
HELD; its Realtime listener/artifact conflict is not bypassed.

## 1. Actual run and source identity

ROOT's acceptance and fresh readonly GitHub data agree: run39030153061,
job117388821596 succeeds. The log reports115 files passed,1559 tests passed,
125 skipped and2167.30 seconds for Vitest. Checkout is PR merge
`a48c9bba7992925c0c92506c3380f934e243059d`, with headdeb402eb as its second
parent. Its application tree equals joinedapp6c2a0693.435 selected Git-blob
comparisons match joineddeb402eb, including all426 migrations and the workflow.
The differing root trees must not be called identical checkouts.

The workflow performs npm ci, ordinary Supabase start, db reset, test:rls-live
and always-attempted stop. The log reports426 applied during both start and
reset. It supplies no installed426 body/ACL/history receipt or seam results.
None of the115 selected test files names this RPC or migration literally;
that scan does not exclude dynamic calls. Existing GIS probes cover a seeded
feature's tenant visibility and cascade guards, not this viewport campaign.

Saved logs identify runner2.337.0, Ubuntu24.04.5/image20261012.334.1 and
Node24.21.0. Current lock pins CLI2.111.0, Vitest4.1.11 and Vite7.3.6. Logs
retain image pull tags/digests, including PG17.6.1.156, Auth2.194.0,
Storage1.67.20 and Realtime2.120.3. Executable hashes, installed libraries,
source/build association and actual database version/config remain unassessed.

## 2. Smallest proposed ownership and fixture

Propose one new native-RLS test, one fixture SQL file and one literal expected
data file under src/test, plus its package.json test:rls-live entry. Exact paths
are in private COVERAGE_AND_OWNERSHIP_DESIGN. A minimal workflow artifact step
is also needed if complete raw receipts must survive independently of console
formatting. No implementation or workflow edit occurs now.

Reuse LIVE_RLS, resolveLocalDbContainer and requireContractVerificationStack.
These discover the local published DB port and allow the CI container name;
the name/environment checks are not a cryptographic provenance fence. Future
admission must bind the fresh job/stack and reject ambient .env/hosted targets.
Use direct SQL synthetic users and controlled claim settings, no provider,
real account, shared actor or ambient application credential. This proves SQL
request context, not real Auth/JWT/session behavior.

Keep the frozen four users, four generated personal workspaces, two explicit
workspaces, nine initial memberships/eight after revoke, two layers, six
versions and2019 features. Keep all IDs, properties/private_note and geometry:
A16+B1+C1+emptyD+E1000+F1001. The2046 initial rows across six written tables do
not count every trigger-generated row. No project, plan or layer reference is
added. No difficult case or actor is removed.

## 3. Coverage mapping, not current acceptance

| Frozen requirement | Proposed CI support and boundary |
| --- | --- |
|25 geometry +36 validation +10 role calls | Preserve all71 through native SQL. Camera/world copies remain canonical wire examples; SDK/browser are separate. |
|18 physical RPC clients,156 calls | Preserve2 harmless batches,2 originals,7 faults,7 restored. Keep contiguous21/50 grouping,222243/216948 literal bytes and262144 physical stream cap. Setup/catalog/clone commands are additional, not hidden in18. |
|Seven named wrong behaviors | Database-local transactional function replacement, exact original anchors and P0001 messages, followed by rollback and restored case. Actual owner/bypass/FORCE RLS prerequisites remain mandatory. |
|Raw rows and int8 | Complete actual JSONL/ordinality before assertions; int8 remains canonical decimal JSON string. PostgREST max_rows1000 cannot substitute for native1001. |
|RLS/ACL | Measure nonowner/nonsuper/non-BYPASS authenticated, member/nonmember/revoked/viewer, anon refusal and intentional service_role path. A green generic census is not this observation. |

## 4. Isolation, DDL and capture

Use the existing withSynthesisProbeDatabase pattern: fresh UUID database,
ownership comment, schema-only copy, marker-checked drop without FORCE. It
already supports committed fixtures visible across sessions. Seed this new
clone once, then use18 serial RPC sessions. Do not commit fixed fixture IDs or
mutated functions into the source suite database, reseed per client, or delete
another suite's rows. Global roles remain shared and unchanged.

A schema copy omits history/seed data and database settings. It is not a second
full426 installation/upgrade or proof of all platform semantics. Before calls,
join source and clone function bodies/owners/ACLs, GIS constraints/policies and
extension bindings. Function426 uses CREATE, so reapplying its file unchanged
would fail; a later reviewed replacement adapter must preserve signature,
owner, grants, settings and executable body except the selected mutation.

Retain the explicit one-session-local capture relation per RPC client. Emit
the complete result in a finished statement before a separate native assertion,
without a second RPC. Capture/setup failures stay outside the subject refusal
boundary. Keep strict complete-footprint/error classification, harmless first,
wrong-reason negatives and restoration. Existing contains-message patterns and
unbounded rollbackSqlConnection buffers are insufficient substitutes.

## 5. Resource and cleanup limits

CI uses listeners, published ports, networked services and an external Docker
daemon. This workflow sets no explicit memory/swap/CPU/tasks/disk cap or job
timeout. It uploads no raw proof artifact. Stop succeeds in the saved log but
retains backup Docker volumes. Nothing establishes private300-second/no-TCP
equivalence or physical storage erasure.

The clone helper has a marker/no-force boundary, but128MiB archive buffering,
missing subprocess deadlines and cleanup exceptions that can mask a primary
failure. The rollback helper's client kill does not prove backend termination.
New-suite custody must preserve primary/secondary failures, bounded complete
streams, actual child/target identities and finally readbacks. No generic
helper hardening or new controller is silently added.

## 6. Bounded disposition

ROOT may authorize the small CI source implementation above as an additional
native tier, followed by independent review and exact CI approval. If the
existing clone/capture lifecycle cannot preserve all156 calls and seven faults,
return that concrete gap; do not weaken the private contract or reduce coverage.
No tests, SQL, consumer, runner, request, grant, dispatch, commit or successor
operation is authorized here. Native viewport, full426 semantics, build,
desktop390/artifacts, practitioner, M1/V1/science and release holds remain.

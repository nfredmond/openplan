# P2 read replay prevents source approval

October 16, 2026. Independent preparation source review of
`0e8bdfd7ffe0bc3cb3339df684570c7413a92c14`. One P2 finding remains. No P1
finding is established. Resolve P2-1 before admitting this harness to runtime.
This report grants no native, bootstrap, browser, hosted or release acceptance.

## P2-1: Failed reads can replay automatically and escape the failure assertion

Location: [native-route.test.ts:68](../2026-10-16-pr330-pending-schema-native-transport/native-route.test.ts#L68),
client construction at lines 76–80, and the success filter at line 216.

`realFetch` records a rejected GET as `failed-no-replay`, but sets
`transportBlocked` only for mutators. The pinned Supabase/PostgREST JS version
2.110.7 enables automatic GET retries. `makeClient` does not disable them.
Consequently a rejected read dispatches again without a new parent admission.
If that second dispatch succeeds, the builder returns success. The success
assertion counts HTTP statuses at least 400, so it misses the first dispatch,
which has a `failure` field and no `status`.

The independent pure specimen loads the installed Supabase client, the packet's
unchanged transport adapter, and the extracted `realFetch` function. It removes
only two TypeScript annotations. Its replacement transport returns in-memory
responses or throws a synthetic connection error. It imports neither Vitest nor
the report route and makes no network call.

The observed results are:

- Baseline and harmless-comment cases each dispatch once and return success.
- A `project_issues` read throws once, then succeeds. It dispatches twice. The
  second request carries `x-retry-count: 1`; the builder returns `error: null`
  and `data: []`. The packet's HTTP-error filter counts zero failures.
- A synthetic HTTP 503 also dispatches twice and returns builder success. Its
  HTTP error remains visible to the route-phase status filter.
- The restored baseline dispatches once. Candidate files remain unchanged.

This violates the requested no-automatic-retry boundary. For a non-project read,
the concealed connection failure also leaves the success checks able to proceed.
Extra project requests would fail the separate exact-count assertion. This
specimen does not claim that a native route or artifact has passed incorrectly.

Before runtime, prevent the installed client from replaying failed dispatches.
Use a supported client/query control or make the observer refuse repeated
dispatch after failure. Preserve the single explicitly classified jurisdiction
fallback. Reject recorded transport failures before admitting later writes and
before accepting results. Add a pure failed-read control with a harmless survivor
and restored baseline. Do not count the intentional schema fallback as an
automatic retry.

The installed primary sources support the reproduction. `SupabaseClient.ts`
lines 395–401 construct PostgREST without a retry override. `PostgrestBuilder.ts`
lines 87–88 and 338–381 enable retries and repeat rejected reads or transient
HTTP responses. `types/common/common.ts` sets three retries and includes 503
and 520. [Evidence](evidence.json) pins these sources and the private specimen.

## Reviewed source and evidence remain bounded

The assigned worktree starts clean on
`t3/review-pr330-pending-schema-native`. It advances locally, fast-forward only,
from `05dd3e8da4a4572437f06e771b0a2477873e681f` to the exact candidate. No fetch,
push, source correction, nested delegation or root-checkout write occurs.
Owned paths consist of this new review directory and private
`/home/nathaniel/.local/state/openplan/pr330-pending-schema-native-independent-20261016`.

The review reads the complete candidate README, report, executable sources,
checks and evidence. It also reads the preceding private recipe, prerequisites,
source bindings, migration manifest, preflight and cached static bootstrap
sources. It reads the prepared fixture SQL, snapshot SQL, preflight SQL,
manifest, disclosed check receipts and three preparation receipt revisions.
It does not read credential/environment files or private incident histories.

Independent inspection matches these pins:

- Application source `607ee0895a79457181eda1d2ebbda1de4f2a4d40`, application tree
  `bed283ab0c937ead65378a2e9d26c177ceee6938`, and all 16 preceding source bindings.
- Baseline `b259d73e56d22d4935ef2789874cf69901786b33`, all 418 migration paths,
  blobs, lengths and SHA-256 values, ending at `20261017000015`.
- All 26 prepared manifest input edges, eight tracked executable-source pins,
  12 retained output pins and six dependency package identities.
- Exact regeneration of the three prepared SQL files, without SQL parsing or
  execution. Private original/candidate route bytes match. No runtime stage or
  admission file exists in the inspected prepared packet.

Historical preparation receipt revisions contain older manifest/code hashes.
They remain historical records. The final tracked evidence and current manifest
match the inspected candidate; the review does not treat earlier revisions as
current runtime evidence.

## Other requested controls are present in source

These observations describe code, not executed database behavior:

- Admission excludes the named protected cluster and OIDs 6056500, 6072103 and
  6087679. It requires a fresh database prefix, loopback listeners, pinned
  images, parent resource authorization and reviewed bootstrap seals. SQL checks
  database name, native OID and system identifier before commands. Actual
  container/listener/mount identity and complete protected-target exclusion
  remain parent attestations.
- Preflight checks the exact 418 version set, absence of jurisdiction_context,
  existing projection columns and selected platform-role constraints. Every
  stage compares complete history and selected role/membership/extension/table
  posture against the parent's canonical hashes. This binds parent-reviewed
  inventory; it does not establish correct bootstrap independently.
- The documented bootstrap requires either the genuine cached platform plus
  all 418 migrations, or separately reviewed data-free 417 metadata/history
  restoration plus migration 15. Neither has executed here. Static migrate.sh
  sequencing, generated SQL and history metadata do not establish a complete
  418 installation. No permissive platform roles or auth helpers are invented.
  Admission refuses declared protected-data copying and a 419/420 downgrade.
- The fixture contains new synthetic actor/workspace/project/report records.
  The actual route and application modules remain the subject. Server client
  construction uses real Supabase clients; `.from`, `.rpc`, queries and response
  bodies pass through the observed PostgREST transport. The disclosed
  replacements are synthetic `auth.getUser`, the artifact object sink, and
  the server-only packaging marker. Auth/session and object Storage acceptance
  remain outside the claim.
- The native spec requires the actual named missing-column error, one exact
  narrowed projection, the same project predicate, removal of only
  jurisdiction_context, and preserved polygon/bounds/cost/site values. It
  checks canonical pending payload/hash, HTML disclosure, native artifact row,
  report update, storage-usage RPC and the actual jurisdiction audit warning.
  Its missing-column predicate permits the documented PostgreSQL/PostgREST
  alternatives. No such native response has been observed in this review.
- Failed mutators and RPCs latch `transportBlocked`, and the spec rejects that
  state even if the route catches an exception. This prevents later dispatch
  after those failures. P2-1 concerns the distinct unlatched read-failure path.
- Controller stages require preceding accepted receipts and refuse existing
  stage directories. Intent, returned process identity, exit and output are
  journaled. The disabled-fallback control requires actual route 500, no
  artifact/object, an intentional expected-200 assertion failure and runner
  exit 1. Import failure, timeout or killed runner cannot establish that kill.
- Private source restoration sits in `finally` and checks exact bytes.
  Permission setup captures the direct authenticated SELECT grant and ACL,
  restores the original grantor and grant option in `finally`, and checks exact
  ACL text. It changes only projects privileges in the admitted new fixture.
  The spec requires error code 42501, not a zero-row RLS result. Inherited/PUBLIC
  SELECT makes the controller refuse. Native ACL behavior remains unproved.
- The harmless stage requires the same native assertions as baseline. The
  restored stage requires equal pending payload with a different generation
  clock. Final checks compare project, ACL, memberships, artifact counts and
  report states. Source presence does not establish successful restoration.

## Checks and remaining limits

The independent pin inspector and retry specimen run serially under the existing
shared compiler flock. Each process has a 1 GiB address-space cap and private
home/temp/cache paths. Node uses jitless mode and a 128 MiB old-space limit.
No application compiler, build, full suite, Vitest route import, SQL, database,
Docker, browser, provider, account, service or network operation runs.

The pin oracle accepts harmless review metadata, rejects changed source bytes
with `source pin mismatch`, and accepts the unchanged source again. The retry
specimen preserves baseline, harmless, injected-failure and restored results.
Its first setup attempt fails because jitless Node disables the WebAssembly
parser required by `stripTypeScriptTypes`. That failure remains recorded and
does not count as a mutation kill. Removing the two explicit annotations allows
the pure specimen to run within the same cap.

The pin checker cannot establish SQL validity or bootstrap correctness. The
retry specimen cannot establish native transport, route behavior or persistence.
Retained preparation checks cannot establish real error bodies, native fallback
mutation kills, ACL restoration or installed-platform correctness. A failed
narrowed-read runtime control remains unproved. Real Auth, real Storage, browser
desktop/390px, raster/PDF, whole-installation recovery, hosted operation,
scientific accuracy and planner/recipient acceptance remain unproved.

Root source 607/application bed remains frozen. The parent's PR330 watch and
420-versus-418 promotion hold remain unchanged. The review does not rerun
whole-product checks, change root coordination or admit any operating stage.

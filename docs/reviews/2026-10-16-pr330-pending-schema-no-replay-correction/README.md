# r2 no-replay correction requires fresh independent review

This is the current parent contract for the corrected harness. The original
`0e8bdfd7ffe0bc3cb3339df684570c7413a92c14` candidate fails independent review
P2-1 in `375b3fe029373ebc7af5a47eaa060ac49db95788`. That result remains unchanged.
This correction is a new source candidate, not runtime admission or acceptance.

The new private root is
`/home/nathaniel/.local/state/openplan/pr330-pending-schema-native-harness-20261016-r2`.
All files use 0600 and directories use 0700. The original private root has no
admission or runtime stage; the before/after inventory binds every file hash,
mode and symlink target. It remains untouched. Do not overwrite its manifest,
receipts, checks or histories to prepare r2.

## The client and observer remain genuine source subjects

`sdk-client.mjs` subclasses installed SupabaseClient 2.110.7. After the genuine
constructor runs, it configures the genuine PostgrestClient with public
`retry:false`. It retains that client's URL, headers, schema, authenticated
fetch and URL-length boundary. SupabaseClient itself does not forward `db.retry`.
The subclass integration uses Supabase's protected `rest` field. This is a
version-pinned construction adapter, not a claim of a portable Supabase option.
Both SDK bundles and relevant constructor/builder sources are sealed. An SDK
change requires renewed review. No `.from`, `.rpc`, builder or DB response is
replaced. Actual native route execution still uses real Supabase/PostgREST.

`transport-observer.mjs` is the exact reusable observer imported by both the
native spec and the pure SDK controls. It records each response and statusless
failure. Every transport throw and every unexpected HTTP failure latches a
failure fence. Subsequent external dispatch, synthetic object sink and accepted
results refuse. In-flight reads also prevent writes until their outcomes exist.
Request or response retry headers refuse. A declared failed request cannot
repeat within its phase. Unexpected failures fence dispatch across phases.
The observer never manufactures a response for the native spec.

The declared exceptions are exact GET project reads, with the fixture ID as the
only predicate and the exact stage/phase projection. An initial 42703/PGRST204
jurisdiction error permits its explicit narrowed route read. The narrow read
must finish before writes or sink output. The disabled fallback, unrelated
column and permission controls instead permit only a declared refusal and
read-only inspection. They fence writes, sink output and successful acceptance.
The predicate, field name, error code/message, status, projection, phase and
stage must match. No other error joins this exception. A failed narrowed read
also latches the fence. Pure controls do not establish its native occurrence.

The POST remains the real pinned route. The disclosed synthetic boundaries
remain `auth.getUser()`, artifact object upload and the server-only packaging
marker. Auth, live Storage, browser and complete installation remain unproved.

## Check execution owns cache paths before importing anything

From the assigned checkout, `run_checks.py prepare|sdk|pure|adapter` takes the
shared compiler flock nonblocking. It gives each invocation its own private
HOME, temp, XDG, npm, Node compile-cache and output paths before starting the
child. Node compile caching is disabled. The child receives a clean environment,
a 1 GiB address-space limit and jitless Node with a 128 MiB old-space limit.
The checks import only installed SDK JavaScript and the exact reusable modules.
They import no Vitest, route, TypeScript parser or compiler. Their supplied
transport produces in-memory responses and exceptions; it opens no network.
Logs and full observations remain private. Receipts expose names and hashes.

The controls require baseline, harmless and restored success with one dispatch;
rejected reads and named 503 errors with one dispatch; rejection of statusless
failures before success; no later write, sink or accepted result; exact declared
fallback/refusal scope; failed narrowed reads; and unsupported retry headers.
Mutation variants are complete modules in owned private directories, with no
extracted-function rewrite or annotation stripping. Each variant restores its
original bytes in `finally` and reruns the original checks. Original source
files remain unchanged during these controls. Mutated bytes and outcomes remain
retained separately.

Enabling SDK retries reaches the observer twice after a rejected read. The
observer prevents a second external transport dispatch. The named constructor
control fails its one-observer-attempt assertion. This is secondary observer
refusal, not an observed independent replay bypass. It does not establish a
native route mutation kill.

## Root supplies new r2 admission after independent review

The existing genuine 418 bootstrap, target exclusion, fixture, SQL, source,
capacity, identity, ACL-restoration and ordered-stage requirements still apply.
Application source remains `607ee0895a79457181eda1d2ebbda1de4f2a4d40`, app tree
`bed283ab0c937ead65378a2e9d26c177ceee6938`; baseline remains b259 with exactly
418 migrations ending at 15. No 419 downgrade or handwritten platform stand-in
is permitted. Root still owns bootstrap, helpers and every native stage.

Use only the new r2 `manifest.json`, fixture/SQL and private root. Its preparation
schema is `openplan.pending-schema-native-preparation.v2`. The parent admission
schema is now `openplan.pending-schema-native-admission.v2`. All existing input
fields and exact resource/target/image checks in the original recipe apply to
the r2 files. Root must provide a fresh accepted `independentReviewCommit`; the
failed r1 review and r1 source commit explicitly refuse. Per-stage authorization
still binds the admission bytes and r2 manifest hash. No admission ships here.

The existing `parent_recipe.sh STAGE ADMISSION_SHA256` now invokes the corrected
controller and r2 root. Its clean environment and private stage caches remain
required. It verifies module, SDK-source and correction-check seals before
operation. It cannot replay an existing stage directory. Root must recreate
only the owned packet/candidate dependency links if the admitted Vitest runner
needs them. Do not write caches into the read-only donor. Use the completed
candidate's [evidence](evidence.json) and manifest seal when handing r2 to the
bootstrap owner. Do not reuse r1 evidence as current approval.

Actual bootstrap, SQL parsing/execution, route imports, native errors, route
mutation kills, artifact persistence and native ACL restoration remain unproved.
Fresh independent review is required before root admits any runtime stage.

# P2-1 is resolved for prepared source; native operation remains unproved

October 16, 2026. This independent round reviews exact correction commit
`1206b4021da5e4d2a6d6710afada340f873492ec`, whose parent is
`375b3fe029373ebc7af5a47eaa060ac49db95788`. No new P1 or P2 finding is
established within this source/pure scope. The corrected preparation source
addresses prior P2-1. This verdict supplies source review evidence, not runtime
admission, native transport acceptance, bootstrap acceptance or release approval.

The original [P2-1 rejection](../2026-10-16-pr330-pending-schema-native-independent/REPORT.md)
remains valid for its original candidate. The
[correction contract](../2026-10-16-pr330-pending-schema-no-replay-correction/README.md)
governs r2. Root still owns all runtime decisions and stages. Complete runtime
admission remains blocked on the official bootstrap's missing sources, as stated
in the assignment. The separate collector owns that work. This review neither
assesses its current collection state nor substitutes admission flags for it.

## The genuine SDK no longer retries the exposed read

The installed SupabaseClient and PostgrestClient are both version 2.110.7.
`sdk-client.mjs` runs the genuine Supabase constructor, then replaces its
protected `rest` member with another genuine PostgrestClient using public
`retry:false`. It preserves the original URL, headers, schema, authenticated
fetch and URL-length limit. Retaining the original fetch also retains its
configured timeout wrapper. Supabase's constructor does not forward `db.retry`.
This integration remains version-specific and source-pinned.

Independent checks import the complete copied client, observer and adapter
modules. They use genuine installed SDK builders with in-memory responses and
exceptions. They import neither Vitest nor the candidate route. Rejected reads
and synthetic 503 responses each make one external dispatch and remain errors.
The rejected-read constructor assertion observes one SDK call to the observer.
Later write attempts reach the fence and cannot dispatch. Sink output and
accepted-result checks also refuse. The statusless trace retains its failure
and fails the explicit completion assertion.

The retry-enabled mutant produces two observer attempts but one external
dispatch. Its second attempt meets the observer's refusal before dispatch.
The constructor check fails its named one-attempt assertion. This demonstrates
a secondary fence, not an independent replay bypass or a native mutation kill.
The 503 and failed-narrow observations also include deliberate later write
attempts in their final observer counters; those attempts are not read retries.

## The fallback exception stays scoped and failures fence acceptance

The observer permits an expected missing-jurisdiction response only for the
literal project GET projection, the sole exact project-ID predicate, the
declared phase/stage, status 400, and the exact 42703 or PGRST204 error message.
It records that response separately from unexpected failures. The explicit
narrowed read removes only `jurisdiction_context`. Writes remain fenced until
that phase's narrowed read succeeds. A failed wide request cannot replay in
its phase. A failed narrowed read latches the unexpected-failure fence.

Disabled-fallback, unrelated-column and permission stages retain their named
refusal paths. Read-only inspection can continue after those declared refusals;
writes, sink output and successful acceptance refuse. Wrong predicate, field,
projection, code, phase, stage or retry header falls outside the exception.
Additional independent cases reject a wrong status, wrong message and duplicate
ID parameter. A narrowed success in another phase cannot clear the pending
route fallback. A sibling read failure also fences a previously pending response.

The native spec imports these same reusable subjects. Its object sink calls
`assertCanWrite`, and its positive and negative result paths call the appropriate
observer checks. Its route error filter includes explicit failures and absent
statuses. The pinned POST performs parallel source reads before the explicit
fallback and uses the service client for later persistence and action audit.
This review finds no missed caller regression in those inspected boundaries.

Synthetic `auth.getUser`, object upload and the empty `server-only` packaging
marker remain disclosed. The real `.from`, `.rpc` and query builders remain
the subjects. Actual report/storage-usage/action-audit SQL remains unexecuted.
The spec's checks for pending payload, hash, geography, cost/site, HTML,
artifacts, report updates and audit output remain source requirements.

## Independent controls detect named faults and restore copied bytes

All checks run serially under the shared compiler flock. Each child receives
private HOME, temporary, XDG, npm and Node-cache paths before startup, a clean
environment and a 1 GiB address-space limit. Node uses jitless mode, 128 MiB
old space and disabled compile caching. No dependency installation or donor
write occurs. Supplied callbacks are synthetic; network calls remain zero.

The copied-source correction checks reproduce 292 SDK observations, including
two harmless survivors and seven faults with named assertion failures:

| Fault | Observed assertion |
| --- | --- |
| Enable SDK retry | SDK must invoke the observer once |
| Remove network latch | Network failure must latch |
| Ignore statusless traces | Statusless trace must fail acceptance |
| Remove request retry-header refusal | Retry request header must refuse |
| Remove response retry-header refusal | Retry response header must refuse |
| Remove project-ID scope | Wrong-project must be unexpected |
| Remove sink fence | Failure must fence the synthetic sink |

Each campaign restores copied bytes in `finally` and reruns the complete pure
checks. Import/setup errors do not count as kills. The dependency-free checks
reproduce 18 admission/generator outcomes, including v1-admission and failed-r1
review refusal. The adapter's harmless comment survives, its disabled prefix
fails the prefix assertion, and restored bytes pass again.

Nine additional pure cases compare genuine constructor requests and cover
`.schema`, `.rpc` GET, HEAD, concurrency and error-scope boundaries. The
constructor comparison preserves URL, headers, schema, timeout signal and
GET/POST RPC requests. A harmless client comment survives all nine cases.
Dropping the client's original headers fails the named constructor-transport
comparison. Both restorations pass. A separate pin oracle accepts harmless
review metadata, rejects changed copied bytes with `source pin mismatch`, and
accepts restored bytes. One initial extra-control invocation refuses the
occupied flock with exit 75 before starting checks. It is not a mutation kill.

## Seals, history and ownership match the reviewed candidate

The assigned branch starts clean at `05dd3e8da4a4572437f06e771b0a2477873e681f`
and advances locally, fast-forward only, to exact 1206. The application tree
matches `bed283ab0c937ead65378a2e9d26c177ceee6938`, from candidate
`607ee0895a79457181eda1d2ebbda1de4f2a4d40`.

Independent inspection matches the r2 manifest SHA-256
`e1d18eaa10189d2dc5f89705626df171977f7faa77949d73e6bd1d7b9bc75724` and:

- Eight private prepared inputs, 10 runtime-code inputs and three correction
  check/seal sources.
- Five SDK source/bundle pins, six dependency package identities, 11 preceding
  private inputs and 16 preceding application source bindings.
- All 418 baseline migration paths, blobs, byte lengths and SHA-256 values at
  `b259d73e56d22d4935ef2789874cf69901786b33`, ending at `20261017000015`.
- Twelve r2 retained evidence pins and the sealed candidate record.
- Twelve historical r1 output pins, eight historical code pins at their original
  candidate, and five prior independent private evidence pins. The prior rejection
  and historical tracked evidence remain unchanged.
- Exact regeneration of all three r2 SQL files. This checks bytes, not SQL validity.

The r1 packet's 36-entry inventory matches
`e849a4f74f27717a2b40d4206cf569e50b88b322fb3a40bf2c17c8f43a330901`.
Before/after inventories confirm both private packets retain their bytes, modes
and symlink targets. Both remain without admission or runtime stages. R2 files
and directories retain 0600 and 0700 permissions. The private candidate route
matches the source anchor. No protected rows, credentials or environment files
are read or copied.

Owned paths are this review directory and new private
`/home/nathaniel/.local/state/openplan/pr330-pending-schema-no-replay-independent-20261016-r2`.
Only copied private path literals relocate check output and fixture reads.
Client, observer and adapter subjects remain byte-identical to 1206 outside
controlled, restored mutations. [Evidence](evidence.json) records private output
hashes and bounded results. The review commits locally without pushing or
changing the root candidate, its watch, or either prepared private packet.

## Source approval does not establish native behavior

Admission still requires a fresh accepted review commit, sealed r2 inputs,
genuine installed 418 bootstrap/history, excluded protected targets, exclusive
fresh identities, capped runtimes and fresh authorization for each ordered
stage. Existing-stage refusal, durable intent/process/output journaling,
source restoration and exact ACL restoration remain present in controller
source. No 419 downgrade or invented platform/history/grants is introduced.

The pin and regeneration checks cannot establish SQL validity, correct bootstrap
or live identities. The pure SDK controls cannot establish actual PostgREST
errors, route imports, native fallback, failed-narrow behavior, persistence or
ACL restoration. No provider/account, SQL, database, Docker, service, browser,
cloud, build, whole-QA, push, merge, release or nested delegation runs. Native
route mutation kills, real Auth/Storage, desktop/390px/PDF, installation recovery,
hosted operation, scientific accuracy and human acceptance remain unproved.

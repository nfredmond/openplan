# R4 scoped approval of Keeper construction-failure custody

October 16, 2026. This independent review finds no new P1 or P2 issue in
`5aa27d3068621de88ec5a35d68ddbae84930484d`. R3-P2-01 is corrected within the
reviewed source and selected inert constructor failures. This is bounded
source/control approval. It grants no operating or native admission.

## The exact correction retains local diagnostics and terminal custody

I read the full preceding independent R3 report and evidence at commit
`32479caa211cf49140d5bbb136568bb10a2ace40`, including the exited-seven replay
and incomplete no-PID record. I read R4's report, README, evidence, source and
seals. R3's original failure remains unchanged. R2's OID and Run timeout
corrections remain source/control evidence; this review does not promote them
to native acceptance.

In R4 `r4_services.py:174–208`, construction failure now reaps an owned child,
including one already observed exited. It drains available stdout and stderr,
closes those pipes and stdin, closes any created selector, flushes/fsyncs/closes
the output destinations, releases the reserved client slot and journals terminal
custody. The bare raise preserves the original exception. No keeper request or
follow-on SQL occurs in this handler.

The terminal event retains PID, observed exit/signal, reaped state,
`startup-failure` classification, `postspawn-setup` or `no-pid` phase, original
error type and both stream hashes. No-PID startup explicitly retains null
PID/exit/signal, reaped false and empty-stream hashes. External request outcome
stays `UNKNOWN`. Replay, backend-cancellation proof and transaction-outcome proof
stay false. `Run.event` retains its file and directory fsync behavior.

After namespace and private-path normalization, the complete controller is
unchanged from R3. AST comparison also finds all service code outside
`Keeper.__init__` unchanged. Ordinary Keeper request/close behavior and
`Run._command` therefore retain their earlier source boundary. Their earlier
successful and lost-ACK controls are retained evidence; I do not rerun them.

The correction does not establish acceptance after cleanup failure, disk
failure, repeated interruption, host loss or SIGKILL. Those exclusions remain
explicit. The presence of a SIGKILL escalation in source is not evidence of a
tested escalation or backend cancellation.

## One independent focused TEST unit reaches terminal exit zero

Root explicitly grants one finite window, at most eight minutes, with one
nonblocking compiler-lock acquisition and one owned TEST unit. I use no donor
and do not rerun the inherited 113-observation campaign. The owned unit is
`openplan-pr330-keeper-r4-independent-20261016-review-01`. It reaches exit zero
and releases the flock; root receives prompt terminal/release notification.
No other unit or lock acquisition runs in this review.

The manager checks actual memory.max 1,073,741,824, memory.swap.max zero,
cpu.max `50000 100000` and pids.max 128 before starting its child. RuntimeMaxSec
is 150, with a 120-second manager deadline. Recorded manager intent-to-terminal
time is 2.715 seconds. Peak memory is 176,930,816 bytes; OOM counters are zero.
The child begins inside Bubblewrap with the host and all old proof/source roots
kernel read-only. Only this new private review root is writable. Network, PID,
IPC and UTS namespaces are unshared. Environment, HOME, temporary and npm-cache
paths are private. Python uses `-B`.

The independent script extracts the exact constructor and the actual controller
event/reserve/release methods through AST. It does not import author controls or
run SQL. It supplies owned inert Python children and named selector faults.
Nine observations remain separate from the author's 135-record campaign:

- A harmless constructor comment survives.
- An already-exited child retains exit seven and both known diagnostics.
- A still-running child retains exit -15 and signal 15 after local termination.
- Failure during the second registration retains diagnostics and closes a
  selector that already holds the first registration.
- A missing owned executable retains explicit absent identity and empty hashes.
- Removing the drain fails `diagnostic lost: stdout`.
- Corrupting the stdout hash fails `hash differs: stdout`.
- Removing the terminal event fails `terminal missing`.
- Fresh restored source reproduces complete custody.

The four ordinary branch checks observe original exception-object identity,
reserved-slot release, destination fsync/closure, known output and matching
hashes, PID/exit/signal/reap agreement, closed pipes and no stdin writes or
request events. Reap and pipe state are recorded before instrument fallback
cleanup. Mutations stay in fresh in-memory namespaces. Finally checks preserve
exact source bytes. The three named faults prove selected custody assertions
can fail; they do not independently mutate every field or every failure mode.

The actual nested `openplan/` direction check exits zero. It retains expired
jurisdiction/capability reviews, review/package-version differences and
intervening-source reminders. No date, queue, product claim or review changes
to clear them. Applicable AGENTS and product direction remain in force.

## Local pins and the failed-campaign boundary match

The author checkout is clean at the exact target before and after inspection.
Application tree remains `bed283ab0c937ead65378a2e9d26c177ceee6938`, from source
`607ee0895a79457181eda1d2ebbda1de4f2a4d40`. The exact 418 baseline remains
`b259d73e56d22d4935ef2789874cf69901786b33`, ending `20261017000015`.
Existing 419/420 fixtures do not substitute for it.

Independent local comparisons match all 18 R4 public seal entries to exact Git,
all 2,554 listed private file hashes/modes, all 1,835 manifest inputs and all 15
packet files. The preceding R3 review's four public entries and 605 listed
private entries also match. All 1,808 R3 inputs remain byte-identical. R4 adds 27
provenance inputs, removes none and changes none. Semantic bindings remain
identical after excluding hash maps and the new round-four provenance field.
This review compares supplied sealed inputs; it does not rerun their derivation.

The author controls-01 receipt remains exit one, with 113 copied observations
plus four completed continuity observations before the missing-PIPE harness
error. The failed adapter starts no new Keeper child. Earlier protocol-owned
inert children did run. The 14-file failed-source snapshot and failure seal
`05306342aa9a4bdc771dd7ccc324581e99a6d22b1007419560df7529fe391fed` remain intact.
This failure is not a mutation kill or a successful campaign.

R4's explicit resume checks the failed seal and snapshot pins. Independent
metadata comparison confirms that only the manager entry, PIPE constant and
continuity-skip wrapper differ across those pinned source files. The continuity
function's AST and runtime correction remain exact. The final record's first
117 observations equal the failed record's completed observations. It executes
18 new observations and totals 135: seven survivors, 73 refusals, 31 named
assertion failures and 24 matches. Ten Keeper faults, harmless/restored cases,
four real constructor branches, the resume-pin fault and direction evidence
retain their stated boundary. The failed campaign remains failed.

The actual author controls-02, prepare-01 and audit-01 receipts each retain exit
zero. Their public receipt objects/hashes match their private receipts and TEST
terminal records. These receipts establish pure preparation, not fixture
operation. No plan, admission, connection, passfile, credential env file or
runtime runs directory exists in the author private root.

## Two review metadata-reader mistakes are preserved separately

The first comparison above checks every one of the 2,554 listed entries by hash
and mode. A later optional comparison of the complete file set fails because
my reader excludes every basename `custody-final.json`, including retained
`inputs/preceding/r3/custody-final.json`. This is a review metadata-reader
failure, unrelated to the completed TEST unit or subject behavior. The initial
snippet, error and incorrect exclusion remain private and sealed.

I stop that comparison and request root disposition. Root explicitly authorizes
only the metadata correction. The corrected reader excludes exactly
`root/'custody-final.json'` and retains the nested manifest. The final set then
matches all 2,554 files; directory/file modes also match. Evidence distinguishes
the first listed-entry comparison from this final set comparison. No subject
bytes/modes change, and no TEST, flock or unit reruns.

The initial clean review commit is
`4b64c76d8d3eb906b1454666c3049355ebc6a243`. A post-commit checksum command
then runs from the repository root, although SHA256SUMS lists report-directory
relative paths. It compares the unrelated root README and cannot open the five
other relative files. This wrong-cwd output is not an actual seal mismatch or
source failure. The earlier report-directory checksum check matched all six
entries. Root authorizes retaining the exact command/raw error, one corrected
report-directory checksum invocation, additive evidence and a docs-only followup
commit. The original clean commit remains history. `reader-errors.json` records
both reader errors and the metadata-only disposition. The private custody
supplement binds the added error record without rewriting the initial manifest.
No subject, TEST, flock, unit or runtime operation follows this correction.

## The custom fixture and operating limits remain unchanged

The packet remains a declared custom psql reference fixture. Auth retains its
actual initialized varchar(255), NOT NULL, primary-key history and owner
requirement, seven exact seeds and all 70 exact string migration versions,
including `00`. Missing history refuses. Conditional 77 requires actual native
success. Storage retains numeric 0..60 order, original SQL/name/hash and
ignore-before-marker behavior, current-prefix/owner/shape checks, advisory keeper,
serial worker and two-client bound. It installs no roles and refreshes no history
hashes. Native 12-hour and external 150-second limits remain distinct.

CLI retains four sourced DDL literals, whole-file history elements,
`SET LOCAL ROLE postgres` and a three-second lock timeout. Official split/trimmed
arrays and four-second setup remain disclosed differences. All consumed SQL,
strict OID/exclusion/identity guards, stage ordering, nonce/expiry/prior-receipt
checks, durable intent and no-replay requirements remain unchanged. Fresh
stopped-image source/mode parity and fresh capacity/absence/exclusion inventory
remain prerequisites for any later root decision. No broad installation-recovery
prerequisite is invented for this fixture.

No native SQL/DB/catalog/socket, Docker, HTTP, provider/account, browser, real
subject CLI/service, build, full suite, installation, hosted action, push, PR,
main merge or release occurs. No nested delegation runs. Local Git and npm's
explicit direction-check command support this review only.

Native parsing/execution/serialization, initialized histories/seeds, installed
roles/settings/grants/ownership, transactions, backend cancellation, actual
client/backend counts and image startup/parity remain unproved. So do binary
parity, independent clean installation, API/report compatibility, usable
workbook/PDF artifacts, browser/desktop/390px journeys, current protected-target
state, recovery, scientific and human acceptance. Root alone may consider a
separately reviewed native admission later. This review authorizes none.

## Custody and ownership

Only this new report directory changes in assigned checkout
`/home/nathaniel/.t3/worktrees/openplan/t3-fd803750`, branch
`t3/pr330-418-keeper-r4-independent-review`, based on clean
`05dd3e8da4a4572437f06e771b0a2477873e681f`. Exact target inspection uses the
read-only author checkout. Private evidence lives at
`/home/nathaniel/.local/state/openplan/pr330-418-keeper-r4-independent-20261016`.
`evidence.json` binds source comparisons, constructor observations, author
receipts, the reader failure/correction and private custody. `SHA256SUMS` seals
the public report, evidence and recipes. No application correction is made.

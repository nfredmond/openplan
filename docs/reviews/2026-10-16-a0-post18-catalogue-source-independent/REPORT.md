# Final source review requests one namespace correction

October 16, 2026. Independent SOURCE/SAVED-EVIDENCE review only.

**Disposition: SOURCE_CHANGES_REQUESTED. One P2 finding. No P1 or P3 findings.**
The saved pure evidence remains usable within its stated limits. This review
grants no operation, native admission, additional window, fixture or RLS authority.

## P2: Resolve the exported definition through the same trusted namespace as its gate

The primary location is the raw `definition_data` expression in
`../2026-10-16-a0-post18-fixture-preparation/runtime/catalogue_policy.py:280`.
The same issue occurs in `FUNCTION_VALUE` at line 215. PRELUDE at line 217
does not establish a trusted `search_path` before readiness or dependent SQL.

The export predicate at line 265 explicitly calls
`pg_catalog.pg_get_functiondef(p.oid)`. Both selected raw-definition payloads
instead call unqualified `pg_get_functiondef(p.oid)`. Under a server-supplied
search path such as `public, pg_catalog`, a same-signature application function
can resolve for the payload while the gate still fingerprints the real built-in.
The gate can therefore accept the retained function, then export different,
unreviewed definition text. The client rejects that text after transmission.
That refusal does not satisfy the amendment's prohibition on unreviewed data
crossing the wire. Other unqualified projection helpers share the unresolved
namespace assumption.

Clearing host/container environment and using psql `-X` does not itself set
server-side namespace resolution. The identity acknowledgement checks no
search-path contract. The retained protected-scope expression also excludes the
owned target database from its database-setting projection. Its matching hash
does not establish that target's helper-resolution order.

**Requested correction:** schema-qualify the built-in definition exporters and
other projection helpers consistently with their gate. Establish a reviewed
namespace contract before the first identity query. Preserve the accepted 027
identity rendering, body/rendered hashes and full configuration oracle when
making that change. Do not broaden the raw export allowlist or expose settings
to diagnose it. Submit the source delta for root disposition before any later
operating proposal or admission.

This is a static source finding with a concrete conditional trigger. I did not
observe a shadow function or unsafe search path on the installed target. I did
not parse SQL, execute a shadow example or run another control. The supplied
process model checks SQL string composition and manufactures response rows; it
does not resolve PostgreSQL helper names. Its recorded successes do not settle
this question. No runtime window is requested by this review.

## Exact identity and ownership

T3 reports this child as `gpt-6.1-sol`, provider instance `codex`, with explicit
`reasoningEffort=high`. Its parent thread is
`1401bb6a-70e4-42eb-a1f1-98045485f8cc`. T3 and local Git agree on reviewer worktree
`/home/nathaniel/.t3/worktrees/openplan/t3-123d0d54`, branch
`t3/a0-post18-catalogue-source-review`, initial clean HEAD
`05dd3e8da4a4572437f06e771b0a2477873e681f`. No nested agents run.

The reviewed subject is `2cbb19d6cb35c56bb9fac2292092d79ae028478f`, with sole parent
`d8b3a4eb9b21bd230ada830586a3785cb2b4e91a`. The original author checkout is
`/home/nathaniel/.t3/worktrees/openplan/t3-b88cf8ee`, branch
`t3/a0-migration-history-literal-correction`. It is clean at that subject.
The subject adds exactly 22 files in its new fixture-preparation directory.
All 22 current byte sequences equal their exact subject Git blobs.

Reviewer writes are confined to this new public directory and
`/home/nathaniel/.local/state/openplan/a0-post18-catalogue-source-independent-20261016`.
The reviewer does not join, edit or operate the author checkout. The review
checkpoint, if recorded, contains only new review documents. No push, PR, main
merge or release belongs to this review.

## Retained authority and amendments otherwise hold

The full 9,491-byte REPORT and 8,974-byte VALIDATION are read. Their SHA256 values
are `6dc8664796f57822879da01eb48822bfafab39da16ea4d7b7cd8eb101f9bbbfa` and
`328b2aa5482b349e2910838b2f41066386c8e63e6e47e640372141087f76178c`.
The seven original designs, additive SOURCE_DISPOSITION, CONTROL_PLAN,
PARENT_RECIPE, PREPARATION_STATUS, closure ledger, three consumers and four pure
files are read. The seven frozen private copies match their public counterparts.
Historical preparation statements remain snapshots. The later REPORT and
VALIDATION supply the execution status; they do not rewrite those snapshots.

Selected file comparisons independently establish the following boundaries:

- Accepted map `5cbab573022aacd137848e6149bd2804a4e44fa1ad3ee3eba1b7f2d1d27411e8`
  equals parsed raw025 `2298b93c21f645780879875df6fd2d9a089e0465afba61b1500163794ffa0ffc`
  recursively with scalar types preserved. It has 383 labels, 376 ordinary
  count/digest records, six sequence states and the sequence census. Provenance
  still names the original actual025 request. Root audit remains external at
  `9cf510784a241c47c744686a5d0833d3d5ba4f8c2ad435ff5b64cb7147a74cfc`.
- History has 421 rows, latest18 and digest `06aeada820d5094f986d8989f160a2bc`.
  The exact18 record contains one one-dimensional statement, bounds 1 and 1.
  Its text and UTF8 hex both equal the original 9,284 source bytes, SHA256
  `655e625878b3e62f332a7f17d6e126879813cc2bf881ca745593978d8eed6559`.
  Prior420 digest remains `58ef7ba010a9522c0026d22a20a4fe9b`.
- Both 027 body/rendered hashes and full configurations match the closure
  ledger's independent retained oracles. The protected-original-expression
  stdout, removing exactly one terminal LF, hashes to
  `450162489323f8e76e68614e7411001098892984e38d265ae6f2ed2e03bc7371`.
- The proposed three captures each compare the retained full map, history,
  exact18, full027 and scope. History receives no exception. The SELECT-only
  map preserves the original request025 count/digest, `ONLY`, sequence-state
  and census expressions without its temporary-table implementation.
- Current inventory requires positive non-Boolean OIDs, exact labels and
  cardinality, six S kinds and 376 r/p kinds. Complete before/catalogue/after
  inventories compare. These checks supply no historical ordinary kind/OID
  authority. Prior physical equivalence stays UNPROVED; identical recreation
  can evade a row map.
- Apart from the namespace defect above, the function amendment uses two fixed
  accepted signatures, server-side body/rendered/full-proconfig gates and
  client exact-data checks. Unknown/drifted rows carry metadata/fingerprints
  and NULL definition_data. Aggregate/opaque projection is guarded. No raw
  role/database/global settings export or captured-definition execution is
  authored. The reviewed search_path tuple is definition data only.
- Completion hardcodes sourceClosureComplete=false and fixtureLaunchable=false,
  with unresolved current function OIDs explicit. pg_depend is not treated as
  complete PL/pgSQL/dynamic closure. No seed or RLS selector exists.

Source binding remains f8a571bb0a18b8b6501870acb5ef1e760d487e1c, app tree
d577a9cd955018b3253f42b3d9af2a96a9a10b53 and connector tree
228ce912b1cf63dba408445422dc6e2b690d91f4, with the retained 421-migration manifest.
Eight selected source migration Git blobs match the ledger. I do not repeat the
full 1,126-file source scan. Root billing app2b/423 remains a distinct binding.
The fixed target stays openplan_a0_limit_c730358675ac8bb47ac15fdd,
OID6227945, SYS7683856985084612646. No current target observation occurs here.

Original actual18, map17 and R6 executions retain external identity. Failed
R5/R3 stay fenced. No new baseline, provider/API credential, currentAuth, signed
JWT or generated workspace authority is invented. Eleven future effects remain
conditional across auth2/workspace3/member3/project1/connection1/turn1; generated
Auth-trigger workspace effects still require later actual custody.

## Saved pure evidence supports its bounded claims

I read root's final-source-root-readback.json and actual-pure-result-root-readback.json.
The former matches all 22 subject files. The latter equals the actual saved
outer exit, terminal, controls results, final checks and manager stream.
Every saved step stream hashes to its step receipt. There is one saved granted
pure outer invocation, exit0 in 17.195958410040475 seconds, with four exit0 steps.
This review neither repeats it nor establishes an independent process history.

The source and saved results agree on 48 core cases: harmless survivor1,
baseline1, unknown metadata case1, fault refusals26 and exact named guard kills19.
The exact reader accepts an AssertionError only with the complete expected name;
six reader controls distinguish wrong suffixes and generic exception types.
Final checks retain the resource survivor and named resource-guard kill.
All three current private runtime byte sequences and mode0600 match their final
restoration descriptors and reviewed public source bytes.

Chosen direct receipts independently retain 65 stdout bytes observed, 64 saved,
and UNKNOWN_NO_REPLAY; one stderr byte refuses despite supplied exit0; and the
unknown-terminal receipt retains TimeoutError with no returncode. These are real
private journal files from an inert process/readiness model using real OS FDs.
They do not prove native 8MiB exhaustion, backend death or PostgreSQL execution.

Saved TEST-unit evidence records 512MiB, zero swap, CPU50, Tasks64, the distinct
network namespace and three named EROFS probes. Manager stream invocation is
9eb9dd1f029948b9a91f6a7d6c60aca1, reported service17.173s, CPU3.492s,
rounded memory peak141.5M and swap0B. That real unit is the PURE test unit.
Catalogue manager, Docker, find and psql surfaces within the controls are inert.
No native operation is inferred from those supplied identities.

The saved direction step exits0 and retains expiry, package-version and
intervening-change reminders. I do not rerun direction or amend its records.

## Custody scope and remaining holds

CHECKPOINT_PINS SHA256 is
`eb83f662b67374998ee0fa21719a5b7c75ae92f909abf241153e9993f157373a`.
The author's sealed-package-pins SHA256 is
`43db522a2a73542a03a9502679ec8d04f975ac14605d629d508348c865ce406b`;
private-manifest SHA256 is
`0923c4697c64282ca26c19724ccccdde1e898528e31e0066145447ff9dd0cb04`.
The manifest records 2,361 private files, with four additive custody files outside
that original file list. I read its descriptors and verify selected files,
rather than recalculate the entire corpus or claim a fresh completeness census.

The review retains 162 selected file records, 158 with applicable pin comparisons,
with no mismatch in those fields. The 19 prepared source files match their pins;
the manifest records 252 prepared inputs. This is not a fresh check of all 252,
all old audit inputs, all source files or all historical campaigns. Private
readbacks preserve the selected paths, bytes, modes, ownership and hashes.
Both actual catalogue-admission and catalogue-attempt paths remain absent.

Transport source proposes exactly one owned manager-self read before Docker,
one fixed root-find absence query, three acknowledged read-only repeatable-read
captures and final inspect. It binds entry PID/UID/invocation/kernel cgroup and
resource limits to stored manager custody. It clears environments, uses fixed
Unix5432/-w/-X and absent credential paths, durably records dependent intent
before sending on the same pipe, and fences unknown/overflow states without
replay, kill, repair or cleanup fallback. This source inspection supplies no
native admission or installed manager/backend acceptance.

PostgreSQL parsing, conditional wire semantics and helper resolution remain
unproved. Installed structure, policy, trigger, privilege, role, default ACL,
unique predicates, type/domain/operator/collation and opaque/version source
dispositions remain future root work. PL/pgSQL and dynamic references need
source review beyond pg_depend. Initial source sequence log_cnt/is_called,
prior physical identity and concurrent identical recreation remain unproved.
SQL resource use inside the database does not become bounded by the controller's
memory cap merely because the pure TEST unit has that cap.

Full V1, geographic/jurisdiction coverage, independent science, installation,
provider, practitioner/public, Auth/RLS, hosted and browser acceptance stay open.
Source607, demo3000, canonical3, eight helpers and old frozen proofs receive no
edits or operation in this review. This statement describes reviewer actions,
not a new exhaustive integrity scan of those materials.

The reviewer executes only file/Git/JSON/hash/metadata readers and new review
document writes. No subject import, compile, test, dependency, direction,
compiler/lock, manager, Docker, SQL, socket/HTTP/Auth, helper, provider, browser,
diagnostic, admission, window or publication action runs. Reader mistakes remain
in the new private reader-errors.txt; none is a mutation kill or subject failure.

Root should first resolve the P2 source finding. A fresh actual operation
proposal follows final source approval, then separate operating review and exact
admission. PARENT_RECIPE alone grants none of those steps.

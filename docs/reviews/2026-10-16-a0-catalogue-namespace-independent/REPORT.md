# Final source review accepts the separate namespace correction

October 16, 2026. New independent final SOURCE and saved-evidence review.

**Disposition: SOURCE_ACCEPTED_FOR_SEPARATE_OPERATION_PROPOSAL. No remaining
P1 or P2 source finding is identified in exact
d6b006aac19d02d0fc699e1debb40e1be940a5f6.** The original conditional P2 is
corrected at this source tier. This disposition grants no native catalogue,
fixture, RLS, provider, helper, diagnostic, admission or successor operation.
The original 2cbb packet remains historical changes-requested source. This new
packet does not convert that old packet into approved operating code.

## The reviewer has a separate assigned checkout

Live T3 thread_read reports reviewer worktree
`/home/nathaniel/.t3/worktrees/openplan/t3-0c762d2c`, branch
`t3/a0-catalogue-namespace-independent-review`, provider `codex`, model
`gpt-6.1-sol`, and relationship `subagent`. The current harness and assignment
specify high reasoning. The thread API does not separately return effort.
Parent thread is `1401bb6a-70e4-42eb-a1f1-98045485f8cc`. The exact child thread ID
is retained in the new private assignment.json. No nested agents run.

Local Git agrees with that assignment. Initial reviewer HEAD is clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f`. The author worktree is distinct:
`/home/nathaniel/.t3/worktrees/openplan/t3-b88cf8ee`, branch
`t3/a0-migration-history-literal-correction`. It is clean at exact subject
`d6b006aac19d02d0fc699e1debb40e1be940a5f6`, whose sole parent is
`2cbb19d6cb35c56bb9fac2292092d79ae028478f`.

The subject adds exactly 15 files, all under
`docs/reviews/2026-10-16-a0-post18-catalogue-namespace-correction`.
Each current author file equals its subject Git blob. The 22 original public
packet files equal their exact parent blobs. No outside author edits appear.

Reviewer writes stay in this new public review directory and
`/home/nathaniel/.local/state/openplan/a0-catalogue-namespace-independent-20261016`.
The local review commit contains review documents only. There is no author
checkout edit, push, PR, root-app integration, main update or release.

## The original P2 has a concrete source correction

The full original independent REPORT is read first. It is 13,345 bytes, SHA256
`466530e2f7e8244f9864256986635bdac4c41cf880e9f3e53ee7e50d011b57ac`, in
reviewer commit `d2f98194f9373ed232b2235f442919dadabb31f5`. Its finding is
conditional: an explicitly trusted definition gate and bare payload exporters
could resolve different functions under a supplied public-first namespace.
Client refusal after receiving the wrong payload would not meet no-wire intent.
It does not allege an installed shadow or an observed incident. I agree with
that distinction. No disagreement with the original source finding remains.

I read the full correction REPORT, VALIDATION, EVIDENCE_PINS, SOURCE_DELTA,
runtime.delta.patch, CONTROL_PLAN and PARENT_RECIPE, all three runtime consumers,
and all four pure files. The patch equals an independently regenerated complete
text diff of the two changed consumers. Transport is byte-identical to the
original. Source review supports these specific changes:

- `catalogue_policy.py:217` starts the owned repeatable-read, read-only
  transaction, then places `SET LOCAL search_path TO pg_catalog, public,
  pg_temp;` on a fresh physical line before the first identity SELECT.
- `catalogue_policy.py:216` returns only Boolean `namespaceReady`. Its internal
  comparison checks exact path text and the effective pg_catalog/public prefix.
  The comparisons use explicit pg_catalog equality operators and a qualified
  name-array type. It does not export the caller's setting text.
- `catalogue_policy.py:159` requires actual Boolean true through the existing
  type-sensitive equality helper. False, missing or differently typed values
  cannot satisfy this identity contract.
- `catalogue.py:154` uses that identity callback for each of three captures.
  `catalogue_transport.py:137` invokes it before journaling and sending dependent
  SQL. Only the initial prelude reaches that process before acknowledgement.
  The dependent intent records the acknowledged backend PID before input is
  scheduled on the same process pipe. The source constructs this order for
  each owned session, rather than borrowing an acknowledgement from another.
- Both raw exporters now use `pg_catalog.pg_get_functiondef(p.oid)`, at
  `catalogue_policy.py:215` and `:280`. Their gate at `:265` uses that same
  qualified formatter. Result, owner, JSON, hash, encoding, resolver,
  privilege and structural metadata helpers are qualified consistently.
- Built-in casts throughout these queries use pg_catalog. The nine bare UUID
  cast source sites in the absence builder are corrected. Fixed function
  identities name public explicitly; the validator's composite argument names
  `public.assistant_provider_turns`. CTE names, SQL constructs and qualified
  table names remain distinct from helper calls.

These changes remove the original gate/exporter namespace mismatch from the
authored source. The accepted path also places built-ins first. The source
retains ordinary operators under that path and qualified operand types; it
does not claim a complete installed operator/type audit.

Root's source-only disposition is read and matches SHA256
`71541f98475e1cdaba0d34cc6065acc7430f4de175d60f56f689925b2f3bc383`.
It accepts this explicit new namespace, while refusing to infer the original
caller path. The original request027 input neither sets nor captures that path.
Function-local proconfig is a different fact. Public visibility deliberately
preserves the opportunity for the retained unqualified function/type rendering.
It establishes no old caller setting and no native rendering parity.

## No-wire construction retains the original refusal oracles

`definition_predicate` still builds exactly two reviewed signature rules. It
resolves source constants, compares original UTF8 body SHA, trusted rendered
definition SHA and full proconfig, and guards applicable function kinds.
`functions_sql` keeps the full raw027 value behind that predicate. A mismatch
selects metadata and fingerprints instead. `function_projection` separately
returns NULL definition_data for unreviewed functions. Neither path turns a
new rendered hash into the accepted hash or broadens the raw allowlist.

The original identities, raw numeric ACL representation, owner, security mode,
language, volatility, result, body, definition and full config remain in the
accepted definitions data. The complete dictionary comparison at
`catalogue.py:137` remains active. If trusted rendering or identity text changes,
the source selects metadata or produces a mismatching identity and refuses the
old full027 oracle. There is no normalization, diagnostic shadow creation,
fresh baseline adoption or execution of captured definition strings.

Selected direct file comparisons recover these original definition pins:

| Original identity | Body SHA256 | Rendered SHA256 |
| --- | --- | --- |
| finish_assistant_provider_turn(uuid,uuid,uuid,uuid,text,jsonb,jsonb,text) | e0f1992e485ca02d5286540753afb198f3ba553e80cb54a1af83ad9f2a08665a | b09b774ac812461860f1cdf6a4896095268dcb72f52f45226028364629db6fb7 |
| valid_assistant_native_limit_receipt(jsonb,assistant_provider_turns) | afe949d2133d35bd14c05b3e7e681ad0ded222c07ac96415374c4c1ac0ef6b28 | a78fe9040339c7435e8b238d05799d571b9b3faf8b46afa30374b1a8437fa5b0 |

Both retained configs equal `["search_path=pg_catalog, public, pg_temp"]`.
Both owners are postgres and languages plpgsql. Finish is definer/volatile,
returning jsonb; validator is invoker/immutable, returning boolean. Both ACL
arrays retain grantor strings `16384`, grantee strings `16384` and `16445`,
EXECUTE, and grantable false. These are saved actual027 facts. They are not a
new current installed observation or an explanation of those historical OIDs.

The protected query changes text to qualify its existing helpers, relations and
casts. The original expected result remains
`450162489323f8e76e68614e7411001098892984e38d265ae6f2ed2e03bc7371`.
It equals original request011 stdout with exactly one terminal LF removed.
The new query-text hash is
`9e48b2c25b85c313681d3e93df470a9e7840f2b7bcf931686a714595a2d4eb23`.
That text pin does not replace the result oracle. The inner target exclusion
and other original scope semantics remain unchanged.

This is source reasoning about the authored conditional projections and their
helpers. It is not PostgreSQL parser, planner, evaluator, scanner, deparser or
wire acceptance. The inert resolver cannot supply those proofs. No further
execution is useful or necessary for this final source disposition.

## The graph remains an observation proposal with incomplete closure

The CTEs start at six fixed relations, follow referenced relations, collect
trigger/default/constraint/policy/rewrite roots, follow recorded function
dependencies, and resolve auth.uid/auth.jwt names as metadata. Resolving a
regprocedure here is distinct from invoking the named application function.
The two raw function identities are fixed source constants. Discovered bodies
and definition strings never become SQL input. Metadata projections use trusted
catalogue formatters, not the returned function definitions as executable text.

The source type section observes column and return type identities and selected
type fields. It does not close every domain, array, composite, operator,
collation, cast, type I/O or opaque extension edge. PL/pgSQL body calls and
dynamic SQL can escape pg_depend. Generic row-to-JSON conversion is also not
a proof that every installed type conversion or implicit execution path has
been reviewed. No such installed graph is discovered by this source review.
This is a disclosed limit of the held catalogue proposal, not a new installed
shadow allegation or a reason to invent a stronger source blocker.

The original closure ledger keeps those unresolved categories explicit.
Both `validate_catalogue` and the capture completion record unconditionally
retain `sourceClosureComplete=false` and `fixtureLaunchable=false`. Current
unreviewed function OIDs remain unresolved. Installed roles, privileges,
default ACLs, unique predicates, trigger effects, claims and session behavior
still need separate actual evidence and root disposition. A capture exit0
cannot close them or permit fixture launch.

## Historical authority stays separate from the reviewer checkout

Source binding remains `f8a571bb0a18b8b6501870acb5ef1e760d487e1c`, app tree
`d577a9cd955018b3253f42b3d9af2a96a9a10b53`, connector tree
`228ce912b1cf63dba408445422dc6e2b690d91f4`, and the original 421-migration
manifest. Eight selected fixed-source migration Git blobs match the original
ledger. SQL18's exact Git source is read as text, never executed.
The reviewer checkout and root's latest app are not replacement authorities.

The target remains `openplan_a0_limit_c730358675ac8bb47ac15fdd`, OID `6227945`,
system identifier `7683856985084612646`. Selected retained evidence shows:

- Root audit SHA256 remains
  `9cf510784a241c47c744686a5d0833d3d5ba4f8c2ad435ff5b64cb7147a74cfc`.
- Derived full-map SHA256 is
  `5cbab573022aacd137848e6149bd2804a4e44fa1ad3ee3eba1b7f2d1d27411e8`.
  Raw025 SHA256 is
  `2298b93c21f645780879875df6fd2d9a089e0465afba61b1500163794ffa0ffc`.
  The parsed values match recursively with scalar types preserved. They contain
  383 labels, 376 ordinary count/digest records and six sequence records plus
  the sequence census.
- History retains count421, latest18 and digest
  `06aeada820d5094f986d8989f160a2bc`. Exact18 retains one statement, dimensions1,
  bounds1/1 and 9,284 bytes. Its text and decoded hex equal the retained source
  bytes, SHA256
  `655e625878b3e62f332a7f17d6e126879813cc2bf881ca745593978d8eed6559`.
- Before, catalogue and after still compare full map, full421 history,
  exact18, full027 and original scope. Current382 inventory retains positive
  non-Boolean OIDs, exact labels, six S kinds and 376 ordinary r/p kinds.
  Complete current inventories compare across all three captures.

Those checks preserve original R6/map17/actual18 as external executions.
They establish no historical ordinary kind/OID equivalence. Identical recreation
can evade the row map. Initial source sequence log_cnt/is_called equivalence
remains unproved. Failed R5/R3 remain fenced. Source607, demo3000, the eight
helpers and frozen old proofs receive no reviewer edits or operation. This is
an action boundary, not a fresh exhaustive scan of every protected resource.

## Saved controls support construction claims within their stated tier

The reviewed author REPORT is 9,271 bytes, SHA256
`2f4ec23b89fd9b3a570714e3567ce652d5d744488be140ac5e339f85f5493f6f`.
VALIDATION is 3,781 bytes, SHA256
`4c9dc6d3324a84c043c5339be65dc6b5f0a0a00e07999bdf26bf80e2cff864e7`.
EVIDENCE_PINS is 7,766 bytes, SHA256
`1fe0d92410cb34f227a91a11dec78862c674ef3d7dcee11b284de0f6fa64d6aa`.

The saved grant SHA256 is
`a7784f4292bf027883469836f389027c16b92ea7143ee224c2d126c8cab754d7`.
It binds request
`59e8d06dd20533de8bd5914b0268cf8bd2f7159925135e34870d9f75f39dab9b`
and prepared manifest
`521b373bec2a31e3dc03a6acc1aa4231990d7b1672a6b1f05439b910c1043a01`.
The saved outer exit is0 in 6.42867569194641 seconds. Its four saved serial step
receipts return0, and each actual stream matches its step receipt. The saved
direction stderr retains existing expiry/version/intervening-change reminders.
This reviewer does not rerun direction or any step.

Saved unit is `openplan-a0-post18-catalogue-namespace-TEST-01-20261016`, invocation
`13b36fe4edc4440086df10be9a0bdcbc`. Its manager stream reports service6.386s,
CPU1.614s, peak133.7M and swap0B. Resource receipt records512MiB, swap0,
CPU50 and Tasks64; the outer argv retains180s. The saved context records an
unshared network, 17 named read-only roots, three EROFS probes, one nonblocking
exclusive acquisition and the /dev/null-only final device bind. These concern
the inert TEST unit. They do not bound a separate database's memory use or
establish a native catalogue manager/session.

The actual new controller, policy and transport are the control subjects.
Popen, readiness and selected identities are supplied. OS pipes, FD writes,
reads and journal files are real. The supplied catalogue has synthetic OIDs
and sparse graph sections, so its acceptance cannot establish installed truth
or graph completeness. Its resolver is counterfactual string logic.

Saved results preserve one harmless source survivor, baseline acceptance,
false-ACK refusal and nine exact named kills. The two exporter kills are
`namespace-exporter-full027` and `namespace-exporter-catalogue`. Helper and
envelope mutants fail `namespace-projection-helper`; the UUID mutant fails
`namespace-built-in-cast`. Omission, order, physical line and ACK-removal
mutants fail their corresponding exact namespace assertions. Six reader
controls distinguish an exact AssertionError from a suffix or generic error.
Resource controls preserve a harmless survivor and
`AssertionError:namespace-resource-refusal` kill. All three private runtime
files currently match their restored bytes, mode0600 and UID/GID1000.

The sampled false-ACK request retains 410 stdout bytes, a ValueError terminal
and UNKNOWN_NO_REPLAY. Its directory has neither dependent.sql nor dependent
intent. Sampled exporter mutants retain AssertionError UNKNOWN_NO_REPLAY
terminals after only their supplied identity stdout. These samples support
the inert construction/refusal account, not native no-wire acceptance. The
author's aggregate66 terminals,57 terminal and9 intentional UNKNOWN_NO_REPLAY,
remain a saved campaign claim; I do not replay or freshly hash all66 journals.
Old48/19 evidence remains historical and unchanged through selected bindings.

Two author metadata errors remain visible: the nine-versus-10 UUID count
mistake and directory-fd fdopen/fsync error. Their receipts and initial manifest
remain pinned. Neither is described as a runtime retry or a mutation kill.

## Finite custody comparisons bound this review

The private custody manifest is161,303 bytes, SHA256
`bbea0faea7d5569c93e1a85af7bd1a6242ea3fa9caeec5a559619d8f5420b811`.
It describes665 pre-tail private files and14 public files before EVIDENCE_PINS.
The additive local-commit/checkpoint-source records bind all15 public files to
the exact subject. Their descriptors match selected actual files.

Reviewer before.json and after.json contain116 distinct file records and182
applicable comparisons, with zero mismatches. All selected byte/mode/UID/GID
records and comparison results are unchanged between those reads. This covers
all15 subject blobs, all22 parent packet blobs, the12 prepared source pins,
all43 selected inherited evidence pins, selected new receipts, old oracles and
the restored runtime. The supplement adds nine selected journal-file pins and
eight fixed-source Git blobs, with no mismatch and unchanged before/after
results. The seven public frozen designs are included in the parent blob set.

This is not a fresh census of all665 new private artifacts, all295 prepared
pins, the old2365 private tree, all1126 source files, all421 migration bytes,
or an old campaign replay. Full descriptor manifests are read, but only the
stated finite files are rehashed. The two new native catalogue admission and
attempt paths are absent at the source-review observations.

Controller SHA256 is
`25f9f298af04459374ecd5d58060387b54569d360c9462a23fc736c7c902414e`;
policy SHA256 is
`7f7dc11e84cdc29d32a45ecf7086439dff45c2a0efdafa924fee193b08218fde`;
unchanged transport SHA256 is
`5eda399672d026f31bcb5ca7d6178676b1b6e8940b5f538409e043a7e4c8fe0a`.
Public EVIDENCE_PINS links these source and evidence descriptors and the
reviewer's finite private readbacks.

Reviewer operations are file/Git/JSON/hash/metadata reads and new review writes.
No subject import, compile, test, dependency, direction, flock, manager, Docker,
SQL, native command, socket/HTTP/Auth, provider, helper, browser, diagnostic or
admission runs. Reader errors are retained privately: an initially missing
threadId argument and oversized combined output, corrected through bounded
reads. They do not constitute subject failures. No test or product guard is
written or changed by this reviewer.

Full V1, geographic/jurisdiction coverage, independent science, installed CLI,
practitioner/public, hosted and browser acceptance retain their separate limits.
The next possible step belongs to root: a concrete operation proposal, separate
operation review and exact admission. This source review authorizes none of it.

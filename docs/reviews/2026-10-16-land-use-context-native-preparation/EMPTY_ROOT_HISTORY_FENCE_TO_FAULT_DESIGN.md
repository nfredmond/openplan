# Keep raw custody and history classification as separate results

October 16, 2026. Design and mapping only, before consumer/control authoring.
The original author stays on `t3-532d34c8`, GPT-6.1 Sol/high, branch
`t3/land-use-context-geography-correction`, commit
`cd9f210ce50a38125fac9b42a2a9d28ca0eeed45`, app
`88ba8fdeec9326b2f2253ddbe9e49c67a8269ee8`. No source movement or nested
agent occurs. Only this new public packet and private `history-fence-design-r1/`
receive writes. The accepted contract9392d4ea and all old custody remain frozen.

## A missing oracle must not produce a green assessment

The actual table columns and exact script framing are still unknown. No
supplied example, source expectation or previous migration source fills those
fields. The four omitted TOC identities also remain unknown.

Use three separate fields in a future result: raw process/custody completion,
envelope classification, and history-content assessment. Recommend this exact
non-green terminal contract for ROOT's disposition, not operation now:

| Condition | Recorded outcome | Proposed assessment exit |
| --- | --- | ---: |
| Tool/custody failure | Actual failure and partial raw evidence; no classification. | 1 |
| Tool returns0 and custody completes, but column/frame oracle is absent | `rawCaptureRecorded=true`, `accepted=false`, envelope `UNASSESSED`, history `UNASSESSED`. | 2 |
| Reviewed oracle exists and an envelope fence refuses | Raw evidence retained, envelope `REFUSED`, history `UNASSESSED`. | 1 |
| Every reviewed envelope fence accepts | Envelope `ELIGIBLE`, history `UNASSESSED`; no compatibility or row acceptance. | 0, for that declared envelope tier only |

Thus zero tool exit would not establish accepted capture/classification. An
expected absent-oracle outcome would remain assessment2, not a tool failure,
successful classification or permission to repeat extraction. ROOT must dispose
this terminal convention before any future operational proposal. No window is
requested here.

## Use three small comparisons, without a SQL parser

The proposed implementation has selection validation, literal argv validation
and envelope assessment. They accept explicit byte inputs and authority data.
They do not open an archive, launch tools, execute SQL or decode history.
A later capture wrapper owns transport, custody and existing confinement.

Selection must match these original saved TOC lines, in this order, with one
LF after each line and no other bytes:

```text
645; 1259 6078981 TABLE supabase_migrations schema_migrations postgres
13880; 0 6078981 TABLE DATA supabase_migrations schema_migrations postgres
```

Length is146 bytes. SHA-256 is
`1d734465ad89f4d6cbdac4392bef29d748ae2e2e71c004440496869a131c52ab`.
Require saved TOC SHA802b17ac, exact occurrence/identity at each selected ID,
both original full lines, order, length and payload hash as one closed selection
contract. Other schemas, constraint10750, extra lines and duplicate IDs refuse.
The previous primary-source contract establishes why numeric tool selection
alone does not validate the line tails. No actual selection file is created.

FENCE_MAPPING.json holds the inert exact argv, including the accepted loader,
`--inhibit-cache`, library path, copied tool, one fixed future RO list path,
`--file=-`, `--restrict-key=OpenPlanM1HistoryInspection20261016` and the selected
archive. Equality means the entire argv tuple. No appended options, second
command or caller-controlled path is permitted. The named future list path is
a design literal; it is absent and has no operating admission.

Envelope assessment first requires a complete reviewed oracle. Missing either
column shape or frame literals raises the proposed exact class
`HistoryUnassessed(RuntimeError)` with message `history-oracle-absent`. Record
missing fields separately in canonical order, not in a variable error message.
Do not dereference missing templates or substitute defaults. A malformed,
wrong-scope or wrong-authority oracle raises `HistoryRefusal(RuntimeError)`,
message `history-oracle-contract`.

A complete production oracle must bind ROOT's review receipt, actual captured
artifact identity, source/tool/archive/selection pins, exact table/COPY columns,
and complete literal byte templates. Today that oracle is absent. Source code
describing possible output does not provide it. A future ROOT source-data review
of retained output would need separate authorization before such an oracle is
accepted. Do not learn or approve it automatically from the input being tested.
An authority tag alone is insufficient. Production requires the separately
accepted ROOT review/approval pin and its exact oracle hash; changing a JSON
label cannot confer authority.

The proposed envelope uses fixed literal byte spans: prelude/bridge, table
definition plus owner statement, COPY header, opaque data body, and terminator
plus suffix. Reviewed templates supply the fixed spans and their lengths.
Locate the COPY end only with its reviewed line-boundary terminator; require
the exact remainder through completion and unrestrict, then EOF. No semicolon
splitting, SQL token evaluator, keyword allowlist or flexible formatting repair.
If the actual representation cannot fit this narrow model, refuse classification
and return the concrete source gap to ROOT.

The prelude/bridge oracle must explicitly contain reviewed encoding, standard
strings and search-path literals. Proposed eligibility requires encoding UTF8
and standard strings on; both are requirements, not archive observations.
The search-path command/value is currently absent and has no default. The
opening key, allowed session statements, comments, tablespace/access-method
statements if present, and bridge text must match the reviewed bytes exactly.
No arbitrary SET/SELECT is accepted. The body remains opaque bytes, including
its character, COPY escape, array, null and element semantics. No COPY/history
text decoder is added by this design.

## Eight fences have eight specific wrong-behavior controls

These are proposed classes/messages, not implemented or observed results.
The predicates below are closed comparisons. A bypass removes only its named
comparison, never the input, hash/stat implementation or another guard.

| Fence | Exact intact class/message | One supplied invalid input and intended disabled-fence behavior |
| --- | --- | --- |
| selection | `HistoryRefusal: history-selection-contract` | Change only the same-length owner tail in a valid146-byte supplied selection, keeping numeric IDs. Bypass the complete selection comparison and it returns eligible. |
| argv | `HistoryRefusal: history-argv-contract` | Change one character of the argv restrict key. Bypass exact tuple comparison and it returns eligible without launching anything. |
| oracle-presence | `HistoryUnassessed: history-oracle-absent` | Supply no frame/column oracle. Replace only this refusal branch with the deliberately wrong eligible return. Do not fall through to a KeyError or invented template. |
| oracle-authority | `HistoryRefusal: history-oracle-contract` | Pass an otherwise complete, matching supplied-fixture oracle to the production-authority entry. Bypass only the oracle contract and it wrongly becomes eligible. |
| framing | `HistoryRefusal: history-frame-contract` | Change one character of the opening framing key, preserving length. Bypass exact prelude/bridge comparison; all other spans stay valid. |
| table-owner | `HistoryRefusal: history-table-owner-contract` | Change owner postgres to same-length intruder in the supplied table block. Bypass that block comparison; all offsets and other spans stay valid. |
| copy-header | `HistoryRefusal: history-copy-header-contract` | Change the COPY relation to same-length schema_migrationX. Bypass exact COPY header comparison; body and suffix stay valid. |
| completion | `HistoryRefusal: history-completion-contract` | Append one supplied command after an otherwise complete suffix. Bypass only exact terminator/suffix/EOF comparison and it wrongly accepts. |

The same byte contracts must also refuse wrong/extra relation definitions,
owner targets, COPY schema/columns, encoding/standard-string/search-path
literals, additional session commands, missing/truncated terminator/completion,
wrong closing key and bytes after EOF framing. Those are required behaviors,
not additional executed coverage claims. The representative eight faults prove
only their named predicate sensitivity; they do not establish every malformed
variant. No broad campaign is silently added.

Each intact invalid call must return its row's actual variant class and full
message. The bypass call must instead trigger exactly built-in `AssertionError`
with `history-missing-refusal:<fence>`, using the fence IDs in the table.
Catch only that exact class/message as an intended fault. Unexpected refusal,
wrong class/reason, setup/IO/encoding error or unrelated exception stops the
cohort and retains its full trace. No generic nonzero result counts as a kill.

The finite proposed cohort is19 entries: harmless first, baseline, eight intact
invalid/bypass pairs, and restored baseline. The harmless change is an in-memory
consumer-source comment, not altered script framing. The supplied valid byte
example and oracle remain identical. Restore exact original source definitions
for the final baseline, and read back original source bytes/modes and fixture
bytes. Record intended error locations from actual future traces; no line
locations are invented before source exists.

Supplied controls use an explicit `SUPPLIED_FIXTURE_ONLY` authority entry and
tiny owned byte data. The comparison core is the same as production. Fixture
oracles cannot enter production assessment. Each malformed fixture carries its
own real byte/hash custody; its valid expected templates remain unchanged.
This prevents a generic input-hash failure from replacing the intended fence
refusal. No subject comparison/hash function is stubbed. The authority negative
tests the production-authority entry on supplied data only; it creates no real
archive classification.

## Preserve the existing resource and evidence boundary

Retain one10-second call inside30 seconds,512 MiB, zero swap, CPU50 percent,
Tasks64,25-second inner and40-second parent plus two cleanup seconds. Retain
64 MiB stdout,128 KiB stderr with zero accepted stderr,96 MiB artifacts and
the existing parent stream caps. No history-size estimate, larger ceiling,
second call or fallback is proposed. Future code must avoid whole-body string
copies and bound retained buffers; no body decoding is needed for this design.

The exact accepted tool/loader/libraries, explicit empty root, RO source/archive
mapping, metadata and binary pre/post checks, private paths, seccomp/capability/
namespace/resource guards remain the future boundary. This design changes no
old guard. New source/control bytes would need ROOT review and a separate grant.
No old9/12/5/nine-fixture cohort repeats automatically.

No implementation, consumers, harnesses or source examples are authored here.
FENCE_MAPPING.json is inert design data. All controls and exception names are
unproved. Raw capture, reviewed envelope, decoded history, compatible predecessor
and native acceptance remain separate tiers. M1/KI025,423/424/425 compatibility,
roles/ACL/Auth, restore/installation, browser/practitioner/science and full-V1
holds remain. No archive/tool/HTTP/native operation, local commit, join, push,
PR, main update or release occurs.

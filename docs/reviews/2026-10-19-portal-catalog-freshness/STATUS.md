# KI-2026-10-12-029 source candidate, October 19, 2026

Status: SOURCE ONLY, ordinary checks pending root review. KI-029 remains open.
No runtime, browser, language-quality or complete language-access claim follows.

The assigned checkout is `/home/nathaniel/.t3/worktrees/openplan/t3-332f10b5`,
branch `t3/portal-translation-freshness-locale-script`. It was clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f` and fast-forwarded to the specified
`981446636dc28a2ac61cfeb676e0156bdfbf22b9`. Dependencies are absent. This pass
does not run setup or a package manager. Root reports today's direction check
returned zero on equivalent application source; this pass does not rerun it or
change expired-review reminders.

## Source and output association

The [static association](../../../openplan/src/lib/engagement/portal-i18n/legacy-source-association.json)
contains one 259-message English baseline and 20 output digests. It reconstructs
the source/output association from immutable code at
`87d74e7cb8b79acfb98560a2bd8aec233c2680c5`. This is freshness-only compatibility
evidence. It is not captured generation input, accuracy evidence or approval.
The historical `messages.ts` SHA-256 is
`29850eea3aabe23e42e26b4d0fee69300bb22ea572dddedc3f6146724ca40ed7`.

Git comparisons find no changes between that commit and the assigned base in
`messages.ts` or the 19 machine catalogs. No actual English drift is observed.
Spanish's current 259 source/output pairs also coexist in that immutable commit.
Their earliest coexisting matches span 15 commits, starting with
`957857f294f89d5b35f26a50b0c247eaf4157ae2`; the association lists those refs.
Spanish authorship remains unknown. The original catalog strings, notices and
[October 11 review](../2026-10-11-portal-languages/README.md) remain intact.

Shared eligibility distinguishes stale, unbound, missing, script-incompatible
and placeholder-invalid messages. A changed catalog invalidates that catalog's
whole legacy output binding. English edits invalidate only affected keys in an
otherwise unchanged catalog. A replacement association requires new custody;
updating this historical baseline to admit new output is not an update path.

## Locale and consumer changes

Requested tags, storage locale, output tag, script and direction are separate.
Explicit script wins. The bounded region overrides copy CLDR 48, including all
its Chinese region overrides and Punjabi Pakistan. Bare Chinese and Punjabi
retain their catalog defaults. White Hmong output is tagged `mww-Latn`; bare
`mww` has CLDR's Hmnp default and cannot inherit that Latin output. Filipino,
Dari, Iranian Persian, Mandarin, Standard Arabic, Hmong Njua, Cantonese and
Western Panjabi do not silently inherit a different living language's catalog.

Sources: [RFC 5646 section 4.1.1](https://www.rfc-editor.org/rfc/rfc5646.html#section-4.1.1),
[RFC 4647 section 3.4](https://www.rfc-editor.org/rfc/rfc4647.html#section-3.4),
[IANA registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry),
[LDML likely subtags](https://www.unicode.org/reports/tr35/#Likely_Subtags),
[CLDR 48 likelySubtags](https://raw.githubusercontent.com/unicode-org/cldr/release-48/common/supplemental/likelySubtags.xml)
and [metadata](https://raw.githubusercontent.com/unicode-org/cldr/release-48/common/supplemental/supplementalMetadata.xml).
Host ICU does not choose catalog eligibility.

The necessary consumers include public/about/embed/preview routes, closed-page
shared views, canonical links and close-loop links; picker, context, recovery,
accessibility, submission, survey, subscription and close-loop text; map shell,
stage, feed, place search, drawing words and map pickers. Shared spans and
attribute views identify each fallback run. Badge language resolves independently
from its caveat. Sidebar and surface-props keep their existing forwarding.
Operator-approved text, expected sources, queues, translation receipts and
publication/privacy contracts are unchanged. BCA and global appearance files
are outside this delta.

## Pending controls and limits

Prepared tests cover source drift, output edits, missing associations, repeated
and malformed placeholders, legacy history, script/region precedence, alias and
extlang refusal, header weights/zero/wildcards, forwarding, canonical metadata,
partial RTL text/attributes and drawing metadata. Source wiring checks cover
five routes and close-loop links. They cannot prove rendered navigation.

After root source review, ordinary checks must include focused Vitest suites,
TypeScript and lint. Run a harmless comment mutation first and observe a
survivor. Then separately remove source comparison, output binding, placeholder
multiplicity, script refusal, zero-weight exclusion, fallback attributes and a
route's resolved-locale argument. Each relevant assertion must fail for its
stated reason, with restoration after each mutation. Independent hash vectors
and Node crypto comparisons remain unexecuted too.

Pure eligibility tests cannot assess translation meaning or publication custody.
DOM tests cannot establish pronunciation, geometry or visibility. Source wiring
cannot establish runtime values. Identified-build agent journeys on desktop and
390px, console review, map controls, submissions and recovery remain pending.
No Node/import/evaluation, compilation, tests, dependency changes, locks, service,
database, browser, build, commit, push or PR operation occurs in this pass.


## R3 correction, source only

Independent R3 returned REVISE with two P1 and three P2 findings. Root accepted
all five. The original records remain at:

- `/home/nathaniel/.local/state/openplan/v1-portal-translation-freshness-independent-20261019-r3/REPORT.md`
- `/home/nathaniel/.local/state/openplan/v1-portal-translation-freshness-root-source-notes-20261019/FINDINGS.md`

The R3 source manifest remains
`fc4e8455b58d6972367e85ea19d2c9a3284ec8bc3fb3732f48ac417e8288ea7e`.
This revision changes the candidate, not those reports or historical catalog and
association bytes. Actual base HEAD remains
`981446636dc28a2ac61cfeb676e0156bdfbf22b9`; the prior brief's SHA typo is a root
reader fact, not a subject finding.

The About status branches call the imported helper. The drawing mode shape
includes the three permitted word keys. Demographic placeholder options render
text with their own message attributes. Resident body and search values use
`lang="" dir="auto"`; tagged visible labels/help replace their placeholders.
The textarea retains a label and connects both its hint and validation error
through `aria-describedby`. Search labels and combobox relationships remain.

Locale lookup now checks full compatible header ranges in weighted order,
without excluding a storage locale. `selectedTag` records the compatible range
separately from the original `requestedTag`. For
`zh-TW,zh-CN;q=0.9,es;q=0.8`, that range is `zh-CN`. The explicit compatible
alternative selects Hans; truncating `zh-TW` does not. Forwarding still carries
original `lang=zh-TW`. Resolving it with the same header selects the same range.
No extra query parameter or API field is introduced. Incompatible-only ranges
reach the declared default; later supported ranges are considered first. A
supported explicit URL choice keeps precedence.

Prepared assertions render both actual About status branches, exercise all
three native options, and separate typed Arabic values from English fallback
hints. Drawing tests check each mode's metadata. Locale tests compare initial
and forwarded resolution for the reported header, incompatible alternatives,
zero weights, incompatible-only requests and explicit URL precedence.

After root source approval and ordinary-check capacity/dependencies are ready,
run from `openplan/`, under the existing compiler coordination:

```bash
npm exec -- tsc --noEmit --incremental false
npm test -- --maxWorkers=1 --no-file-parallelism src/test/portal-consumer-revisions.test.tsx src/test/portal-locale-variants.test.ts src/test/portal-locale-resolution.test.ts src/test/portal-message-freshness.test.tsx src/test/portal-variant-route-wiring.test.ts src/test/public-portal-link-preview.test.ts src/test/public-engagement-drawing-map-words.test.tsx
npm run lint
```

First change a comment and require the affected check to survive. Restore it.
Then, separately, restore each bad About method call, omit `wordKey` from the
mode item type, assign the point button a different mode word key, restore the
storage-locale exclusion, put spans back in the
three options or remove their attributes, and restore hint language on each of
the three editable inputs. Require the relevant component assertion or actual
TypeScript check to fail for that reason. Also force header selection to stop
at an incompatible range and require the later-alternative assertion to fail.
Restore after each mutation, then repeat the affected check. No mutation runner
is added. These are planned failures, not observed results.

No import/evaluation, compilation, tests, dependency links, locks, package
manager, services, browser/native operation, commit or push runs in this
revision. DOM assertions cannot establish browser geometry, pronunciation or
native select hydration. The map-disabled consumer fixture does not test
WebGL. KI-029 and ordinary acceptance remain pending.


## Local source checkpoint, October 19, 2026

R8 remains failed overall. Its harmless run passed 95 tests, and 16 runtime
controls produced 17 intended named failures. The combined type-control run
also exposed two undefined preview bundle references and two duplicate language
attributes. Its full diagnostics, primary failure and restoration receipts stay
at `/home/nathaniel/.local/state/openplan/v1-portal-ordinary-prep-20261019-01/run`.

R10 checked the six-file correction. Parent and manager returned zero in
112.823 seconds. Four affected suites passed 43 tests both before and after six
separately restored faults. Full configured TypeScript returned zero. Scoped
lint returned zero with two warnings: the missing translator dependency in the
3D effect and an unused PortalLocale import. Its exact 39-path source snapshot,
raw faults and receipts remain at
`/home/nathaniel/.local/state/openplan/v1-portal-correction-ordinary-20261019-02`.
These results do not reclassify R8 as successful.

The final warning cleanup adds translator to the 3D-switch dependencies and
removes that unused type import. The existing full map/3D suite passed all 23
tests, including the language rerender/camera-flip case. Two-file ESLint with
`--no-cache --max-warnings=0` returned zero without warnings or errors. The test
log retains React act warnings for PortalSubmissionForm; no assertion failed.
Parent and manager returned zero in 8.146 seconds. Inner memory peak was
440.918 MiB, swap peak was zero and no OOM event occurred. All 39 source
hashes/modes and the original changed paths matched. The owned dependency link
was removed and unlock/close returned. Raw logs and receipts remain at
`/home/nathaniel/.local/state/openplan/v1-portal-warning-cleanup-check-20261019-01`.
No tests or guards changed in this cleanup, and no earlier mutation cohort or
whole-project TypeScript check reran. Post-stop cgroup samples were unavailable.

KI-029 remains open. A production build with types for this final source and
identified-build desktop/390px browser journeys remain pending. Local unit and
source checks do not establish WebGL behavior, pronunciation, translation
accuracy, human approval or complete language access. The freshness-only
historical association and original catalog notices remain unchanged. This is
a local source checkpoint, with no push, release or hosted acceptance claim.

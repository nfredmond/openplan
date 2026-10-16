# Round two requests one further source correction

October 16, 2026. One new P2 finding remains in the corrected input boundary.
No P1 finding is established. The four original findings are corrected for their
named cases. An invalid stated-budget lane still removes readable deliverables
and makes the board report that none exist. Return the candidate for that
bounded correction. Root's separate arithmetic readbacks also establish an
inherited cent-precision defect, including totals within safe-integer cents.
That needs its own reviewed correction before financial acceptance.

This is independent source and synthetic-test review. It does not accept native
SQL, RLS, browser behavior, finance usefulness, CI or release readiness. KL-023,
M11, A3, capability cells and v1 remain open.

## The review identifies the exact candidate

- Candidate: `ae3f4c72d5d4e17f3aa9970a0cef2d8f9afd7dd1`.
- Candidate app tree: `ef1674c66de60487c15c54a52b2e8e2f4e71d22e`.
- Original candidate: `516ab4bc7551cf4cc4338e5f508571797722edc6`.
- Original app tree: `c499b7089021bb4d131319828f4e56740ce794b6`.
- Round-one review: `1dd66a5edc1c64ebda67537e7bc3e08b535ffa94`.
- Author tree: `/home/nathaniel/.t3/worktrees/openplan/t3-2dcbde6f`.
- Review tree: `/home/nathaniel/.t3/worktrees/openplan/t3-0c133cf9`, branch
  `t3/review-project-budget-corrections`.

The assigned review tree starts clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f`. An ancestry check and local ff-only
merge admit the exact candidate. The author and first reviewer have separate
worktrees. Ownership covers this NEW directory and private directory
`/home/nathaniel/.local/state/openplan/project-budget-corrections-independent-20261016`.
No application source, author tree, root tree or previous proof file changes.
All experimental source and test copies remain private. Namespace-only mounts
place those copies at their normal import paths without changing host files.
No nested delegation, install, native SQL/database/Docker/fixture write,
browser, network, account/provider/cloud operation, build, full suite, push,
PR, integration merge or release runs in this review.

I read the original and corrected REPORT, VALIDATION and NATIVE_PREPARATION,
the full round-one REPORT/VALIDATION/NATIVE_REVIEW from `t3-97d4b753`, the actual
diffs, consumer wiring, numeric schemas and relevant source policies. The
receipt audit reads the retained private JSON/log records, checks named failed
assertions and restoration hashes, and preserves the original failures. Product
authority remains AGENTS.md, the V1 contract, sole roadmap, capability matrix,
known issues, architecture and October 6 direction review. The direction check
exits zero in this tree's actual nested package with its existing reminders.
No product record is redated or promoted.

[SOURCE_SEALS.json](SOURCE_SEALS.json) binds all 21 candidate-changed paths,
including 15 app paths, to exact Git blobs, SHA-256 and byte lengths. The review
commit changes documentation only and retains the candidate app tree.

## P2-R2-1: An invalid stated budget removes valid delivery records

Location: `openplan/src/lib/projects/budget-queries.ts:148`, with the whole-envelope
refusal at lines 200–202 and board input at `projects/[projectId]/page.tsx:507`.

The correction gives malformed spend and invoice lanes their own unavailable
result. `statedBudget` still lacks that boundary. A complete response containing
a valid deliverable with budget 1000 and progress 50, but a stated budget of
`"9".repeat(400)`, fails the entire envelope. The loader marks deliverables
unreadable and returns an empty list. Its error does not identify the invalid
stated-budget source.

The independent loader assertion fails on `unreadable.deliverables`, which is
true rather than false. The real page/board/control DOM probe supplies a valid
deliverable with budget 1000 and recorded progress zero. The row disappears and
the board renders `No deliverables yet`. The expected retained row cannot be
found. The paired ordinary stated-budget permission failure retains that same
row and edit values. Spend and invoice failure controls also retain them.
This is a source-specific malformed-lane case, not a wrong-project, wrong-version
or unidentified outer protocol response.

Keep an invalid stated-budget lane unreadable while retaining independently
validated deliverables, as the corrected spend/invoice lanes already do.
Continue withholding every calculated monetary total and pace chip. Keep null
optional budgets and honest zero valid. Retain whole-snapshot refusal for an
invalid outer identity/protocol. Do not resume capped reads.

A private diagnostic change adds the same unavailable-lane boundary to
`statedBudget`. All 28 loader probes and six selected page cases then pass.
Exact restoration restores the same one loader failure and one page failure.
The diagnostic implementation is not shipped or accepted as a complete fix.
The production source is unchanged.

This is a P2 transport-validation and workflow-continuity defect. Native
NUMERIC(14,2) cannot store that exact 400-digit value. No such stored row, money
leak, authorization bypass, write, deletion or P1 financial incident is claimed.
The observation concerns the explicit malformed-input contract and the
correction's preservation of readable delivery work. Valid database output
remains a separate native proof obligation.

## The four original corrections survive their bounded checks

1. Required spend/line amounts now reject null, nonfinite, unsupported precision
   and range while optional budgets preserve null and honest zero. The original
   seven boundary probes pass against the corrected loader. New whitespace,
   signed-string, boolean and precision cases also refuse without hiding valid
   deliverables. This proves per-row transport behavior, not aggregate cents.
2. Missing-RPC guidance requires the named public function and supported error
   form. Internal helpers, unsupported signatures, different quoted case and
   timeout messages retain unavailable status and their original messages.
   A bare 42883 is insufficient. Unsupported/localized wording remains unreadable.
3. SQL independently checks assignee, budget and progress attributes on the
   intended relation, excludes dropped/system attributes, and appends each
   present optional field. There is no generic undefined-column fallback.
   Synthetic single-field-absence cases retain a present assignee and the other
   budget field. Those are transport checks. Actual catalog/partial-schema
   behavior remains unexecuted.
4. The board reads edit prefills from validated deliverable fields. Ordinary
   spend, invoice and stated-budget errors retain known budget/progress while
   pace stays withheld. Invalid spend does too. The remaining invalid-stated
   variant is P2-R2-1 above. Existing touched-field and role-prop checks still
   pass; they are not native authorization acceptance.

The full eight-file candidate combination passes 238 assertions independently.
Six private targeted faults produce their named failures after two harmless
controls survive. Exact restored source pins agree. [VALIDATION.md](VALIDATION.md)
records commands, failed setup trials, counts and blind categories.

## Financial bases and security remain bounded

The diff changes no accounting formula, write route, touched-field behavior,
role permission or table policy. `actualToDate` remains direct spend, with client
billing separate. Distinct equal-valued identities still count separately.
There is no amount-based deduction, inferred shared physical cost, new labor or
cash basis, larger cap, offset pagination or alternate capped-read fallback.
The board display window still does not constrain the calculation input.

The scalar SQL remains SELECT-only, STABLE and SECURITY INVOKER, with scoped
relations, fixed search path, bound project argument and transactional
PUBLIC/anon EXECUTE revocation plus authenticated grant. These are source
properties. They do not establish installed ACLs, caller-visible completeness,
concurrent behavior or an exclusive authenticated-only ACL. Existing invoice
and project membership can diverge after a workspace move. Keep the single- and
dual-membership native cases. No service-role replacement is introduced here.

The preexisting spend-only chip labelled `Billed + spend` remains a separate
copy mismatch. Other registers and exports gain no completeness claim from
this loader. Root's supplied arithmetic results now replace the prior purely
unproved cent boundary with specific reproduced counterexamples.
[ARITHMETIC_REVIEW.md](ARITHMETIC_REVIEW.md) distinguishes that inherited defect,
its numeric domain and the separate correction owner. No result here closes
financial acceptance.

## The next handoff preserves the failed evidence

Return P2-R2-1 for a bounded loader/consumer regression correction and fresh
review of the resulting bytes. Preserve the original candidates, reports,
37 author fault labels, invalid quoted-name trial, independent failures and
historical donor-cache incident. Root owns the separate money-helper correction;
do not mutate the frozen ae3 candidate to fold it into this review.

[NATIVE_REVIEW.md](NATIVE_REVIEW.md) retains the unexecuted protocol objections.
No integration, native execution or milestone promotion is authorized by this
review. A later source review must identify the actual combined candidate and
keep native, browser, artifact and practicing-finance outcomes separate.

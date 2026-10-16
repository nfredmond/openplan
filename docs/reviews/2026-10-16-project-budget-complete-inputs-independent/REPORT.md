# Project budget complete-inputs independent source review

October 16, 2026. Changes requested: four P2 findings. No P1 finding is
established within this review. This is PREPARATION/SOURCE review only. It does
not accept native financial behavior, close KL-2026-09-04-023, or promote M11,
A3, any capability cell, or v1.

## Reviewed identity and custody

- Candidate: `516ab4bc7551cf4cc4338e5f508571797722edc6`.
- Implementation: `3ff0474afe89465ed33a1d163364b2c2d51ca334`.
- Candidate and implementation app tree: `c499b7089021bb4d131319828f4e56740ce794b6`.
- Base: `f8a571bb0a18b8b6501870acb5ef1e760d487e1c`.
- Base app tree: `d577a9cd955018b3253f42b3d9af2a96a9a10b53`.
- Author checkout: `/home/nathaniel/.t3/worktrees/openplan/t3-2dcbde6f`, clean
  at the candidate when inspected.
- Review checkout: `/home/nathaniel/.t3/worktrees/openplan/t3-97d4b753`, branch
  `t3/review-project-budget-complete-inputs`. It starts clean at
  `05dd3e8da4a4572437f06e771b0a2477873e681f`; ancestry inspection and local
  `git merge --ff-only` admit the exact candidate without fetching.
- Ownership: this new review directory and new private directory
  `/home/nathaniel/.local/state/openplan/project-budget-complete-inputs-independent-20261016`
  (0700). Dependency symlinks are local, ignored setup. All experimental source
  copies and tests live in that private directory. No application source edits
  occur in either checkout.

The active-thread inventory includes the parent, this review, the A0 wrapper
review and the separate source-collection lane. No nested reviewer is launched.
No database, SQL execution, Docker, browser, provider/account, network install,
service, build, full suite, push, PR, integration merge or release runs here.
The parent's frozen607 preview and memory hold remain outside this review.

I read the full author REPORT, VALIDATION and NATIVE_PREPARATION, all changed
implementation/test paths, the source schemas and linked read policies, grants,
the shared pending-schema classifier, budget math and its production consumers.
Product authority includes AGENTS.md, the V1 contract, roadmap, relevant financial
capability/CORE-PM-01/known-issue records, architecture and October 6 direction
review. The direction check exits zero on the candidate. It retains reminders
about registry/matrix dates, v0.66.0 review versus v0.68.0 package, and intervening
changes. No document is redated or status promoted.

## P2-1: Reject required amounts that downstream math turns into zero

Location: `openplan/src/lib/projects/budget-queries.ts:109`, with the shared
validator used by spend rows at line 118 and invoice lines at line 123.

The new `amount` union accepts null and any unsigned decimal string, without
checking that string conversion stays finite. Null is valid for an optional
project/deliverable budget. It is invalid for the required spend and invoice-line
amounts: their defining migrations specify `NUMERIC(14,2) NOT NULL CHECK
(amount >= 0)`.

The independent private probes supply a complete otherwise valid envelope with
(a) null spend, (b) a 400-digit spend string, or (c) null invoice-line amount.
All three pass the loader without unreadable flags. The existing
`parseCurrencyAmount` converts null and nonfinite parsed strings to zero. For
the spend probes, the budget builder therefore publishes zero actual cost and
the full $100 remaining budget. The page's unavailable gate has no flag to stop
those totals. The three refusal assertions fail on the exact source copy.

Split optional budget values from required ledger values. Validate finite
conversion and supported schema precision/range before allowing a complete
financial lane into arithmetic. Preserve null optional budgets and honest zero.
Add required-spend and required-line cases, rather than testing only malformed
outer objects or missing keys. A private diagnostic correction makes these
three probes pass; it is neither a shipped fix nor a complete numeric design.

Boundary: these are reproduced transport-validation failures, not rows shown to
exist in a correctly migrated database. The real NOT NULL/typmod constraints
exclude these particular values. The defect concerns the new envelope trust
boundary and its stated malformed-input refusal contract. Negative refunds are
also excluded by the current source schema; this review does not request
invented negative-cost support. Large aggregate cent precision remains a separate
unproved limit of the unchanged JavaScript budget math.

## P2-2: Do not classify every undefined function as the missing snapshot RPC

Location: `openplan/src/lib/projects/budget-queries.ts:148`.

`unavailableInputs` treats every `42883` as `pending.snapshot`, regardless of
which function failed. The private probe returns code `42883` with message
`function public.workspace_policy_helper(uuid) does not exist`. The result says
the snapshot migration is pending, sets every unreadable flag false and removes
the error from `readFailures`. Its independent assertion fails. Such an error
does not establish that `project_budget_inputs_v1` is absent. An installed RPC
can fail through its initial projects/RLS read or another dependent function.

Keep the known missing-RPC transport response pending. For a database
undefined-function error, require evidence identifying this RPC before calling
its migration missing; otherwise retain an ordinary unreadable failure and its
message. The private diagnostic removal of the unconditional `42883` arm makes
this probe pass. It is not a complete replacement classifier. Totals remain
withheld in the candidate, so this finding concerns cause and operator guidance,
not a reproduced zero total or access bypass. No native missing-helper trial
runs in this lane.

## P2-3: The SQL ladder reports an assignee schema gap without establishing one

Location: `openplan/supabase/migrations/20261017000019_project_budget_complete_inputs.sql:32`.

Any `undefined_column` from the full deliverable query sets
`assignee_pending := true`. If budget_amount is missing while assignee_user_id
exists, the budget-only retry fails too, and the legacy projection succeeds.
The response then claims both migrations are pending and omits existing
assignees. `ProjectDeliveryBoard` displays the specific claim that migration
20260811000006 is behind and suppresses assignment controls for omitted values.
The fixture repeats this assumption with `pending.assignee || pending.budget`.

This carries forward a broad fallback assumption already present at the base;
it is not a newly discovered regression on a fully migrated installation. It
does not meet the requested cause-specific flag requirement. A clean sequential
migration prefix normally will not have the later assignee migration without
the earlier budget migration. The issue matters for the supported partial-schema
and recovery cases the candidate expressly handles.

Determine the actual missing optional columns, retain every readable supported
column, and set the assignee flag only for an established assignee gap. Do not
treat an unrelated undefined column in a policy/helper as evidence that either
optional column is missing. Include budget-only-missing with an existing
non-null assignee, assignee-only-missing, both missing, and unrelated-column
failure cases. This finding follows executable source control flow. SQL is not
executed, and the current regex guard cannot establish this behavior.

## P2-4: Withholding pace also blanks readable budget/progress edit values

Location: `openplan/src/app/(app)/projects/[projectId]/page.tsx:499`.

The changed page makes the entire `budgetSummaryByDeliverableId` map empty when
any financial source is unavailable. The delivery board uses that same map for
both pace chips and the budget/progress edit prefills. When the spend read fails
but a deliverable still returns budget 1000 and progress 0, its edit fields show
blank with the control's `Blank = none` placeholder. These values were readable;
the spend failure does not make them absent.

The independent private page-test extension supplies exactly that fixture and
expects the budget input to retain 1000. It fails with received null against the
real page, board and control. The original pace-withholding assertion alone
passes and cannot see this regression. A paired readable-source control checks
the same known budget/progress when spend succeeds.

Keep calculation availability separate from the readable deliverable values
used to edit records, or explicitly disable those fields with a truthful
unavailable state. Continue withholding pace and financial totals. Do not feed a
null prefill as if no value were recorded. The existing touched-field tracking
prevents an untouched blank from being sent, and the independent status control
sends only status, so automatic budget deletion is not established here. The
reproduced defect is misleading blank values in the editable financial record.
This is a new page-wiring regression, not an inherited arithmetic issue.

## Sound source decisions and remaining security boundaries

The scalar JSONB RPC replaces the independent capped reads. SQL aggregates all
eligible parent rows and every invoice's child lines before returning one
scalar. There is no larger cap, offset, mutable paging, or amount-based
deduplication. Deliverables/spend retain their display order with id ties;
invoices/lines use id order. Loader identity checks reject repeated deliverable,
spend, invoice and global line ids. Distinct equal amounts count separately.

STABLE, SELECT-only, SECURITY INVOKER, schema-qualified relations and fixed
`pg_catalog, public, pg_temp` express the intended shared statement snapshot and
caller privileges. The dynamic SELECT values use a bound project argument;
projection strings are fixed source, not caller input. PUBLIC/anon EXECUTE is
revoked in the same migration transaction; authenticated EXECUTE is granted.
This does not prove an exclusive ACL containing only authenticated. Function
owners and installation default direct grants, including service_role, still
need inventory. The migration does not revoke service_role or change table RLS.
No current-role catalog was queried.

The initial projects read refuses invisible/nonexistent projects. Existing
projects, deliverables and spend read policies follow workspace membership;
invoice reads follow invoice.workspace_id, and line reads follow the parent
invoice. Existing restoration migrations grant client SELECT on these older
tables. The later workspace write gate constrains writes, not these reads.
An authenticated viewer is therefore an intended read caller. The migration's
visible cross-workspace invoice check refuses an inconsistent lane for a dual
member. A caller-hidden invoice stays hidden; completeness is caller-visible
completeness, not an administrator's unfiltered inventory. After a project move,
current project membership and invoice membership can differ. The protocol
needs both single-workspace and dual-workspace cases. No policy is weakened to
force a financial total.

Each lane catches ordinary errors and returns null data with its SQLSTATE and
message, never the shared temporary `rows` value from another successful lane.
An error escaping the RPC or malformed envelope makes the whole snapshot
unavailable. Missing RPC never resumes the old capped reads. Query cancellation
is not caught by PL/pgSQL OTHERS; transport failure should reach whole-snapshot
refusal. These are source assessments, not native cancellation or isolation proof.

The page withholds the budget panel's money and per-deliverable pace summaries
when any required source is pending/unreadable. Assignee-only pending leaves
money usable. The board's six-row display window does not cap math. The only
production loader caller is the project detail page; the panel has that caller.
Other capped registers and exports do not acquire completeness from this change.
Existing project billing excludes unknown deliverable attributions with attention
text; all project spend counts at project level. Those formulas remain unchanged.
Actual cost already equals direct spend at the base and candidate. Client billing
is separate; equal amounts do not establish a shared physical cost.
The delivery board still has a preexisting `Billed + spend` chip label for that
spend-only value. This retained copy mismatch does not change the formula or
establish that this candidate resolves every financial presentation issue.

## Verification and disposition

[VALIDATION.md](VALIDATION.md) records independent runs, named faults,
restoration, dependency/cache custody and their blind categories.
[NATIVE_REVIEW.md](NATIVE_REVIEW.md) assesses the prepared protocol and lists
required additions. The original 156 focused assertions pass, while four new
transport-boundary assertions and one page-prefill assertion fail. No whole-page compiler, native SQL/RLS/API-cap,
concurrency, browser, export or practicing-finance acceptance follows.

The author's disclosed first-two-Vitest donor-cache write remains an incident.
Its prior bytes are unknown and are not claimed restored. This review neither
repairs nor removes that cache. Every dependency-using review check starts
inside the required read-only-root/donor bwrap namespace with private caches.
The observed donor result file's hash, size and mtime are unchanged across this
review's checks. That interval observation does not reconstruct earlier bytes.

Return the candidate for the four bounded corrections and corresponding
regression cases. Preserve the accepted source direction, native evidence hold,
original reports, failed private probes and cache incident. No release or
milestone decision is made here.

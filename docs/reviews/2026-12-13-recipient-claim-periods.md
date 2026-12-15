# Which rule applies to a recipient claim

December 13, 2026 UTC. This review covers the existing local measure fund
in Programs and [CORE-FUNDADMIN-01](../product/CORE_REQUIREMENTS_LEDGER.md).

## Finding

Staff need to know which period a city charged, which rule applied to that
period and what the city submitted. A later amendment can change the list
of eligible categories. Selecting the newest rule for every claim can
reject an eligible prior expense or admit a new category too early.

The [fund record](../../openplan/src/lib/measures/fund.ts) identifies a
rule by its effective date. OpenPlan uses the rule in force at the start of
the selected period. An administrator must check that this convention fits
the governing instrument. A period that spans a change in eligibility may
need to be divided before staff record activity.

## Two California examples

The Napa Valley Transportation Authority–Tax Agency's
[Ordinance 2024-01](https://nvta.ca.gov/wp-content/uploads/2024/07/Measure-U-Ordinance-24-01-signed.pdf)
replaces Measure T beginning July 1, 2025. Sections 1–3 identify the
successor measure and the permitted uses. Cities and the town use an
average of three audited years of sales tax generation for their shares.
The county calculation also uses lane miles. Section 11 has a separate
annual maintenance of effort calculation, certification and review of
prior expenditures. An apportionment needs the correct edition of its
inputs. A later fiscal year's figures cannot stand in for that edition.
The [agency announcement](https://nvta.ca.gov/news/7283/) and signed
ordinance were retrieved December 13, 2026 UTC.

The San Francisco County Transportation Authority's
[Proposition L agreement template](https://www.sfcta.org/sites/default/files/2026-05/Prop%20L%20Standard%20Grant%20Agreement%20Template%20-%20Updated.pdf)
describes a different arrangement. Pages 8–10 call for supporting records,
written approval, generally quarterly reimbursement and a cumulative
fiscal year cash flow limit. They allow an alternate schedule. At closeout
the Authority may retain up to the lesser of $25,000 and 10 percent of the
grant pending acceptance of required work and documentation. A progress
report may be due even when the recipient made no progress. Payment alone
cannot establish completion. Staff must consult the executed agreement,
attachments and amendments. This May 2026 template was retrieved
December 12, 2026 UTC.

These examples explain why OpenPlan preserves dates, source editions and
distinct decisions. Neither example establishes the rule for another fund.
This change does not implement either agency's full formula, reporting
schedule, closeout test or legal review.

## What the application checks

- The [period selector](../../openplan/src/lib/measures/claim-period.ts)
  uses the effective rule. If there is no structured rule, only manual
  allocations in that period supply category names. An unreadable rule
  stops filing. Switching periods clears the previous category choice.
- The [filing check](../../openplan/src/lib/measures/claim-filing.ts)
  reads the fund, period, recipient and category evidence again when staff
  submit a draft. Staff must review a changed claim before acting on it.
  Every status change requires the version staff reviewed. The API returns
  HTTP 428 for an omitted version and HTTP 409 for a stale one.
  The update also checks the saved amount, retention, period, category,
  recipient, fiscal year, status and record version.
- The [fund reads](../../openplan/src/lib/measures/fund-reads.ts) require
  distinct records and consistent exact counts across pages. Staff see a
  separate warning when they cannot check the supporting documents.
  A missing attachment and a failed read require different responses.
  A pooled allocation can proceed without recipient apportionment figures.
  A distribution that uses those figures still requires a complete read.
- A member can submit or withdraw through the application. An owner or
  administrator records a review, approval, denial or payment. A denial
  must give the reason. The screen retains the recipient reference, the
  reporting period and the recorded decision.

## What the independent review changed

The reviewer identified two gaps in the proposed workflow. An approval
could omit the version staff saw, and a pooled category still depended on
an unrelated read of apportionment figures. The changes above address both.

The reviewer also expected a count of 80 to produce an out-of-range error
at offset 80. A read-only test using 80 synthetic rows on the isolated
PostgREST installation returned HTTP 206 and an empty result there.
Offset 81 returned HTTP 416 with code `PGRST103`. The original failure
prediction did not hold at the exact count on this installation. The
reader now stops as soon as distinct rows reach the validated count and
continues to refuse a range error before that point.

## Limits on use

The application operates within one workspace. Its members are not
independently authorized municipal recipients. The
[original database policies](../../openplan/supabase/migrations/20260812000012_measure_claims.sql)
allow workspace writers broader claim updates than the application allows.
Application checks alone cannot establish protection against direct writes.
The checks across tables do not share one transaction. A concurrent change
to a rule or recipient can occur between validation and filing. Equal page
counts also cannot prove a consistent database snapshot.

Do not rely on this increment for a live recipient decision. The program
still needs database enforcement, distinct recipient access, durable
decision history, expenditure and output reports, reconciliation to actual
disbursements and independent review of a full reporting cycle. A claim
does not replace a progress report. This review provides no hosted
acceptance or new capability rating.

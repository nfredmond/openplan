# Synthetic production-loader errors lose failure custody in three lanes

Concern PREP-1. TEST02 reproduces the synthetic boundary against the unmodified
frozen production loader. No native error path, native defect or source fix is
established. This packet assigns no P2 severity. Prior accepted corrections
explicitly narrow the classifier for deliverables and leave the other lanes'
source-schema classification unchanged; their disposition remains unchanged.

At frozen `825b34a549fbd424d4148815cfa6bdb7c23f2f5c`,
`openplan/src/lib/projects/budget-queries.ts` calls `looksLikePendingSchema` for
statedBudget, spendEntries and clientInvoices lane errors. The shared helper
matches `column .* does not exist`. These lanes do not establish that a missing
object belongs to their own table. SQL19's source handlers retain SQLSTATE and
message. No native error is induced here.

The exact synthetic input has a valid version/project envelope, one valid
deliverable with budget 1000 and recorded zero progress, and otherwise readable
sources. One selected source becomes complete:false/data:null with code42703 and
message `column budget_proof_helper.missing does not exist`.

| Lane | Unmodified loader result for that internal error | Legitimate pending control supplied separately |
|---|---|---|
| statedBudget | pending.statedBudget=true, unreadable.statedBudget=false, amount=null, readFailures=[] | code42703, `column projects.budget_amount does not exist` |
| spendEntries | pending.spendEntries=true, unreadable.spendEntries=false, spendEntries=[], readFailures=[] | code42P01, `relation "public.project_spend_entries" does not exist` |
| clientInvoices | pending.clientInvoices=true, unreadable.clientInvoices=false, billedLines=[], readFailures=[] | code42P01, `relation "public.client_invoices" does not exist` |

Those legitimate controls exercise classification, not native catalog truth.
Native pending acceptance requires catalog evidence for that exact source.
Missing client_invoice_line_items is another legitimate source-relation candidate
requiring catalog evidence. An unrelated missing helper column must remain
unreadable with its message, rather than imply migration guidance.

For EACH lane, supplied internal42883 `function public.budget_proof_helper(uuid)
does not exist`, permission42501 `permission denied for table proof_source`, and
cancel57014 `canceling statement due to statement timeout` produce pending=false,
unreadable=true and the exact original readFailure message. Snapshot pending
stays false. Valid deliveries survive every case. The failed stated amount is
null; failed spend/billing arrays stay empty. The page's pending/unreadable
conditions still withhold calculated money. No false-zero total, disclosure or
native cancellation surface is demonstrated here.

TEST02 completes 15 actual-loader supplied-error cases. A separately labelled
in-memory narrower classifier provides an oracle counterfactual, not a proposed
application patch. A harmless comment survives it. Restoring the broad classifier
fails each lane's intended pending=false assertion with actual=true, as a real
AssertionError. Final counterfactual baseline and finally source hashes complete.
These controls do not establish native reachability. TEST01's earlier reader
failure is sealed separately and never counted as a source fault.

Private loader-probe02.cjs and actual outputs/resources are pinned in evidence.json.
A future native case may add a NEW isolated proof helper and restrictive SELECT
policy on the allocated table, cause internal undefined-column failure while
source columns remain present, capture the actual SQLSTATE/message, then rollback
and compare catalogs/ACL/source/roles/rows. Do not alter existing helpers or
correct application source under this packet. Root receives this concern. No
broader audit, severity promotion or new product decision is proposed.

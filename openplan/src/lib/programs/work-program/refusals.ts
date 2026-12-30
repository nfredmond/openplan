/** What a contract or work program save was refused for, in a planner's words. */
export type RefusedEntry = {
 error: string;
 /** The box the problem is in, as a dotted path into the entry or the name of a box. */
 field?: string;
 /** The problem alone. A form that finds the box puts the box's own label in front of it. */
 problem?: string;
};
type Issue = { code?: string; origin?: string; format?: string; minimum?: number | bigint; maximum?: number | bigint; inclusive?: boolean; message: string; path: PropertyKey[] };

function problemWith(issue: Issue): string {
 const key = String(issue.path.findLast(part => typeof part === "string") ?? "");
 if (issue.code === "too_big") return issue.origin === "string" ? `Shorten this to ${issue.maximum?.toLocaleString("en-US")} characters.` : issue.origin === "array" ? `List at most ${issue.maximum}.` : `Enter ${issue.maximum?.toLocaleString("en-US")} or less.`;
 if (issue.origin === "array") return /(Ids|Documents)$/.test(key) ? "Choose at least one." : "Add at least one.";
 if (/currency$/i.test(key)) return "Use a three-letter code in capitals, such as USD.";
 if (/email$/i.test(key)) return "Enter a full email address.";
 if (issue.code === "too_small") return issue.origin === "string" ? "Fill this in." : issue.inclusive ? `Enter ${issue.minimum} or more.` : "Enter a number above 0.";
 if (issue.format === "uuid" || issue.code === "invalid_value") return "Choose one from the list.";
 if (issue.format === "date") return "Use a valid calendar date.";
 if (issue.code === "invalid_type") return "Enter a number.";
 // The amount and date checks carry their own sentence.
 return issue.message;
}
/** "content.tasks.0.fee" as "Tasks 1 fee". */
function pathInWords(path: PropertyKey[]): string {
 if (path.length === 1 && path[0] === "ceiling") return "Shared limit";
 const words = path.filter(part => part !== "content" && part !== "draft" && part !== "assessment").map(part => typeof part === "number" ? String(part + 1) : String(part).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()).join(" ");
 return words.charAt(0).toUpperCase() + words.slice(1);
}
/** The first thing the form check refused, naming its box. */
export function refusedForm(issues: readonly Issue[]): RefusedEntry {
 const issue = issues[0];
 if (!issue?.path.length) return { error: "This entry is incomplete. Check each box and try again." };
 const problem = problemWith(issue);
 return { error: `${pathInWords(issue.path)}: ${problem}`, problem, field: issue.path.map(String).join(".") };
}

const CHANGED = "This changed after you opened the page. Reload the page, then try again.";
const RESENT = "This does not match the save that was sent before. Reload the page and enter it again.";
const MANAGER = "Only a project manager, a finance reviewer or a workspace owner can do this.";
const FINANCE = "Only a finance reviewer or a workspace owner can do this.";
const OWNER = "Only a workspace owner or administrator can do this.";
const READ_ONLY = "Your role can read this but not change it.";
const LISTED = "Choose one from the list. Reload the page if it is missing.";
const DAY_HOURS = "Enter hours above 0 and up to 24.";
const SHARES = "The shares must add up to 100%.";
const OVERLAP = "Other time or payroll is saved for this person on this date. Explain how the two were compared before you approve this.";

/**
 * Every check below is made in the database or the contract calculations. The key is that check's own
 * text; a check that is not listed keeps its text. The second value names the box it is about.
 */
export const PLAIN_REFUSALS: Readonly<Record<string, string | readonly [string, string]>> = {
 // Access
 "Actuals access denied": READ_ONLY, "Work program write access denied": READ_ONLY, "Work program access denied": READ_ONLY,
 "Contract access denied": "You do not have access to this contract.", "Contract authority required": "You do not have access to this contract.", "Calculation access denied": "You do not have access to this contract.", "Received invoice access denied": "You do not have access to this contract's received invoices.",
 "Contract delivery authority required": MANAGER, "PM review and separate finance approval require an unchanged submitted or reviewed invoice": "A project manager reviews this invoice first, then finance approves it. Reload the page to see where it stands.",
 "Designated PM acceptance authority required": "Only a project manager, a finance reviewer or a workspace owner can return or accept a deliverable.",
 "Finance approval required for financial decisions and private rates": FINANCE, "Designated finance authority required": FINANCE, "Accounting reconciliation requires contract finance authority": FINANCE, "Finance authority required to reconcile legacy authorization": FINANCE, "Billing requires contract management access": FINANCE,
 "Owner or admin required for management commands": OWNER, "Owner or administrator required for management reporting": OWNER, "Owner or administrator required for reimbursement": OWNER, "Private closeout requires an owner or administrator": OWNER, "Period closure requires an owner or administrator": OWNER,
 "Members may enter and correct only their own draft time": "You can enter and correct only your own draft time.", "Members may correct only their own draft time": "You can enter and correct only your own draft time.",
 "Submit only your assigned deliverable": ["You can submit only a deliverable assigned to you.", "deliverableId"],
 // Changed since the page was opened
 "Actual changed; reload before correcting": CHANGED, "Baseline changed; reload before saving": CHANGED, "Estimate changed; reload": CHANGED, "Approve the current unchanged proposal": CHANGED, "Schedule changed": CHANGED, "Shared staff availability changed": CHANGED, "Remaining-work update changed": CHANGED,
 "Review the exact current submitted work update": CHANGED, "Forecast inputs changed; reload and review again": CHANGED, "Inputs changed since browser review": CHANGED, "Response forecast is stale": "The forecast is out of date. Save a new forecast, then compare again.", "Compare against the current reviewed forecast with unchanged inputs.": "The forecast is out of date. Save a new forecast, then compare again.",
 "Invoice changed; review the current exact version": CHANGED, "Accounting review changed; reload before recording a decision": CHANGED, "Source valuation changed; review the current version": CHANGED, "Legacy authorization review changed": CHANGED, "Financial event changed; review its exact version": CHANGED, "Financial sources changed during reconciliation": CHANGED,
 "Review the current issued outgoing invoice": "This invoice changed after you opened the page. Reload the page, then try again.", "Review the current approved received invoice": "This invoice changed after you opened the page. Reload the page, then try again.",
 "Deliverable event changed; review its current version": CHANGED, "Closeout revision changed": CHANGED, "Closeout inputs changed or the reconciled package is missing": CHANGED, "Reopen the current closed revision with evidence": CHANGED,
 "Workflow or revision changed; reload": CHANGED, "Amendment baseline changed": CHANGED, "Reporting period changed; reload before saving": CHANGED, "Packet changed; reload before saving": CHANGED, "Period closure changed; reload reconciliation": CHANGED, "Closeout changed; reload retained history": CHANGED, "Closeout sources changed; reload and reconcile again": CHANGED, "Work program changed; reload before saving": CHANGED,
 "Request identity reused with different content": RESENT, "Retained request changed": RESENT, "Snapshot retry changed": RESENT, "Delivery retry changed": RESENT, "Received invoice retry changed": RESENT, "Accounting retry changed its retained payload": RESENT, "Legacy period retry changed": RESENT, "Calculation retry changed the original request": RESENT, "Retry payload or actor changed": RESENT, "Closeout retry differs from saved command": RESENT, "Period closure retry differs from saved command": RESENT, "Retry payload changed": RESENT, "Import retry changed its retained payload": RESENT,
 "Reopen the retained closeout before changing this assignment": "This contract is closed. Reopen it on the Closeout tab first.", "Reopen the contract before changing its financial source": "This contract is closed. Reopen it on the Closeout tab first.",
 // Payments, credits and other settlement entries
 "Duplicate financial source; correct its retained event": ["This transaction ID is already on another entry. Correct that entry instead.", "sourceKey"],
 "This financial source is already in settlement; correct it there without another payment or credit": ["This is already on the Settlement tab. Correct it there.", "sourceKey"],
 "Link the existing payment or credit source instead of duplicating it": ["This payment or credit is already on the Actuals tab. Choose it here.", "legacyActualId"],
 "Link the exact existing payment or credit without recording another cash event": ["The entry chosen here must be the same type, invoice and amount.", "legacyActualId"],
 "Legacy cash source already linked": ["Another settlement entry already uses this one.", "legacyActualId"],
 "Financial source identity and invoice cannot change": ["A correction keeps the same transaction ID and invoice. Leave this entry out and add a new one.", "sourceKey"],
 "Document the financial event amount, original source and correction basis": ["Say why this entry is being corrected.", "correctionEvidence"],
 "Retain an original source file in this organization before recording the event": ["Choose a document that has its original file. Upload it in Documents first.", "documentId"],
 "Financial event currency must match its invoice": "The currency must match the invoice.",
 "An approved received invoice or issued outgoing invoice is required": ["Choose an invoice that has been sent or approved.", "invoiceId"],
 "A release or refund is more than the amount held or paid.": ["This is more than the amount held or paid.", "amount"],
 // Deliverables and closeout
 "Deliverable must belong to this project and retained approved contract scope": ["Choose a deliverable in the approved agreement.", "deliverableId"],
 "Record submission, return, resubmission and acceptance in order": ["A deliverable is submitted first, then returned or accepted. A returned one is resubmitted.", "state"],
 "Delivery event date precedes its prior event": ["This is before the last date saved for this deliverable.", "date"],
 "Closeout claim exceeds retained acceptance or financial evidence": "The saved work and payments do not support what is checked. Preview the closeout to see what is open.",
 "Work acceptance cannot be claimed until each approved task has an authorized accepted deliverable.": ["Every approved task needs an authorized accepted deliverable first.", "workAccepted"],
 "Financial settlement cannot be claimed with unresolved source coverage, balances or commitments.": ["Balances, commitments or records are still open. Settle them first.", "financialSettled"],
 "Carry forward each prior open obligation or record its satisfied disposition with evidence.": "Keep each open obligation from the last closeout, or mark it satisfied and say why.", "Carry forward each prior open obligation or document its satisfied disposition": "Keep each open obligation from the last closeout, or mark it satisfied and say why.",
 "Record new evidence before marking a prior continuing obligation satisfied.": "Update the requirement to say how the obligation was satisfied.", "New satisfaction evidence is required for a prior open obligation": "Update the requirement to say how the obligation was satisfied.",
 // Agreements, rates and task orders
 "Complete scope, currency and fee terms required": ["Say where the fee limit comes from.", "feeTerms"],
 "Agreement billing direction requires retained terms evidence": ["Say where the agreement states who bills whom.", "feeTerms"],
 "Retain the source agreement in Documents": ["Choose the agreement.", "sourceDocuments"], "Agreement source document is unavailable": ["Choose an agreement that has its original file.", "sourceDocuments"], "Agreement requires a retained original file in this workspace": ["Choose an agreement that has its original file.", "sourceDocuments"], "Retained agreement required": ["Choose the agreement.", "sourceDocuments"],
 "Task and deliverable must belong to this contract project": "Each task needs a name and a deliverable from this project.", "Unique staff allocations required": "List each person once per task.", "Foreign task staff": LISTED, "Foreign staff rate": [LISTED, "staffId"], "Foreign estimate task": [LISTED, "taskId"],
 "Retained contract currency cannot change; create a separately reconciled agreement": ["The currency of a saved agreement cannot change. Add a separate contract for another currency.", "currency"],
 "Record actual approval evidence": ["Say who approved this and when.", "approvalEvidence"],
 "Rate periods overlap; retain the old rate and choose a nonoverlapping period": ["This person already has a rate for some of these dates. Choose dates after it ends.", "startsOn"],
 "Exact rate and evidence required": ["Enter the hourly rate and where it comes from.", "hourlyRate"], "Dated exact estimate and basis required": "Enter the estimate date and what the estimate is based on.",
 "Approve documented master ceiling and terms before authorizing a task order": "Approve the master agreement's terms first.", "Approved task order has unknown or incompatible fee, currency or authorized period": "An approved task order has no fee, or its currency or dates do not fit the master agreement.",
 "Task order requires a known fee, matching currency and dates within approved master terms": "A task order needs a fee, the master agreement's currency, and dates inside the master agreement.", "Task orders exceed the shared approved master ceiling": "The task orders together are more than the master agreement's maximum.",
 "Select a retained approved task-order baseline with missing authorization metadata": "This task order already has authorized dates.", "Reconcile period, beneficiary and basis against a retained baseline source document": ["Check that the dates are in order and every box is filled in.", "startsOn"],
 "Approve an evidenced baseline before issuing a management snapshot": "Approve a baseline first.",
 "Source changed after cutoff; choose a current cutoff": "A record changed while this was being saved. Try again.", "Legacy invoice or source changed or was deleted after cutoff; use a current cutoff instead of inferring historical source coverage": "A record changed while this was being saved. Try again.",
 // Actual work and costs
 "Source already recorded; correct the existing entry": ["This record ID is already saved. Correct that entry instead.", "sourceKey"], "Source already recorded; map or correct the existing entry": ["This record ID is already saved. Correct that entry instead.", "sourceKey"],
 "Corrections require a reason and unchanged source identity": ["A correction needs a reason, and keeps the same record ID, type and person.", "correctionNote"], "Corrections retain source identity and require a reason": ["A correction needs a reason, and keeps the same record ID and type.", "correctionNote"],
 "Corrections must retain staff, project and contract identity; exclude and remap with reviewed source references": "A correction keeps the same person, project and contract. Exclude this entry and add a new one instead.",
 "Explain the exclusion": ["Say why this is excluded.", "correctionNote"], "Exclusion requires a documented reason": ["Say why this is excluded.", "correctionNote"],
 "Foreign staff attribution": ["Choose the person who did the work.", "staffId"], "Select staff in this workspace": ["Choose the person who did the work.", "staffId"],
 "Daily labor requires hours greater than zero and at most 24": [DAY_HOURS, "hours"], "Invalid exact hours or currency": ["Check the hours and the amount.", "hours"],
 "Document opening coverage and accounting basis": ["An opening balance needs its start, its end and what it is based on. It cannot end after the entry date.", "openingBasis"], "Opening balance requires documented coverage and basis": ["An opening balance needs its start, its end and what it is based on. It cannot end after the entry date.", "openingBasis"],
 "Link documented cash or credit to an issued contract invoice": ["Choose the invoice this payment or credit is for.", "invoiceId"], "Document invoice issue dates before reconciling cash or credits; an event cannot precede that invoice": ["This is before the invoice was sent, or the invoice has no sent date.", "entryDate"],
 "Approved effective cost rate required": ["Choose a cost rate that covers this person and date.", "rateId"], "An approved effective cost rate is required": ["Choose a cost rate that covers this person and date.", "rateId"],
 "Review valuation before approval": ["Enter the cost before you approve this.", "amount"], "Reconcile valuation before approving": ["Enter the cost before you approve this.", "amount"],
 "Approved allocations must total 100 percent": [SHARES, "allocations"], "Allocations must total 100 percent before approval": [SHARES, "allocations"], "Allocation share must be positive basis points": ["Enter a share above 0 and up to 100.", "allocations"], "Allocation share requires positive basis points": ["Enter a share above 0 and up to 100.", "allocations"],
 "Allocate to an approved task and its agreed deliverable": ["Choose a task in the approved agreement.", "allocations"], "Allocation must name an element and task of this revision and project": ["Choose a work element and task from this version of the work program. All shares must be for one project.", "allocations"], "Foreign deliverable allocation": ["Choose a deliverable from the same project.", "allocations"],
 "Other time or payroll exists for this staff date; reconcile overlap explicitly before approval": [OVERLAP, "reconciliationNote"],
 "Time source does not match this contract actual": ["The hours, date and person must match the time entry you chose.", "hours"], "Time source mismatch or already mapped": ["The hours, date, person and contract must match the time entry you chose, and it can be used once.", "timeEntryId"],
 "Spending source does not match this contract actual": ["The amount and date must match the expense you chose.", "amount"], "Expense source mismatch or already mapped": ["The amount, date and project must match the expense you chose, and it can be used once.", "spendEntryId"],
 "Physical source already allocated to a contract actual": "This time or expense is already used by another entry.", "Correct the billed time and invoice relationship before changing hours or date": ["This time has been billed. Correct the invoice first.", "hours"],
 "Use the current matching OWP valuation; correct shared sources in OWP first": ["This must match the work program entry. Correct it in the work program first.", "owpVersionId"], "Shared OWP and contract valuations require the same documented currency; no conversion is inferred": ["The work program and this contract use different currencies.", "owpVersionId"],
 "Contract must belong to the selected project": ["Choose a contract on the same project.", "contractId"], "Foreign project": LISTED, "Select a saved work program for attribution": [LISTED, "revisionId"],
 // Billing
 "Choose unique actuals, exact retention and invoice identity": ["Choose the entries to bill, and enter a retention percent from 0 to 100.", "retentionPercent"], "Approved contract baseline required for billing": "Approve a baseline first.",
 "Reconcile the current shared OWP source before billing": "A work program cost behind one of these entries changed. Correct the entry first.", "Only approved, allocated, unbilled labor and expenses may be billed": "One of these entries has already been billed or is no longer approved. Reload the page and choose again.", "This source is already on an invoice that is not void": "One of these entries is already on another invoice.",
 "Time source already billed": "One of these entries has already been billed.", "Effective billing rate required; internal cost is not a client fee": "One of these people has no billing rate for the date worked. Add it on the Rates tab.",
 // Received invoices and accounting files
 "Only a returned invoice can be corrected by its submitter": "Only a returned invoice can be corrected, by the person who sent it.", "Correction retains invoice identity and currency": ["A correction keeps the same invoice number and currency.", "number"], "Invoice number already received; correct its retained identity": ["This invoice number is already saved. Correct that invoice when it is returned.", "number"],
 "Invoice currency must match the approved agreement": "The invoice currency does not match the approved agreement.", "Match unique existing incurred costs or commitments": "Match this invoice to at least one approved cost or commitment.", "Match the current reviewed source valuation in this contract": "One of the matched costs changed. Reload the page and match again.",
 "Source amount already matched or invoice exceeds documented source": "This is more than is left on one of the matched costs.", "Invoice and matched sources do not reconcile": "The matched amounts must add up to the invoice total.",
 "Retain 1 to 200 accounting rows with unique external identifiers": ["The file needs 1 to 200 rows, each with its own transaction ID.", "file"], "Accounting rows require source identity, currency and exact amounts": ["Each row needs a transaction ID, a record ID, an amount and a currency.", "file"],
 "Accounting discrepancy remains unresolved; correct and review the retained source first": ["The amounts, hours or currency do not match an approved entry. Correct the entry first.", "state"],
 // Remaining work and forecasts
 "Forecast billing terms require a retained approved agreement source": ["Choose the approved agreement and say what it allows.", "billingSourceId"], "Document the agreement terms before forecasting gross billing.": ["Choose the approved agreement and say what it allows.", "billingSourceId"],
 "Schedule task must be active in this assignment": "Choose a task that is still in the approved agreement.", "Schedule staff must be active in the same organization": "Choose people who are still active.", "Capacity must belong to assigned active staff": ["Choose someone assigned to a task on this contract.", "staffId"],
 "Document an ordered capacity period with at most 24 daily hours": ["Check that the dates are in order and the hours are 24 or less.", "startsOn"], "Submit remaining work only for an active staff assignment": ["This person is not assigned to this task.", "staffId"],
 "Complete and consistent remaining-work evidence required": ["Check the dates and hours. Finished work needs a finish date and 0 hours left, and no date can be after the update date.", "hours"], "Reconcile changed or departed staff before review": "This person is no longer assigned to the task. Update the staff list first.",
 "Document exact-version review and any remaining valuation": ["Say what the remaining cost or billing is based on.", "valuationEvidence"],
 "Completed outside review requires actual dates and evidence": "A finished review needs its start, its finish and who did it.", "Completed review dates are reversed or in the future": "Check the finished review's dates. They must be in order and not in the future.",
 "Use unique schedule identities and one work node per task.": "Add only one work item for each task.", "Finish-to-start dependencies form a cycle.": "Two items wait for each other. Change what one of them waits for.",
 // Work program review and adoption
 "Actual dated authority, scope and supporting documents required": ["Enter who decided, the date and the scope, and choose at least one supporting document.", "authority"], "A future event is not recorded evidence": ["This date is in the future. Enter the date the decision was made.", "evidenceDate"],
 "No current assigned review for this actor and revision": "You are not a reviewer of this version. Ask the person who submitted it to assign you.", "Author cannot approve own revision": "You saved this version, so someone else must approve it.", "Assign at least one independent reviewer": ["Choose at least one reviewer.", "reviewerIds"], "Reviewer must be a separate current workspace writer": ["Choose reviewers who can edit this workspace and did not write this version.", "reviewerIds"],
 "Old decisions cannot authorize new content": ["Choose the latest version.", "revisionId"], "An owner or administrator must record authority": OWNER, "Supporting document unavailable or foreign": ["Choose a document that has its original file.", "documentIds"], "This revision is already submitted; save a new revision": "This version is already submitted. Save a new version to submit again.",
 "Resolve open review comments first": "Resolve the open comments first.", "Only comment author or administrator can resolve it": ["Only the person who wrote this comment, or an administrator, can resolve it.", "targetEventId"], "Exact current revision needs completed internal review": "This version must be approved internally first.", "Authority evidence must name the effective adopted revision": ["Choose the adopted version.", "revisionId"],
 "Select an authority record from this revision": ["Choose the decision to withdraw.", "targetEventId"], "Select the current adopted baseline": ["Choose the adopted version.", "revisionId"], "An amendment is already in progress; continue editing the latest revision": "An amendment is already started. Keep editing the latest version.",
 // Period reports, reimbursement and closeout of a work program
 "Select a recorded adopted baseline": ["Choose an adopted version.", "baselineId"], "Period must be within the selected work program": ["The dates must be inside the work program's year.", "startsOn"], "Name and source cutoff at or before now required": ["Choose a time that is not in the future.", "sourceCutoff"], "Return or start a correction before changing this period": "Return this report, or start a corrected version, before you change it.",
 "Progress target is outside the selected baseline": "Choose a work element from the adopted version.", "Duplicate progress targets": "List each work element or task once.", "Dated nonnegative remaining estimates required": "Each progress row needs a date, and its hours and cost cannot be below zero.", "An adopted baseline is required to review a budget report": ["Choose an adopted version.", "baselineId"],
 "Approve or exclude unresolved actuals and allocations before review": "Approve or exclude every draft entry in this period first.", "Reconcile actual allocations with the selected adopted baseline": "Some entries name work that is not in the adopted version. Correct them first.", "Review the exact report before issuing": "Someone must review this report before it is issued.", "Cost rate requires whole cents": ["Enter an amount in whole cents.", "hourlyCost"],
 "Opening balance overlaps detailed incurred costs; reconcile coverage before review": "An opening balance covers the same work as detailed entries. Explain on the opening balance how they were compared.", "Opening coverage must be within the fiscal year and before the reporting period; reconcile a crossing balance before review": "An opening balance must fall inside the program year and end before this period starts.",
 "The baseline adoption was withdrawn after review; return the period and review it again": "The adoption was withdrawn after this review. Return the report and review it again.", "Record eligibility for every incurred source in this period": "Enter eligibility for every cost in this period.", "Exact eligible cost, evidence and funding shares required": "Each cost needs an eligible amount, a reason and its funding shares.",
 "Select approved incurred costs within this report": "Choose approved costs from this report.", "Reviewed positive share, treatment and evidence required": "Each funding share needs an amount above zero and a reason.", "Source cost is already reserved by another reimbursement packet": "Another reimbursement packet already claims one of these costs.", "Source cost changed; correct and reissue the management report": "A cost changed after the report was issued. Issue a corrected report first.",
 "Reconcile and approve the current shared contract cost before packet review": "A contract cost behind this packet changed. Approve it on the contract first.",
};
/** The database's own wording for a value it could not take. It names tables and rules, never a box. */
const DATABASE_WORDING = /violates .* constraint|invalid input (syntax|value)|out of range|value too long/i;
/** A check's own text as the sentence to show, and the box it is about. */
export function plainRefusal(message: string): RefusedEntry {
 const plain = PLAIN_REFUSALS[message];
 if (!plain) return { error: DATABASE_WORDING.test(message) ? "This was not saved because something in it is not allowed. Check each box and try again." : message };
 return typeof plain === "string" ? { error: plain } : { error: plain[0], field: plain[1] };
}

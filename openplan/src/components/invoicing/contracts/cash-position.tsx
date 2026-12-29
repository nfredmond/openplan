import { formatInvoiceFigure } from "@/lib/invoicing/invoice-currency";
import { readDocumentedCash } from "@/lib/invoicing/contracts/cash-summary-server";
import { createClient } from "@/lib/supabase/server";
import { todayInWorkspace } from "@/lib/time/workspace-calendar";
import { splitBalance } from "@/lib/invoicing/contracts/closeout";
import { cents,decimalText } from "@/lib/programs/work-program/reporting";
import { formatMoney } from "@/lib/money/format";
import { isDeadlinePast } from "@/lib/work/deadlines";
const buckets=["Not yet due","1–30 days","31–60 days","61–90 days","Over 90 days","Due date missing"];
/** One money format for the page. Stored hundredths are kept exactly in every currency. */
const money=(amount:bigint,currency:string)=>formatMoney(decimalText(amount),{precision:"hundredths",currency});
/** What an invoice that states no currency shows in place of an open amount once its balance is below zero. */
const below=(position:Parameters<typeof splitBalance>[0])=>{const {overpaid,creditBalance}=splitBalance(position);return [overpaid&&`Overpaid by ${formatInvoiceFigure(overpaid)}`,creditBalance&&`Credit balance of ${formatInvoiceFigure(creditBalance)}`].filter(Boolean).join("; ")||null;};
/** Display exact documented cash and obligations; an invoice status is not a payment event. Aging counts days on the workspace calendar. */
export async function ContractCashPosition({workspaceId,clientId,details=false}:{workspaceId:string;clientId?:string;details?:boolean}){
 const data=await readDocumentedCash(workspaceId),rows=data.rows.filter(r=>!clientId||r.client_id===clientId),positions=data.positions.filter(p=>!clientId||p.clientId===clientId),unknownCurrency=positions.filter(p=>!p.currency||!/^[A-Z]{3}$/.test(p.currency)),restricted=rows.filter(r=>data.restrictedIds.includes(r.id)).length,unread=rows.filter(r=>data.unreadIds.includes(r.id)).length,missing=rows.length-positions.length-restricted+unknownCurrency.length,
  // An invoice with no contract has no settlement record, which is a cause the planner can read and act on.
  unlinked=rows.filter(r=>!r.engagement_id).length,uncounted=missing-unlinked-unread,incomplete=missing+restricted>0,
  changed=uncounted-unknownCurrency.length,
  leftOut=[[unlinked,"with no contract"],[restricted,"you cannot open"],[unread,"that could not be read"],[unknownCurrency.length,"with no currency stated"],[changed,"that changed just now"]].filter(([count])=>Number(count)>0).map(([count,reason])=>`${count} ${reason}`).join(", ");
 const calendar=await todayInWorkspace(await createClient(),workspaceId),{today}=calendar,now=new Date(),totals=new Map<string,{open:bigint;cash:bigint;retention:bigint;disputed:bigint;overpaid:bigint;credit:bigint;aging:bigint[];unassessedDue:number}>();let warnings=0;
 for(const p of positions){
  if(unknownCurrency.includes(p))continue;
  const total=totals.get(p.currency)??{open:BigInt(0),cash:BigInt(0),retention:BigInt(0),disputed:BigInt(0),overpaid:BigInt(0),credit:BigInt(0),aging:buckets.map(()=>BigInt(0)),unassessedDue:0};
  const split=splitBalance(p),due=split.due===null?null:cents(split.due);total.open+=cents(split.open);total.overpaid+=cents(split.overpaid??"0");total.credit+=cents(split.creditBalance??"0");total.cash+=cents(p.payments)-cents(p.refunds);
  // With more paid or credited than the invoice asked for, nothing is left to hold back.
  if(!split.overpaid&&!split.creditBalance){total.retention+=cents(p.retention);total.disputed+=cents(p.disputed);}
  if(due===null)total.unassessedDue++;
  if(due!==null&&due>BigInt(0)){const days=p.dueOn?Math.floor((Date.parse(today)-Date.parse(p.dueOn))/86400000):null;const bucket=days===null||!Number.isFinite(days)?5:!isDeadlinePast(p.dueOn,now,calendar)?0:days<=30?1:days<=60?2:days<=90?3:4;total.aging[bucket]+=due;}
  totals.set(p.currency,total);warnings+=p.warnings.length;
 }
 const explain=details&&!clientId;
 return <section className="space-y-2">
  <h2 className="text-sm font-semibold">Documented client invoice balances</h2>
  {data.failed?<p>{explain?"The complete invoice list could not be read. No total is asserted.":"Balance unavailable."}</p>:!rows.length?<p>No issued client invoices.</p>:<>
   {[...totals].map(([currency,total])=><div key={currency} className="space-y-2"><p className="text-2xl font-semibold">{money(total.open,currency)}{incomplete?" known balance":" open balance"}</p>{total.overpaid>BigInt(0)&&<p className="font-semibold">{money(total.overpaid,currency)} overpaid, to be returned</p>}{total.credit>BigInt(0)&&<p className="font-semibold">{money(total.credit,currency)} credit balance, to be reviewed</p>}{details&&<><p>Documented receipts less refunds: {money(total.cash,currency)}. Retention: {money(total.retention,currency)}. Disputed: {money(total.disputed,currency)}.</p><p>{currency} {total.unassessedDue?"Known currently due amounts":"currently due amounts"} by days after due date, as of {today}</p><dl className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-x-4 gap-y-2 text-sm">{total.aging.map((amount,i)=><div key={buckets[i]}><dt className="text-muted-foreground">{buckets[i]}</dt><dd className="font-semibold tabular-nums">{money(amount,currency)}</dd></div>)}</dl>{total.unassessedDue>0&&<p>{total.unassessedDue===1?"1 invoice has":`${total.unassessedDue} invoices have`} no known amount due yet. Aging is incomplete until retention and disputed amounts are reconciled.</p>}</>}</div>)}
   {details&&unknownCurrency.map(p=><p key={p.id}>{p.number}: no currency stated. {below(p)??`Documented open amount ${formatInvoiceFigure(p.open)}`}; payments {formatInvoiceFigure(p.payments)}; credits {formatInvoiceFigure(p.credits)}; refunds {formatInvoiceFigure(p.refunds)}; retention {formatInvoiceFigure(p.retention)}; disputed {formatInvoiceFigure(p.disputed)}. Kept separately from currency totals.</p>)}
   {explain?<>
    {totals.size>0&&<p>Open balances include retained and disputed amounts. Aging excludes those holds.{[...totals.values()].some(t=>t.overpaid+t.credit>BigInt(0))&&" Overpaid amounts and credit balances are not subtracted from them."}</p>}
    {restricted>0&&<p>You do not have access to {restricted===1?"1 invoice balance":`${restricted} invoice balances`}.</p>}
    {unlinked>0&&<p>{unlinked===1?"1 invoice has no contract, so its balance is":`${unlinked} invoices have no contract, so their balances are`} not included.</p>}
    {unread>0&&<p>The {unread===1?"balance of 1 invoice":`balances of ${unread} invoices`} could not be read. Reload to try again.</p>}
    {uncounted>0&&<p>{uncounted===1?"1 invoice is":`${uncounted} invoices are`} not included: no currency is stated, or the invoice changed while this page loaded. Reload to check again.</p>}
   </>:null}
   {incomplete&&<p>{explain?"A complete balance is unavailable.":`Balance ${totals.size?"incomplete":"unavailable"}. Invoices left out: ${leftOut}.`}</p>}
   {warnings>0&&<p>{details?`${warnings} unresolved financial ${warnings===1?"comparison needs":"comparisons need"} review in invoice settlement.`:"Some invoices need review."}</p>}
  </>}
 </section>;
}

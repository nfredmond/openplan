import { formatInvoiceFigure } from "@/lib/invoicing/invoice-currency";
import { readDocumentedCash } from "@/lib/invoicing/contracts/cash-summary-server";
import { createClient } from "@/lib/supabase/server";
import { todayInWorkspace } from "@/lib/time/workspace-calendar";
import { cents,decimalText } from "@/lib/programs/work-program/reporting";
import { formatMoney } from "@/lib/money/format";
const buckets=["Not yet due","1–30 days","31–60 days","61–90 days","Over 90 days","Due date missing"];
/** One money format for the page. Stored hundredths are kept exactly in every currency. */
const money=(amount:bigint,currency:string)=>formatMoney(decimalText(amount),{precision:"hundredths",currency});
/** Display exact documented cash and obligations; an invoice status is not a payment event. Aging counts days on the workspace calendar. */
export async function ContractCashPosition({workspaceId,clientId,details=false}:{workspaceId:string;clientId?:string;details?:boolean}){
 const data=await readDocumentedCash(workspaceId),rows=data.rows.filter(r=>!clientId||r.client_id===clientId),positions=data.positions.filter(p=>!clientId||p.clientId===clientId),unknownCurrency=positions.filter(p=>!p.currency||!/^[A-Z]{3}$/.test(p.currency)),restricted=rows.filter(r=>data.restrictedIds.includes(r.id)).length,missing=rows.length-positions.length-restricted+unknownCurrency.length,incomplete=missing+restricted>0;
 const {today}=await todayInWorkspace(await createClient(),workspaceId),totals=new Map<string,{open:bigint;cash:bigint;retention:bigint;disputed:bigint;refundObligation:bigint;aging:bigint[];unassessedDue:number}>();let warnings=0;
 for(const p of positions){
  if(unknownCurrency.includes(p))continue;
  const total=totals.get(p.currency)??{open:BigInt(0),cash:BigInt(0),retention:BigInt(0),disputed:BigInt(0),refundObligation:BigInt(0),aging:buckets.map(()=>BigInt(0)),unassessedDue:0};
  const open=cents(p.open),due=p.currentlyDue===null?null:cents(p.currentlyDue);total.open+=open;total.cash+=cents(p.payments)-cents(p.refunds);total.retention+=cents(p.retention);total.disputed+=cents(p.disputed);if(open<BigInt(0))total.refundObligation-=open;
  if(due===null)total.unassessedDue++;
  if(due!==null&&due>BigInt(0)){const days=p.dueOn?Math.floor((Date.parse(today)-Date.parse(p.dueOn))/86400000):null;const bucket=days===null||!Number.isFinite(days)?5:days<=0?0:days<=30?1:days<=60?2:days<=90?3:4;total.aging[bucket]+=due;}
  totals.set(p.currency,total);warnings+=p.warnings.length;
 }
 const explain=details&&!clientId;
 return <section className="space-y-2">
  <h2 className="text-sm font-semibold">Documented client invoice balances</h2>
  {data.failed?<p>{explain?"The complete invoice list could not be read. No total is asserted.":"Balance unavailable."}</p>:!rows.length?<p>No issued client invoices.</p>:<>
   {[...totals].map(([currency,total])=><div key={currency} className="space-y-2"><p className="text-2xl font-semibold">{money(total.open,currency)}{incomplete?" known balance":" open balance"}</p>{details&&<><p>Documented receipts less refunds: {money(total.cash,currency)}. Retention: {money(total.retention,currency)}. Disputed: {money(total.disputed,currency)}. Refund obligations: {money(total.refundObligation,currency)}.</p><div className="overflow-x-auto"><table className="w-full text-sm"><caption className="text-left">{currency} {total.unassessedDue?"Known currently due amounts":"currently due amounts"} by days after due date, as of {today}</caption><thead><tr>{buckets.map(b=><th className="p-2 text-left" key={b}>{b}</th>)}</tr></thead><tbody><tr>{total.aging.map((amount,i)=><td className="p-2" key={buckets[i]}>{money(amount,currency)}</td>)}</tr></tbody></table></div>{total.unassessedDue>0&&<p>{total.unassessedDue===1?"1 invoice has":`${total.unassessedDue} invoices have`} unassessed amounts currently due. Aging is incomplete until their hold allocation is reconciled.</p>}</>}</div>)}
   {details&&unknownCurrency.map(p=><p key={p.id}>{p.number}: currency unknown. Documented open amount {formatInvoiceFigure(p.open)}; payments {formatInvoiceFigure(p.payments)}; credits {formatInvoiceFigure(p.credits)}; refunds {formatInvoiceFigure(p.refunds)}; retention {formatInvoiceFigure(p.retention)}; disputed {formatInvoiceFigure(p.disputed)}. Kept separately from currency totals.</p>)}
   {explain?<>
    {totals.size>0&&<p>Open balances include retained and disputed amounts. Aging excludes those holds. Refund obligations stay separate from amounts to collect.</p>}
    {restricted>0&&<p>You do not have access to {restricted===1?"1 invoice balance":`${restricted} invoice balances`}.</p>}
    {missing>0&&<p>{missing===1?"1 invoice has":`${missing} invoices have`} unassessed currency or settlement, or changed during reading.</p>}
   </>:null}
   {incomplete&&<p>{explain?"A complete balance is unavailable.":totals.size?"Balance incomplete.":"Balance unavailable."}</p>}
   {warnings>0&&<p>{details?`${warnings} unresolved financial comparisons need review in invoice settlement.`:"Some invoices need review."}</p>}
  </>}
 </section>;
}

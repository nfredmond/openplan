import { decimal, cents, decimalText } from "@/lib/programs/work-program/reporting";
import { currentActuals, reconcileContract } from "./reconciliation";
import type { ActualVersion,ContractCommand,ContractState } from "./schema";
import type { CloseoutCommand,CloseoutPosition,InvoicePosition,SettlementVersion } from "./closeout-schema";
export function currentSettlementEvents(versions:SettlementVersion[],asOf="9999-12-31"){
 const latest=new Map<string,SettlementVersion>();for(const v of versions)if(!latest.has(v.content.eventId)||latest.get(v.content.eventId)!.version<v.version)latest.set(v.content.eventId,v);
 return [...latest.values()].filter(v=>v.content.state==="recorded"&&v.content.date<=asOf);
}
export const paidButOpen="The invoice is marked paid, but its payments leave an open balance.";
const amountMissing="An earlier payment or credit has no amount.",sourceChanged="A linked payment or credit changed or is missing.";
const datesMissing="The invoice was sent without all its dates. Void it and issue a corrected one.";
const holdsUnresolved="The amount due now is not known: retained and disputed amounts overlap or exceed the open balance. A payment does not release either one.",holdsOverBalance="Retention and disputed amounts are more than the open balance.";
/** Invoice obligations and cash events stay separate from incurred cost and gross contract fee. */
export function settlementPosition(state:ContractState,asOf="9999-12-31"):InvoicePosition[]{
 const events=currentSettlementEvents(state.closeout?.settlements??[],asOf),actuals=currentActuals(state.actuals,asOf).filter(a=>a.command.status==="approved");
 const received=new Map<string,NonNullable<ContractState["receivedInvoices"]>[number]>();for(const i of state.receivedInvoices??[])if(!received.has(i.invoice_id)||received.get(i.invoice_id)!.version<i.version)received.set(i.invoice_id,i);
 const invoices=[...state.invoices.filter(i=>["sent","paid"].includes(i.status)&&(!i.invoice_date||i.invoice_date<=asOf)&&(!i.sent_date||i.sent_date<=asOf)).map(i=>({id:i.id,direction:"outgoing" as const,number:i.invoice_number,currency:i.currency_code??"unassessed",version:i.updated_at,legacyStatus:i.status,datesKnown:!!i.invoice_date&&!!i.sent_date,gross:i.subtotal_amount,initialRetention:i.retention_amount})),...[...received.values()].filter(i=>i.state==="approved"&&i.content.date<=asOf).map(i=>({id:i.invoice_id,direction:"received" as const,number:i.content.number,currency:i.content.currency,version:String(i.version),legacyStatus:i.state,datesKnown:true,gross:i.content.total,initialRetention:"0.00"}))];
 return invoices.map(invoice=>{
  let payments=BigInt(0),credits=BigInt(0),refunds=BigInt(0),adjustments=BigInt(0),retention=cents(invoice.initialRetention),disputed=BigInt(0);const warnings:string[]=[],seen=new Set<string>();
  const legacy=actuals.filter(a=>a.command.invoiceId===invoice.id&&["payment","credit"].includes(a.command.category));
  for(const a of legacy){if(a.amount===null){warnings.push(amountMissing);continue;}seen.add(a.entry_id);if(a.command.category==="payment")payments+=cents(a.amount);else credits+=cents(a.amount);}
  for(const event of events.filter(e=>e.content.invoiceId===invoice.id&&e.content.direction===invoice.direction)){
   const e=event.content;if(e.currency!==invoice.currency)throw new Error("Settlement currency differs from its invoice.");
   // A sent invoice of ours is kept as issued: only its status and paid date can change, and neither touches an entry.
   if(invoice.direction==="received"&&e.invoiceVersion!==invoice.version)warnings.push("The invoice changed after a settlement entry was saved. Check that entry.");
   if(e.legacyActualId){const source=legacy.find(a=>a.entry_id===e.legacyActualId);if(!source||source.command.category!==e.kind||source.amount===null||cents(source.amount)!==cents(e.amount))warnings.push(sourceChanged);else if(seen.has(e.legacyActualId)){seen.delete(e.legacyActualId);}else throw new Error("A legacy settlement source was linked twice.");continue;}
   const amount=cents(e.amount);
   if(e.kind==="payment")payments+=amount;else if(e.kind==="credit")credits+=amount;else if(e.kind==="refund")refunds+=amount;else if(e.kind==="adjustment_debit")adjustments+=amount;else if(e.kind==="adjustment_credit")adjustments-=amount;else if(e.kind==="retention_hold")retention+=amount;else if(e.kind==="retention_release")retention-=amount;else if(e.kind==="dispute_open")disputed+=amount;else disputed-=amount;
  }
  if(retention<BigInt(0)||disputed<BigInt(0)||refunds>payments)warnings.push("A release or refund is more than the amount held or paid.");
  const open=cents(invoice.gross)+adjustments-credits-payments+refunds;
  if(!/^[A-Z]{3}$/.test(invoice.currency))warnings.push("The invoice states no valid currency. Correct the issued invoice before recording it as settled.");
  if(!invoice.datesKnown)warnings.push(datesMissing);
  if(invoice.legacyStatus==="paid"&&open!==BigInt(0))warnings.push(paidButOpen);
  const unresolvedHolds=(state.schemaVersion??0)>=7&&((retention>BigInt(0)&&disputed>BigInt(0))||retention+disputed>(open>BigInt(0)?open:BigInt(0)));
  if(unresolvedHolds)warnings.push(holdsUnresolved);
  else if(retention+disputed>(open>BigInt(0)?open:BigInt(0)))warnings.push(holdsOverBalance);
  return {...invoice,payments:decimalText(payments),credits:decimalText(credits),refunds:decimalText(refunds),adjustments:decimalText(adjustments),retention:decimalText(retention),disputed:decimalText(disputed),open:decimalText(open),currentlyDue:unresolvedHolds?null:decimalText(open-retention-disputed),warnings:[...new Set(warnings)]};
 });
}
/**
 * What is left to collect or pay on an invoice, and apart from it money to return and a credit balance. Only cash can
 * be returned, so money to return is never more than payments less refunds: the rest of a negative balance is credits
 * and adjustments larger than the invoice. A position keeps one signed figure, and closeouts and snapshots store it
 * that way, so every screen and total splits it here.
 */
export function splitBalance(position:Pick<InvoicePosition,"open"|"currentlyDue"|"payments"|"refunds"|"warnings">){
 const zero=BigInt(0),open=cents(position.open),over=open<zero?-open:zero,kept=cents(position.payments)-cents(position.refunds),back=kept<=zero?zero:kept<over?kept:over;
 const overpaid=back>zero?decimalText(back):null,creditBalance=over>back?decimalText(over-back):null;
 return open<zero?{open:"0.00",due:"0.00",overpaid,creditBalance,warnings:position.warnings.filter(w=>![paidButOpen,holdsUnresolved,holdsOverBalance].includes(w))}:{open:position.open,due:position.currentlyDue,overpaid,creditBalance,warnings:position.warnings};
}
/** Whether a payment or credit is missing from the totals, so they are not the whole record. */
export const cashIncomplete=(position:InvoicePosition)=>position.warnings.some(w=>w===amountMissing||w===sourceChanged);
/** What a paper copy can say is due: nothing, when an entry behind the balance is missing, unread or unresolved. */
export function printableBalance(position:InvoicePosition){
 const held=cents(position.retention)!==BigInt(0)||cents(position.disputed)!==BigInt(0);
 if(position.currentlyDue===null||(held&&cents(position.currentlyDue)<BigInt(0))||position.warnings.some(w=>w!==paidButOpen&&w!==datesMissing))return null;
 return splitBalance(position);
}
/**
 * The invoice a save would take below zero, or null. That happens, so the form asks before it saves one. `open` is the
 * balance today, with every saved entry counted: only the balance after the save counts a correction in place of its entry.
 */
export function overpaymentFrom(state:ContractState,command:ContractCommand):{number:string;currency:string;open:string;overpaid:string|null;creditBalance:string|null;disputed?:string}|null{
 let invoiceId:string|null,saved:ContractState;
 if(command.kind==="settlement"){
  const amount=decimal.safeParse(command.content.amount);if(!amount.success)return null;
  invoiceId=command.content.invoiceId;const closeout=state.closeout;if(!closeout)return null;
  const others=closeout.settlements.filter(v=>v.content.eventId!==command.content.eventId),entry:SettlementVersion={id:command.requestId,version:command.expectedVersion+1,content:{...command.content,amount:amount.data},source_receipt:{id:command.content.documentId,checksum:"",storageRef:"",bytes:null},created_at:""};
  saved={...state,closeout:{...closeout,settlements:[...others,entry]}};
 }else if(command.kind==="actual"&&["payment","credit"].includes(command.category)){
  const amount=decimal.nullable().safeParse(command.amount);if(!amount.success)return null;
  invoiceId=command.invoiceId??null;
  const others=state.actuals.filter(v=>v.entry_id!==command.entryId),entry:ActualVersion={id:command.requestId,entry_id:command.entryId,version:command.expectedVersion+1,command,amount:amount.data,hours:null,allocations:[],time_entry_id:null,spend_entry_id:null,created_at:""};
  saved={...state,actuals:[...others,entry]};
 }else return null;
 const find=(s:ContractState)=>settlementPosition(s).find(i=>i.id===invoiceId);
 try{
  const before=find(state),after=find(saved);if(!before||!after)return null;
  if(command.kind==="settlement"&&command.content.kind==="dispute_open"&&cents(after.disputed)>cents(before.disputed)&&cents(after.disputed)>cents(splitBalance(after).open)){
   return {number:after.number,currency:after.currency,open:splitBalance(after).open,disputed:after.disputed,overpaid:null,creditBalance:null};
  }
  if(cents(after.open)>=cents(before.open))return null;
  const {overpaid,creditBalance}=splitBalance(after);return overpaid||creditBalance?{number:after.number,currency:after.currency,open:splitBalance(before).open,overpaid,creditBalance}:null;
 }catch{return null;}// An amount or link the server refuses. It says why.
}
export function closeoutPosition(state:ContractState,command:CloseoutCommand):CloseoutPosition{
 const previous=state.closeout?.versions.filter(v=>v.state==="closed").at(-1);
 for(const obligation of previous?.content.request.obligations??[]){
  if(obligation.status!=="open")continue;
  const disposition=command.obligations.find(o=>o.id===obligation.id);
  if(!disposition)throw new Error("Carry forward each prior open obligation or record its satisfied disposition with evidence.");
  if(disposition.status==="satisfied"&&disposition.basis===obligation.basis)throw new Error("Record new evidence before marking a prior continuing obligation satisfied.");
 }
 const reconciled=reconcileContract(state,{asOf:command.asOf}),invoices=settlementPosition(state,command.asOf),warnings:string[]=[],latest=new Map<string,NonNullable<ContractState["closeout"]>["deliverableEvents"][number]>();
 for(const event of state.closeout?.deliverableEvents??[])if(!latest.has(event.deliverable_id)||latest.get(event.deliverable_id)!.version<event.version)latest.set(event.deliverable_id,event);
 const tasks=reconciled.baseline?.content.tasks??[],workAccepted=tasks.length>0&&tasks.every(t=>t.deliverableId&&latest.get(t.deliverableId)?.state==="accepted"&&latest.get(t.deliverableId)!.date<=command.asOf);
 const currentReceived=new Map<string,NonNullable<ContractState["receivedInvoices"]>[number]>();for(const i of (state.receivedInvoices??[]).toSorted((a,b)=>a.version-b.version))currentReceived.set(i.invoice_id,i);
 const noTasks="This contract has no approved tasks. Approve a baseline with tasks and record acceptance of their deliverables.";
 if(!command.coverageComplete||reconciled.unresolved.length||state.unmappedTime.length||state.unmappedSpend.length||state.unmappedSpendCount)warnings.push("Some time or costs are not on this contract yet, or need review.");
 if([...currentReceived.values()].some(i=>i.state!=="approved")||state.invoices.some(i=>i.status==="draft"))warnings.push("Some invoices are drafts or not approved yet.");
 if(state.invoices.some(i=>!["draft","sent","paid","void"].includes(i.status)))warnings.push("An invoice has a status OpenPlan does not know.");
 if(state.invoices.some(i=>i.status!=="void"&&((i.invoice_date&&i.invoice_date>command.asOf)||(i.sent_date&&i.sent_date>command.asOf)))||currentActuals(state.actuals).some(a=>a.command.status!=="excluded"&&a.command.entryDate>command.asOf)||currentSettlementEvents(state.closeout?.settlements??[]).some(e=>e.content.date>command.asOf)||[...currentReceived.values()].some(i=>i.content.date>command.asOf))warnings.push("Some costs, invoices or payments are dated after the closeout date.");
 if(invoices.some(i=>i.open!=="0.00"||i.retention!=="0.00"||i.disputed!=="0.00"||i.warnings.length))warnings.push("Some invoices still have a balance, retention, a dispute or a warning.");
 if(reconciled.total.commitments!=="0.00")warnings.push("Some commitments are still open.");
 const financialSettled=warnings.length===0;
 if(!workAccepted)warnings.unshift(tasks.length?"Some approved tasks have no accepted deliverable.":noTasks);
 if(command.workAccepted&&!tasks.length)throw new Error(noTasks);
 if(command.workAccepted&&!workAccepted)throw new Error("Work acceptance cannot be claimed until each approved task has an authorized accepted deliverable.");
 if(command.financialSettled&&!financialSettled)throw new Error("Financial settlement cannot be claimed with unresolved source coverage, balances or commitments.");
 const authorizedCost=reconciled.baseline?.content.cost??null;
 return {invoices,workAccepted,financialSettled,incurred:reconciled.total.incurred,authorizedCost,underspend:authorizedCost===null?null:decimalText(cents(authorizedCost)-cents(reconciled.total.incurred)),commitments:reconciled.total.commitments,warnings,openObligations:command.obligations.filter(o=>o.status==="open").length};
}

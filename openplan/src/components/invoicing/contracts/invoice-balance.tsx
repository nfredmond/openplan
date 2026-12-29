import { formatInvoiceMoney } from "@/lib/invoicing/invoice-currency";
import Link from "next/link";
import { assignmentInvoicePositionRestricted, readAssignmentInvoicePosition } from "@/lib/invoicing/contracts/invoice-position-server";
import { formatMoney } from "@/lib/money/format";
export async function InvoiceBalance({engagementId,invoiceId}:{engagementId:string;invoiceId:string}){
 const positions=await readAssignmentInvoicePosition(engagementId),position=positions?.find(i=>i.id===invoiceId&&i.direction==="outgoing");
 const restricted=!position&&await assignmentInvoicePositionRestricted(engagementId);
 // An invoice whose currency is not a known code keeps its plain figures rather than borrowing a dollar sign.
 const money=(amount:string)=>position&&/^[A-Z]{3}$/.test(position.currency??"")?formatMoney(amount,{precision:"hundredths",currency:position.currency}):formatInvoiceMoney(amount,position?.currency==="unassessed"?null:position?.currency);
 return <div className="mt-2 space-y-1 text-sm">{position?<><p>Documented open balance {money(position.open)}; currently due {position.currentlyDue===null?"not known yet":money(position.currentlyDue)}; retained {money(position.retention)}; disputed {money(position.disputed)}.</p>{position.warnings.map(w=><p key={w}>{w}</p>)}</>:<p>{restricted?"You do not have access to this contract's invoice balance.":positions?"No balance is recorded for this invoice yet.":"This invoice's balance could not be read. Reload to try again."}</p>}{/* A refused reader gets a 404 from the settlement page, so the link is not offered. */}{!restricted&&<Link className="underline" href={`/invoicing/engagements/${engagementId}?tab=settlement`}>Review invoice settlement</Link>}</div>;
}

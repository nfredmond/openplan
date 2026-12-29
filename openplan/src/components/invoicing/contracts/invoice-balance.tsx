import { contractMoney } from "@/lib/invoicing/contracts/money";
import { splitBalance } from "@/lib/invoicing/contracts/closeout";
import Link from "next/link";
import { assignmentInvoicePositionRestricted, readAssignmentInvoicePosition } from "@/lib/invoicing/contracts/invoice-position-server";
export async function InvoiceBalance({engagementId,invoiceId}:{engagementId:string;invoiceId:string}){
 const positions=await readAssignmentInvoicePosition(engagementId),position=positions?.find(i=>i.id===invoiceId&&i.direction==="outgoing");
 const restricted=!position&&await assignmentInvoicePositionRestricted(engagementId);
 const split=position&&splitBalance(position);
 const money=(amount:string)=>contractMoney(amount,position?.currency||"unassessed");
 return <div className="mt-2 space-y-1 text-sm">{position&&split?<><p>Documented open balance {money(split.open)}; {split.overpaid&&`overpaid by ${money(split.overpaid)}; `}currently due {split.due===null?"not known yet":money(split.due)}; retained {money(position.retention)}; disputed {money(position.disputed)}.</p>{split.warnings.map(w=><p key={w}>{w}</p>)}</>:<p>{restricted?"You do not have access to this contract's invoice balance.":positions?"No balance is recorded for this invoice yet.":"This invoice's balance could not be read. Reload to try again."}</p>}{/* A refused reader gets a 404 from the settlement page, so the link is not offered. */}{!restricted&&<Link className="underline" href={`/invoicing/engagements/${engagementId}?tab=settlement`}>Review invoice settlement</Link>}</div>;
}

import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ManagementForm } from "@/components/invoicing/contracts/management-forms";
import { emptyActual } from "@/components/invoicing/contracts/actual-form";
import { deliveryFixture } from "./fixtures/contract-delivery";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import type { ContractState } from "@/lib/invoicing/contracts/schema";

vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams()}));
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it("needs a due date, or a plain choice of none, before it prepares a bill",async()=>{
 const {state}=deliveryFixture(),send=vi.fn(async()=>true);
 const {container}=render(<ManagementForm kind="bill" state={state} busy={false} send={send}/>);
 const due=()=>screen.getByLabelText<HTMLInputElement>("Payment due date"),none=()=>screen.getByLabelText<HTMLInputElement>("No due date");
 const submit=()=>fireEvent.submit(container.querySelector("form")!);
 expect(due()).toBeRequired();
 fireEvent.change(due(),{target:{value:"2026-02-01"}});
 submit();
 await waitFor(()=>expect(send).toHaveBeenLastCalledWith(expect.objectContaining({dueDate:"2026-02-01"})));
 await waitFor(()=>expect(due()).toHaveValue(""));
 fireEvent.change(due(),{target:{value:"2026-02-01"}});
 fireEvent.click(none());
 expect(due()).toBeDisabled();
 expect(due()).toHaveValue("");
 submit();
 await waitFor(()=>expect(send).toHaveBeenLastCalledWith(expect.objectContaining({dueDate:null})));
 // The next bill is asked again.
 await waitFor(()=>expect(due()).toBeRequired());
});
it("leaves drafts out, restores voided work and totals fees at the client rate", () => {
 const {state, staff} = deliveryFixture();
 state.rates.push({ id:"rate", staff_id:staff, basis:"billing", starts_on:"2026-01-01", ends_on:"2026-01-01", hourly_rate:"10.01", source_reference:"Agreement" });
 for (const id of ["draft","void","time"]) {
   state.actuals.push({id, entry_id:id, version:1, amount:"22.99", hours:"1.50", created_at:"", allocations:[], time_entry_id:null, spend_entry_id:null,
     command:{...emptyActual(staff),entryDate:"2026-01-01",description:id,category:id==="time"?"labor":"expense",status:"approved"}});
   if (id==="time") continue;
   state.invoices.push({id,status:id,invoice_number:id,subtotal_amount:"22.99",retention_amount:"0",currency_code:"USD",invoice_date:null,sent_date:null,updated_at:""});
   state.billingSources.push({id,entry_id:id,invoice_id:id,actual_version_id:id,billing_rate_id:null,lines:[]});
 }
 const send=vi.fn(async()=>false);
 const {container}=render(<ManagementForm kind="bill" state={state} busy={false} send={send}/>);
 expect(screen.getAllByRole("checkbox",{name:/·/})).toHaveLength(2);
 fireEvent.click(screen.getByLabelText(/void.*\$22.99/));
 fireEvent.click(screen.getByLabelText(/time.*\$15.02/));
 expect(screen.getByText(/Selected.*\$38.01/)).toBeTruthy();
 fireEvent.submit(container.querySelector("form")!);
 expect(send).toHaveBeenCalledWith(expect.objectContaining({entryIds:["void","time"],reviewed:{baselineId:state.baselines[0].id,versionIds:["void","time"],total:"38.01"}}));
});

/** The contract page over a server that answers one bill with `answer`, then serves `later`. */
async function page(answer:(later:ContractState)=>Response,reloads=true){
 const {state,staff}=deliveryFixture();state.role="finance";
 const entry=(id:string,version:number,amount:string)=>({id:`${id}-${version}`,entry_id:id,version,amount,hours:null,created_at:"",allocations:[],time_entry_id:null,spend_entry_id:null,command:{...emptyActual(staff),entryDate:"2026-01-01",description:id,category:"expense" as const,status:"approved" as const}});
 state.actuals=[entry("maps",1,"100.00"),entry("printing",1,"20.00")];
 const later=structuredClone(state);later.actuals.push(entry("maps",2,"150.00"));
 const sent:Record<string,unknown>[]=[];
 vi.stubGlobal("fetch",vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==="POST"){sent.push(JSON.parse(String(init.body)));return answer(later);}
  return String(url).endsWith("/jobs")?Response.json([]):reloads?Response.json(later):Response.json({error:"Unavailable"},{status:503});
 }));
 render(<ContractManagement userId="planner" initial={state}/>);
 fireEvent.click(screen.getByRole("button",{name:"Billing"}));
 fireEvent.change(screen.getByLabelText("Invoice number"),{target:{value:"INV-7"}});
 fireEvent.click(screen.getByLabelText(/maps/));fireEvent.click(screen.getByLabelText(/printing/));
 expect(screen.getByText(/Selected.*\$120.00/)).toBeInTheDocument();
 fireEvent.submit(screen.getByLabelText<HTMLInputElement>("Invoice number").form!);
 await waitFor(()=>expect(sent).toHaveLength(1));
 return {sent,later};
}
const CHANGED="An entry changed since you opened this. Check the new total.";
const changed=()=>Response.json({error:CHANGED},{status:409});
it("shows the new total for the same choices when an entry changed, and bills that one next",async()=>{
 const {sent}=await page(changed);
 expect(await screen.findByRole("alert")).toHaveTextContent(CHANGED);
 expect(screen.getByText(/Selected.*\$170.00/)).toBeInTheDocument();
 expect(screen.getByLabelText("Invoice number")).toHaveValue("INV-7");
 expect(screen.getByLabelText(/maps/)).toBeChecked();expect(screen.getByLabelText(/printing/)).toBeChecked();
 fireEvent.submit(screen.getByLabelText<HTMLInputElement>("Invoice number").form!);
 await waitFor(()=>expect(sent).toHaveLength(2));
 expect(sent[1].reviewed).toMatchObject({versionIds:["maps-2","printing-1"],total:"170.00"});
 expect(sent[1].requestId).not.toBe(sent[0].requestId);
});
it("says to reload when the new total cannot be read",async()=>{
 await page(changed,false);
 expect(await screen.findByRole("alert")).toHaveTextContent(`${CHANGED} The current entries could not be read, so reload the page first.`);
});
it.each([
 ["170.00","USD",/^The draft invoice is for \$170\.00 before retention, not the \$120\.00 you confirmed\. .*Check the draft in Invoicing before you send it\.$/],
 ["120.00","CAD",/^The draft invoice is for CA\$120\.00 before retention, not the \$120\.00 you confirmed\./],
 ["120.00","USD",/^Draft invoice prepared\. Open Invoicing to review and send it\.$/],
])("says what a saved draft of %s %s came to when it is not what was confirmed",async(gross,currency_code,said)=>{
 await page(later=>{later.invoices=[{id:"new",invoice_number:"INV-7",status:"draft",subtotal_amount:gross,retention_amount:"0",currency_code,invoice_date:null,sent_date:null,updated_at:""}];return Response.json({invoiceId:"new",gross,retention:"0.00",net:gross});});
 expect(await screen.findByText(said)).toBeInTheDocument();
 expect(screen.queryAllByText(/^(The draft invoice is for|Draft invoice prepared)/)).toHaveLength(1);
});

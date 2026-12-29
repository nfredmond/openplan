import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ManagementForm } from "@/components/invoicing/contracts/management-forms";
import { emptyActual } from "@/components/invoicing/contracts/actual-form";
import { deliveryFixture } from "./fixtures/contract-delivery";

afterEach(() => { cleanup(); localStorage.clear(); });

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
 render(<ManagementForm kind="bill" state={state} busy={false} send={vi.fn()}/>);
 expect(screen.getAllByRole("checkbox",{name:/·/})).toHaveLength(2);
 fireEvent.click(screen.getByLabelText(/void.*\$22.99/));
 fireEvent.click(screen.getByLabelText(/time.*\$15.02/));
 expect(screen.getByText(/Selected.*\$38.01/)).toBeTruthy();
});

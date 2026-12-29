import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import { deliveryFixture } from "./fixtures/contract-delivery";

vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams()}));
afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals();});

it("compares sent gross billing with the contract limit separately from the baseline",()=>{
 const {state}=deliveryFixture();
 Object.assign(state.engagement,{not_to_exceed_amount:"200.01"});
 state.invoices.push({id:"i",invoice_number:"INV",status:"sent",subtotal_amount:"225.03",retention_amount:"10.00",currency_code:"USD",invoice_date:"2026-01-01",sent_date:"2026-01-01",updated_at:"v"});
 render(<ContractManagement initial={state} userId="planner"/>);
 expect(screen.getByText(/Not-to-exceed.*\$200.01.*\$25.02 over/)).toBeTruthy();
});
it("shows the limit alone, in the baseline's currency, until an invoice counts",()=>{
 const {state}=deliveryFixture();
 Object.assign(state.engagement,{not_to_exceed_amount:"200000"});
 state.baselines[0].content.currency="CAD";
 const invoice=(status:string,currency_code:string|null)=>({id:"i",invoice_number:"INV",status,subtotal_amount:"1.00",retention_amount:"0.00",currency_code,invoice_date:"2026-01-01",sent_date:"2026-01-01",updated_at:"v"});
 for(const invoices of [[],[invoice("void","EUR")]]){
  state.invoices=invoices;
  render(<ContractManagement initial={state} userId="planner"/>);
  expect(screen.getByText(/^Not-to-exceed/)).toHaveTextContent(/^Not-to-exceed: CA\$200,000.00\.$/);
  cleanup();
 }
 // An invoice that states no currency still cannot be compared.
 state.invoices=[invoice("sent",null)];
 render(<ContractManagement initial={state} userId="planner"/>);
 expect(screen.getByText(/^Not-to-exceed/)).toHaveTextContent("Check invoice currencies and amounts before comparing billing.");
});
it("shows the unassigned fee without blocking edits or treating blank as zero",()=>{
 const {state}=deliveryFixture();
 state.baselines[0].content.fee="1050.22";
 render(<ContractManagement initial={state} userId="planner"/>);
 fireEvent.click(screen.getByRole("button",{name:"Baselines"}));
 expect(screen.getAllByText("Task fees are $50.22 less than the approved fee.")).toHaveLength(2);
 const input=document.querySelector('input[name="fee"]')!;
 fireEvent.change(input,{target:{value:"$1,000.00"}});
 expect(screen.getAllByText(/Task fees are/)).toHaveLength(1);
 fireEvent.change(input,{target:{value:""}});
 expect(screen.getAllByText(/Task fees are/)).toHaveLength(1);
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import { budgetGaps } from "@/lib/invoicing/contracts/baseline-budget";
import type { ContractBaseline } from "@/lib/invoicing/contracts/schema";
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
it("says what stops a proposal and how to fix it before anyone presses Approve",()=>{
 const {state}=deliveryFixture();
 state.role="finance";state.baselines[0].state="proposed";
 const content=state.baselines[0].content,show=()=>{render(<ContractManagement initial={state} userId="planner"/>);fireEvent.click(screen.getByRole("button",{name:"Baselines"}));};
 show();
 expect(screen.queryByRole("alert")).toBeNull();
 cleanup();
 content.fee="1765.50";
 show();
 expect(screen.getByRole("alert")).toHaveTextContent(/^Task fees are \$765\.50 less than the approved fee\. Change these amounts, save a new proposal, then approve it\.$/);
 // The database still decides, so the button stays.
 expect(screen.getByRole("button",{name:"Approve baseline"})).toBeEnabled();
});
describe("where a baseline does not add up, as the database rules it",()=>{
 const gaps=(change:(content:ContractBaseline)=>void)=>{const {content}=deliveryFixture().state.baselines[0];change(content);return budgetGaps(content);};
 it.each<[string,(content:ContractBaseline)=>void,string[]]>([
  ["everything adds up",()=>{},[]],
  ["the same amount typed another way",c=>{c.fee="$1,000";},[]],
  ["one cent over",c=>{c.tasks[0].fee="1000.01";},["Task fees are $0.01 more than the approved fee."]],
  ["costs and hours",c=>{c.cost="600.00";c.hours="17.5";},["Task costs are $100.00 less than the internal cost budget.","Task hours are 2.50 more than the budget hours."]],
  ["staff above their task",c=>{c.tasks[0].staff[0]={...c.tasks[0].staff[0],hours:"23",cost:"500.01"};},["Staff costs are $0.01 more than the task allows on Synthetic report.","Staff hours are 3 more than the task allows on Synthetic report."]],
  ["staff below their task",c=>{c.tasks[0].staff[0].hours="1";},[]],
  ["no budget to compare with",c=>{c.fee=null;},[]],
  ["a task with no fee yet, and room for one",c=>{c.fee="1500";c.tasks.push({...c.tasks[0],id:"b",fee:null,cost:"0",hours:"0",staff:[]});},[]],
  ["a task with no fee yet, already over",c=>{c.fee="900";c.tasks.push({...c.tasks[0],id:"b",fee:null,cost:"0",hours:"0",staff:[]});},["Task fees are $100.00 more than the approved fee."]],
  ["an amount still being typed",c=>{c.tasks[0].fee="10x";},[]],
 ])("%s",(_name,change,expected)=>expect(gaps(change)).toEqual(expected));
});

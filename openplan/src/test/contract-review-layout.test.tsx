import {afterEach,it,expect,vi} from "vitest";
import {act,render,screen,fireEvent,waitFor,cleanup} from "@testing-library/react";
import {emptyActual} from "@/components/invoicing/contracts/actual-form";
import {deliveryFixture} from "./fixtures/contract-delivery";
import {forecastDelivery} from "@/lib/invoicing/contracts/delivery";
import {ForecastWarnings} from "@/components/invoicing/contracts/forecast-warnings";
import {CalculationJobs} from "@/components/invoicing/contracts/calculation-jobs";
import {ReceivedInvoicePanel} from "@/components/invoicing/contracts/agency-reconciliation";
import {ContractManagement} from "@/components/invoicing/contracts/contract-management";
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams()}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();localStorage.clear();window.history.replaceState({},"","/");});
it("groups repeated warnings while retaining every date, separate cause and affected-record link",()=>{
 const f=deliveryFixture(),result=forecastDelivery(f.state,f.delivery,f.options);result.warnings=[{code:"capacity_conflict",nodeId:f.work,staffId:f.staff,date:"2026-09-08",message:"Synthetic 9 hours reserved against 8 available"},{code:"capacity_conflict",nodeId:f.work,staffId:f.staff,date:"2026-09-10",message:"Synthetic 9 hours reserved against 8 available"},{code:"fee_threat",nodeId:null,staffId:null,date:null,message:"Synthetic fee threatened"}];
 const before=JSON.stringify(result);render(<ForecastWarnings result={result} engagementId={f.state.engagement.id}/>);
 const summary=screen.getByText(/\(2 dates\)/);expect(summary.closest("details")).not.toHaveAttribute("open");fireEvent.click(summary);expect(screen.getByText("2026-09-08")).toBeInTheDocument();expect(screen.getByText("2026-09-10")).toBeInTheDocument();expect(screen.getByText("Synthetic fee threatened")).toBeInTheDocument();expect(screen.getAllByRole("link",{name:"Review Draft"}).map(link=>link.getAttribute("href"))).toContain(`/invoicing/engagements/${f.state.engagement.id}?tab=remaining&section=Capacity`);expect(JSON.stringify(result)).toBe(before);
});
it("keeps failed work and retry visible while completed processing history starts collapsed",async()=>{
 const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>[{id:"done",kind:"forecast",status:"succeeded",attempts:2,failure_detail:null},{id:"failed",kind:"closeout",status:"failed",attempts:1,failure_detail:"Synthetic worker interruption"}]});vi.stubGlobal("fetch",fetcher);const completed=vi.fn().mockResolvedValue(undefined);render(<CalculationJobs engagementId="synthetic" onCompleted={completed}/>);
 await screen.findByText("Completed calculations (1)");expect(screen.getByText("Completed calculations (1)").closest("details")).not.toHaveAttribute("open");expect(screen.getByText("Closeout: needs attention")).toBeVisible();expect(screen.getByText("Synthetic worker interruption")).toBeVisible();fireEvent.click(screen.getByRole("button",{name:"Try again"}));await waitFor(()=>expect(fetcher).toHaveBeenCalledWith('/api/invoicing/engagements/synthetic/management/jobs',expect.objectContaining({method:"POST",body:JSON.stringify({kind:"retry_calculation",jobId:"failed"})})));expect(completed).toHaveBeenCalledOnce();
});
it("never prints the browser's words when a background check of calculations fails",async()=>{
 vi.useFakeTimers();
 try{
  for(const [jobs,said] of [[[],false],[[{id:"waiting",kind:"forecast",status:"queued",attempts:0,failure_detail:null}],true]] as const){
   vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce({ok:true,json:async()=>jobs}).mockRejectedValue(new TypeError("Failed to fetch")));
   const view=render(<CalculationJobs engagementId="synthetic" onCompleted={vi.fn()}/>);
   await act(async()=>{await vi.advanceTimersByTimeAsync(3100);});
   expect(fetch).toHaveBeenCalledTimes(2);expect(view.container).not.toHaveTextContent("Failed to fetch");
   if(said)expect(screen.getByRole("alert")).toHaveTextContent("Could not read the calculation status. Check your connection and try again.");
   else expect(view.container).toBeEmptyDOMElement();
   view.unmount();
  }
 }finally{vi.useRealTimers();}
});
it("says so until a finished calculation's result has loaded, even while later status checks fail",async()=>{
 vi.useFakeTimers();
 try{
  const done={ok:true,json:async()=>[{id:"done",kind:"forecast",status:"succeeded",attempts:1,failure_detail:null}]};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(done).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(done));
  const reload=vi.fn().mockRejectedValueOnce(new Error("Synthetic reload failure")).mockResolvedValue(undefined);
  render(<CalculationJobs engagementId="synthetic" onCompleted={reload}/>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(100);});
  expect(screen.getByText("Completed calculations (1)")).toBeInTheDocument();
  const said="A calculation is done, but the figures on this page could not be updated. OpenPlan will keep trying.";
  expect(screen.getByRole("alert")).toHaveTextContent(said);
  await act(async()=>{await vi.advanceTimersByTimeAsync(3000);});expect(fetch).toHaveBeenCalledTimes(2);expect(screen.getByRole("alert")).toHaveTextContent(said);
  await act(async()=>{await vi.advanceTimersByTimeAsync(3000);});expect(reload).toHaveBeenCalledTimes(2);expect(screen.queryByRole("alert")).toBeNull();
  await act(async()=>{await vi.advanceTimersByTimeAsync(3000);});expect(reload).toHaveBeenCalledTimes(2);
 }finally{vi.useRealTimers();}
});
it("mobile section selectors retain PM permission boundaries and reach the remaining-work form",async()=>{
 const f=deliveryFixture();f.state.delivery=f.delivery;vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:true,json:async()=>[]}));render(<ContractManagement userId="planner" initial={f.state}/>);
 const section=screen.getByLabelText("Contract section");for(const name of ["Rates","Billing","Master terms","Access"])expect(section.querySelector(`option[value="${name}"]`)).toBeNull();fireEvent.change(section,{target:{value:"Remaining work"}});fireEvent.change(screen.getByLabelText("Remaining work section"),{target:{value:"Forecasts"}});expect(screen.getByRole("button",{name:"Calculate forecast"})).toBeInTheDocument();
});

it("does not show a zero cash position when financial source reconciliation fails",()=>{
 const f=deliveryFixture();f.state.invoices=[{id:"synthetic-invoice",invoice_number:"SYNTHETIC",status:"sent",subtotal_amount:"25.00",retention_amount:"0.00",currency_code:"USD",invoice_date:"2026-09-08",sent_date:"2026-09-08",updated_at:"2026-09-08T00:00:00Z"}];
 f.state.closeout={settlements:[{id:"synthetic-event",version:1,created_at:"2026-09-08T00:00:00Z",content:{eventId:"synthetic-event",sourceKey:"SYNTHETIC",direction:"outgoing",invoiceId:"synthetic-invoice",invoiceVersion:"2026-09-08T00:00:00Z",date:"2026-09-08",kind:"payment",amount:"5.00",currency:"CAD",state:"recorded",documentId:"synthetic-source",sourceReference:"Synthetic mismatched currency",correctionEvidence:"",legacyActualId:null},source_receipt:{id:"synthetic-source",checksum:"a".repeat(64),storageRef:"synthetic",bytes:1}}],deliverableEvents:[],versions:[],inputHash:"b".repeat(64)};
 vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:true,json:async()=>[]}));render(<ContractManagement userId="planner" initial={f.state}/>);expect(screen.getByRole("alert")).toHaveTextContent("Settlement currency differs");expect(screen.queryByText("Open invoice balances")).toBeNull();expect(screen.queryByText("Internal cost to date")).toBeNull();
});

it("keeps imported drafts read-only to staff and orders dated sources without mutating history",()=>{
 const f=deliveryFixture();f.state.role="member";
 f.state.actuals=[{id:"later",entry_id:"later",version:1,created_at:"2026-09-08T00:00:00Z",command:{...emptyActual(f.staff),sourceKey:"SYNTHETIC-LATER",entryDate:"2026-09-08",description:"Time recorded by finance",sourceReference:"Ask finance",hours:"2.00"},amount:null,hours:"2.00",allocations:[],time_entry_id:null,spend_entry_id:null,member_can_correct:false},{id:"earlier",entry_id:"earlier",version:1,created_at:"2026-09-08T00:00:00Z",command:{...emptyActual(f.staff),sourceKey:"SYNTHETIC-EARLIER",entryDate:"2026-09-01",description:"Own draft",sourceReference:"Own timesheet",hours:"1.00"},amount:null,hours:"1.00",allocations:[],time_entry_id:null,spend_entry_id:null,member_can_correct:true}];
 const original=JSON.stringify(f.state.actuals);render(<ContractManagement userId="planner" initial={f.state}/>);fireEvent.click(screen.getByRole("button",{name:"Actuals"}));
 const name=f.state.staff[0].name,entries=[`${name} · 2026-09-01 · Own draft`,`${name} · 2026-09-08 · Time recorded by finance`];
 const buttons=screen.getAllByRole("button",{name:/^Correct /});expect(buttons.map(b=>b.getAttribute("aria-label"))).toEqual(entries.map(e=>`Correct ${e}`));expect(buttons[0]).toBeEnabled();expect(buttons[1]).toBeDisabled();expect(screen.getByText("Labor · Draft · 2.00 hours")).toBeInTheDocument();expect(JSON.stringify(f.state.actuals)).toBe(original);
});

it("gives external consultants a My work return path and their invoice submissions",()=>{
 const f=deliveryFixture();f.state.role="consultant";f.state.baselines=[];render(<ContractManagement userId="planner" initial={f.state}/>);expect(screen.getByRole("link",{name:"My work"})).toHaveAttribute("href",`/my-work?workspaceId=${f.state.engagement.workspace_id}`);expect(screen.queryByRole("link",{name:"Project"})).toBeNull();expect(screen.queryByRole("link",{name:"Invoicing register"})).toBeNull();expect(screen.getByRole("button",{name:"Received invoices"})).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Actuals"})).toBeNull();expect(screen.getByText(/Use Received invoices to send an invoice/)).toBeInTheDocument();
});
it("opens the accounting reconciliation form from its My work destination",()=>{
 const f=deliveryFixture();f.state.role="finance";window.history.replaceState({},"","?tab=accounting");vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:true,json:async()=>[]}));render(<ContractManagement userId="planner" initial={f.state}/>);expect(screen.getByRole("heading",{name:"Compare with accounting and payroll"})).toBeInTheDocument();window.history.replaceState({},"","/");
});

it("retained forecast warnings link to affected inputs from the full contract page",()=>{
 const f=deliveryFixture();f.delivery.outsideReservations=[{staffId:f.staff,date:"2026-09-08",hours:"5.00"}];const result=forecastDelivery(f.state,f.delivery,f.options);f.delivery.forecasts=[{id:"reviewed",version:1,input_hash:f.delivery.inputHash,content:{inputs:{synthetic:true},result,reviewEvidence:"Synthetic reviewed forecast",coverageEvidence:"Synthetic complete sources"},created_at:"2026-09-08"}];f.state.delivery=f.delivery;vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:true,json:async()=>[]}));render(<ContractManagement userId="planner" initial={f.state}/>);fireEvent.click(screen.getByRole("button",{name:"Remaining work"}));fireEvent.click(screen.getByRole("button",{name:"Forecasts"}));expect(screen.getAllByRole("link",{name:"Review Draft"}).map(link=>link.getAttribute("href"))).toContain(`/invoicing/engagements/${f.state.engagement.id}?tab=remaining&section=Capacity`);
});

it("keeps closed consultant invoices downloadable while refusing new forms and corrections",()=>{
 const f=deliveryFixture();f.state.role="consultant";f.state.openForWork=false;
 f.state.receivedInvoices=[{id:"version",invoice_id:"invoice",version:2,state:"returned",created_at:"2026-09-08",content:{number:"SYNTHETIC-RETURN",date:"2026-09-08",currency:"USD",total:"25.00",fileId:"synthetic-file",lines:[]},review_note:"Synthetic return"}];
 render(<ReceivedInvoicePanel state={f.state} send={vi.fn()} busy={false}/>);
 expect(screen.getByRole("link",{name:"Download original"})).toHaveAttribute("href",`/api/invoicing/engagements/${f.state.engagement.id}/management/received-file?fileId=synthetic-file`);
 expect(screen.getByRole("status")).toHaveTextContent("This contract is closed");expect(screen.queryByRole("button",{name:"Correct returned invoice"})).toBeNull();expect(screen.queryByRole("button",{name:"Submit invoice"})).toBeNull();
});

it("pages shared warnings and expands their exact dates and affected tasks on demand",()=>{
 const f=deliveryFixture(),result=forecastDelivery(f.state,f.delivery,f.options);
 result.warnings=Array.from({length:51},(_,index)=>({code:"missing_capacity",nodeId:null,nodeMask:"3",staffId:`SYNTHETIC-STAFF-${index}`,date:"2026-09-08",message:`Synthetic warning ${index}`}));
 result.warnings.push({...result.warnings[50],date:"2026-09-10"});
 render(<ForecastWarnings result={result} staff={[{id:"SYNTHETIC-STAFF-50",name:"Synthetic planner",active:true,user_id:null}]}/>);
 expect(screen.queryByText(/Synthetic warning 50/)).toBeNull();fireEvent.click(screen.getByRole("button",{name:"Next warnings"}));
 const summary=screen.getByText(/Synthetic warning 50/);expect(screen.queryByText("2026-09-10")).toBeNull();fireEvent.click(summary);
 expect(screen.getByText("2026-09-08")).toBeInTheDocument();expect(screen.getByText("2026-09-10")).toBeInTheDocument();
 for(const node of result.nodes)expect(screen.getByText(node.title)).toBeInTheDocument();
 expect(screen.getByText("Staff: Synthetic planner")).toBeInTheDocument();
});

it.each([true,false])("recovers a returned invoice without losing later edits (%s)",(edited)=>{
 const f=deliveryFixture();f.state.role="consultant";f.state.openForWork=true;
 const returned={id:"returned-version",invoice_id:"invoice",version:2,state:"returned" as const,created_at:"2026-09-08",content:{number:"SYNTHETIC-RECOVER",date:"2026-09-08",currency:"USD",total:"25.00",fileId:"synthetic-file",lines:[]},review_note:"Synthetic return"};f.state.receivedInvoices=[returned];
 const send=vi.fn(),view=render(<ReceivedInvoicePanel state={f.state} send={send} busy={false}/>);
 fireEvent.click(screen.getByRole("button",{name:"Correct returned invoice"}));expect(screen.getByRole("heading",{name:"Correct returned invoice SYNTHETIC-RECOVER"})).toBeInTheDocument();
 if(edited)fireEvent.change(screen.getByLabelText("Direct cost amount, blank if none"),{target:{value:"$7,000.52"}});
 view.rerender(<ReceivedInvoicePanel state={{...f.state,receivedInvoices:[returned,{...returned,id:"submitted-version",version:3,state:"submitted"}]}} send={send} busy={false}/>);
 if(edited){
  expect(screen.getByLabelText("Direct cost amount, blank if none")).toHaveValue("$7,000.52");
  expect(screen.getByRole("button",{name:"Submit invoice"})).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("Your changes");
  return;
 }
 expect(screen.queryByRole("heading",{name:"Correct returned invoice SYNTHETIC-RECOVER"})).toBeNull();expect(screen.getByRole("heading",{name:"New received invoice"})).toBeInTheDocument();expect(screen.getByLabelText("Invoice number")).toHaveValue("");
});
it("offers finance approval only after the project manager review is recorded",()=>{
 const f=deliveryFixture();f.state.role="owner";f.state.openForWork=true;
 const submitted={id:"submitted-version",invoice_id:"invoice",version:1,state:"submitted" as const,created_at:"2026-09-08",content:{number:"SYNTHETIC-REVIEW",date:"2026-09-08",currency:"USD",total:"25.00",fileId:"synthetic-file",lines:[]},review_note:""};
 const view=render(<ReceivedInvoicePanel state={{...f.state,receivedInvoices:[submitted]}} send={vi.fn()} busy={false}/>);
 const decisions=()=>Array.from(screen.getByLabelText("Review decision for SYNTHETIC-REVIEW").querySelectorAll("option")).map(option=>option.getAttribute("value"));
 expect(decisions()).toEqual(["reviewed","returned"]);
 expect(screen.queryByText("Match this invoice to approved costs. Finance needs this to approve it.")).toBeNull();
 view.rerender(<ReceivedInvoicePanel state={{...f.state,receivedInvoices:[submitted,{...submitted,id:"reviewed-version",version:2,state:"reviewed"}]}} send={vi.fn()} busy={false}/>);
 expect(decisions()).toEqual(["reviewed","returned","approved"]);
 expect(screen.getByText("Match this invoice to approved costs. Finance needs this to approve it.")).toBeInTheDocument();
});

it.each(["settlement","baselines","master-terms","accounting","received"])("opens Position for a member following a restricted %s link", (tab)=>{
 const {state}=deliveryFixture();
 state.role="member";
 window.history.replaceState({},"","?tab="+tab);
 render(<ContractManagement userId="planner" initial={state}/>);
 expect(screen.getByRole("heading",{name:"Contract position"})).toBeVisible();
 expect(screen.getByLabelText("Contract section")).toHaveValue("Position");
 expect(screen.queryByRole("button",{name:"Settlement"})).toBeNull();
});

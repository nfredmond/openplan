import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AwardConditionHandoff } from "@/components/grants/award-condition-handoff";
import { awardTermsFixture, handoffId } from "./fixtures/grants/award-handoff";
import type { AwardTerms } from "@/lib/grants/award-handoff";

const download=vi.hoisted(()=>vi.fn());
vi.mock("@/lib/export/download",()=>({downloadText:download}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
const openedVersion="2026-10-18T12:00:00.123456Z";
const awardId=handoffId(1), opportunityId=handoffId(2), r1=handoffId(11), r2=handoffId(12), o1=handoffId(21), o2=handoffId(22);
function history(current:string|null, occurrenceId:string, pending=false) {
  const terms=awardTermsFixture();terms.occurrences=terms.occurrences.slice(0,1);
  return {award:{id:awardId,project_id:handoffId(3),current_handoff_revision_id:current,latest_handoff_revision_id:current??handoffId(10),has_source_backed_issuance:true},history:[{id:current??handoffId(10),sequence:1,terms:{...terms,effective:!pending},proposal:{},receipt:{},created_at:"2026-10-18"}],occurrences:current?[{id:occurrenceId,requirement:terms.occurrences[0],submittal_id:handoffId(31),submittal_updated_at:openedVersion,milestone_id:null,submittal_status:"accepted",submitted_at:"2026-10-18T12:00:00Z",fulfillment_evidence:"Synthetic actual receipt",milestone_status:null,actual_date:null}]:[],invoices:[],obligations:[],application:{},sourceLimits:"Synthetic sources"};
}
function reply(data:unknown,ok=true){return {ok,json:async()=>data};}
function ready(terms: AwardTerms, expectedLatest = r1, expectedCurrent: string | null = r1) {
  return { reviewed: { schemaVersion: 1, requestKey: handoffId(50), opportunityId, state: { awardId, expectedLatest, expectedCurrent }, terms }, reviewHash: "synthetic-review-hash" };
}
function preparePreview(){
  fireEvent.change(screen.getByLabelText("What puts these terms in effect"),{target:{value:"Synthetic current effective notice"}});
  fireEvent.click(screen.getByLabelText(/^These terms are in effect/));
  fireEvent.click(screen.getByRole("button",{name:"Review these terms"}));
}
beforeEach(()=>{sessionStorage.clear();});

describe("handoff editing reconciliation, prepared and unrun",()=>{
  it("opens a pending amendment for a new review without changing the saved version", async () => {
    const saved = history(r1, o1);
    const terms = { ...saved.history[0].terms, ceiling: "125.50", effective: false, effectiveEvidence: "Signed amendment", applicability: "Not recorded; unresolved" };
    terms.occurrences = [{ ...terms.occurrences[0], priorOccurrenceId: o1, disposition: "carry", fulfillmentStillApplies: true }];
    saved.award.latest_handoff_revision_id = r2;
    saved.history.push({ ...saved.history[0], id: r2, sequence: 2, terms });
    const sent: Array<{ operation: string; terms: AwardTerms; reviewed: unknown }> = [];
    const titles = { [terms.noticeSourceId]: "Bridge award letter" };
    vi.stubGlobal("fetch", vi.fn(async (_url, init?: RequestInit) => {
      if (!init?.method) return reply({ ...saved, titles });
      const body = JSON.parse(String(init.body));
      sent.push(body);
      return reply(body.operation === "preview" ? ready(body.terms, r2) : { receipt: { sequence: 3 } });
    }));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Award" initiallyOpen/>);
    const open = await screen.findByRole("button", { name: "Open pending revision 2" });
    const ceiling = screen.getByLabelText("Award ceiling");
    expect(ceiling).toHaveValue("100.01");
    fireEvent.change(ceiling, { target: { value: "112" } });
    expect(open).toBeDisabled();
    fireEvent.change(ceiling, { target: { value: "100.01" } });
    fireEvent.click(open);
    expect(ceiling).toHaveValue("125.50");
    expect(screen.getByLabelText("What puts these terms in effect")).toHaveValue("Signed amendment");
    expect(screen.getByLabelText(/^These terms are in effect/)).not.toBeChecked();
    expect(screen.getByLabelText("Rules that apply to this award")).toHaveValue("Not recorded");
    expect(screen.getByLabelText("Award notice PDF")).toHaveDisplayValue("Bridge award letter");
    const version = screen.getByText(/^Revision 2,/).closest("details")!;
    expect(version).toHaveTextContent("Award notice: Bridge award letter");
    expect(version).toHaveTextContent("Oct 18, 2026");
    expect(version).not.toHaveTextContent("Not recorded; unresolved");
    expect(sent).toHaveLength(0);
    fireEvent.click(screen.getByLabelText(/^These terms are in effect/));
    fireEvent.click(screen.getByRole("button", { name: "Review these terms" }));
    const check = (await screen.findByText("Check these terms")).parentElement!;
    expect(check).toHaveTextContent("$125.50");
    expect(check).toHaveTextContent("Award notice: Bridge award letter");
    expect(check).toHaveTextContent("Due Jan 15, 2027");
    expect(sent[0].terms).toEqual({ ...terms, effective: true });
    const save = screen.getByRole("button", { name: "Save these terms" });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I checked these amounts/));
    fireEvent.click(save);
    await screen.findByText("Saved as revision 3.");
    expect(sent[1]).toMatchObject({ operation: "apply", reviewed: ready(sent[0].terms, r2).reviewed });
    expect(terms.effective).toBe(false);
  });

  it.each(["latest", "current"])("keeps edits but blocks review when the %s revision changes after opening a pending amendment", async (changed) => {
    const saved = history(r1, o1);
    const terms = { ...saved.history[0].terms, ceiling: "1000000", effective: false };
    terms.occurrences = [{ ...terms.occurrences[0], priorOccurrenceId: o1, disposition: "carry", fulfillmentStillApplies: true }];
    saved.award.latest_handoff_revision_id = r2;
    saved.history.push({ ...saved.history[0], id: r2, sequence: 2, terms });
    const fresh = structuredClone(saved);
    if (changed === "latest") {
      fresh.award.latest_handoff_revision_id = handoffId(13);
      fresh.history.push({ ...fresh.history[1], id: handoffId(13), sequence: 3, terms: { ...terms, ceiling: "900000" } });
    } else {
      fresh.award.current_handoff_revision_id = null;
    }
    const posted: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url, init?: RequestInit) => {
      if (!init?.method) return reply(posted.length ? fresh : saved);
      const body = JSON.parse(String(init.body));
      posted.push(body.operation);
      return reply(ready(body.terms, fresh.award.latest_handoff_revision_id, fresh.award.current_handoff_revision_id));
    }));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Award" initiallyOpen/>);
    fireEvent.click(await screen.findByRole("button", { name: "Open pending revision 2" }));
    fireEvent.change(screen.getByLabelText("Award ceiling"), { target: { value: "987,654.32" } });
    preparePreview();
    await waitFor(() => expect(posted).toEqual(["preview"]));
    expect(screen.queryByLabelText(/I checked these amounts/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Save these terms" })).toBeNull();
    expect(sessionStorage.getItem(`award-handoff-pending:planner:${awardId}`)).toBeNull();
    expect(screen.getByLabelText("Award ceiling")).toHaveValue("987,654.32");
    expect(screen.getByLabelText("What puts these terms in effect")).toHaveValue("Synthetic current effective notice");
    expect(await screen.findByText(/The saved terms changed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review these terms" })).toBeDisabled();
    if (changed === "latest") {
      expect(screen.getByText(/^Revision 3,/).closest("details")).toHaveTextContent("$900,000.00");
      fireEvent.click(screen.getByRole("button", { name: /I compared my edits/ }));
      fireEvent.click(screen.getByRole("button", { name: "Review these terms" }));
      await screen.findByText("Check these terms");
      expect(posted).toEqual(["preview", "preview"]);
    }
  });

  it("checks pending requirements against the current award before review", async () => {
    const saved = history(r1, o1);
    saved.award.latest_handoff_revision_id = r2;
    saved.history.push({ ...saved.history[0], id: r2, sequence: 2, terms: { ...saved.history[0].terms, effective: false, occurrences: [] } });
    const read = vi.fn(async () => reply(saved));
    vi.stubGlobal("fetch", read);
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Award" initiallyOpen/>);
    fireEvent.click(await screen.findByRole("button", { name: "Open pending revision 2" }));
    fireEvent.click(screen.getByLabelText(/^These terms are in effect/));
    fireEvent.click(screen.getByRole("button", { name: "Review these terms" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The terms in effect also have");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("numbers supporting PDFs from 1, the same in each box and in the document lists",async()=>{
    const saved=history(r1,o1);
    const [notice]=saved.history[0].terms.sources;
    saved.history[0].terms.sources=[notice,{...notice,id:handoffId(71)},{...notice,id:handoffId(72)}];
    vi.stubGlobal("fetch",vi.fn(async()=>reply(saved)));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    for(const [name,id] of [["Supporting PDF 1",handoffId(71)],["Supporting PDF 2",handoffId(72)]]){
      expect(within(await screen.findByRole("group",{name})).getByLabelText(name)).toHaveValue(id);
      expect(within(screen.getByLabelText("Document showing the acceptance or decline")).getByRole("option",{name})).toHaveValue(id);
    }
    expect(screen.queryByText("Supporting PDF 3")).toBeNull();
  });

  it("retains an exact stale R1 request until discard, then previews carry from fresh R2/O2",async()=>{
    const oldTerms=awardTermsFixture();oldTerms.occurrences=[{...oldTerms.occurrences[0],disposition:"carry",priorOccurrenceId:o1,fulfillmentStillApplies:true}];
    const retained=ready(oldTerms);sessionStorage.setItem(`award-handoff-pending:planner:${awardId}`,JSON.stringify(retained));
    const previews:AwardTerms[]=[];const applied:string[]=[];
    const fetchMock=vi.fn(async(_url:unknown,init?:RequestInit)=>{
      if(!init?.method){
        const fresh=history(r2,o2);const pendingTerms={...awardTermsFixture(),effective:false,ceiling:"999.99"};
        fresh.award.latest_handoff_revision_id=handoffId(13);
        fresh.history.push({id:handoffId(13),sequence:3,terms:pendingTerms,proposal:{},receipt:{},created_at:"2026-10-18"});
        return reply(fresh);
      }
      const body=JSON.parse(String(init.body));
      if(body.operation==="apply"){applied.push(String(init.body));return reply({error:"Sources/outcomes changed. Review again."},false);}
      previews.push(body.terms);return reply(ready(body.terms, handoffId(13), r2));
    });vi.stubGlobal("fetch",fetchMock);
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await screen.findByText(/Terms in effect:/);
    fireEvent.click(screen.getByLabelText(/I checked these amounts/));
    fireEvent.click(screen.getByRole("button",{name:"Save these terms"}));
    await screen.findByText(/Your reviewed terms are kept in this tab/);
    expect(JSON.parse(sessionStorage.getItem(`award-handoff-pending:planner:${awardId}`)!)).toEqual(retained);
    expect(JSON.parse(applied[0]).reviewed).toEqual(retained.reviewed);
    fireEvent.click(screen.getByRole("button",{name:"Discard and start from the saved terms"}));
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());
    preparePreview();
    await waitFor(()=>expect(previews).toHaveLength(1));
    expect(previews[0].occurrences[0]).toMatchObject({priorOccurrenceId:o2,disposition:"carry",fulfillmentStillApplies:true});
    expect(previews[0].occurrences.some((o)=>o.priorOccurrenceId===o1)).toBe(false);
    expect(previews[0].ceiling).toBe("100.01");
  });

  it("does not offer terms another person reviewed in this tab, or terms nobody is named on",async()=>{
    const retained=JSON.stringify(ready({...awardTermsFixture(),scope:"Reviewed by somebody else"}));
    for(const key of [`award-handoff-pending:${awardId}`,`award-handoff-pending:planner:${awardId}`])sessionStorage.setItem(key,retained);
    vi.stubGlobal("fetch",vi.fn(async()=>reply(history(r1,o1))));
    render(<AwardConditionHandoff userId="colleague" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());
    expect(screen.queryByRole("button",{name:"Save these terms"})).toBeNull();
    expect(sessionStorage.getItem(`award-handoff-pending:planner:${awardId}`)).toBe(retained);
  });

  it("rebases after the first receipt so the next amendment carries the materialized occurrence",async()=>{
    let current=false;const previews:AwardTerms[]=[];
    vi.stubGlobal("fetch",vi.fn(async(_url:unknown,init?:RequestInit)=>{
      if(!init?.method)return reply(current?history(r1,o1):history(null,o1,true));
      const body=JSON.parse(String(init.body));
      if(body.operation==="preview"){previews.push(body.terms);return reply(current ? ready(body.terms) : ready(body.terms, handoffId(10), null));}
      current=true;return reply({receipt:{revisionId:r1,sequence:1}});
    }));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());preparePreview();
    await screen.findByRole("button",{name:"Save these terms"});
    fireEvent.click(screen.getByLabelText(/I checked these amounts/));fireEvent.click(screen.getByRole("button",{name:"Save these terms"}));
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());
    expect(sessionStorage.getItem(`award-handoff-pending:planner:${awardId}`)).toBeNull();preparePreview();
    await waitFor(()=>expect(previews).toHaveLength(2));
    expect(previews[0].occurrences[0]).toMatchObject({disposition:"new",priorOccurrenceId:null});
    expect(previews[1].occurrences[0]).toMatchObject({disposition:"carry",priorOccurrenceId:o1});
  });

  it("does not overwrite a retained review when initiallyOpen changes during an outstanding history read",async()=>{
    const retained=ready(awardTermsFixture());sessionStorage.setItem(`award-handoff-pending:planner:${awardId}`,JSON.stringify(retained));
    let resolveRead!:(value:ReturnType<typeof reply>)=>void;
    const fetchMock=vi.fn(()=>new Promise<ReturnType<typeof reply>>((resolve)=>{resolveRead=resolve;}));vi.stubGlobal("fetch",fetchMock);
    const view=render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award"/>);
    view.rerender(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await waitFor(()=>expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async()=>resolveRead(reply(history(r2,o2))));
    expect(sessionStorage.getItem(`award-handoff-pending:planner:${awardId}`)).toBe(JSON.stringify(retained));
    expect(screen.getByRole("button",{name:"Save these terms"})).toBeInTheDocument();
    expect(screen.getByLabelText("Award ceiling")).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the opening version for Grants outcomes, refreshes after save and keeps a stale correction",async()=>{
    const source = history(r1,o1);
    const initial = "2026-10-18T12:00:00.123456Z", next = "2026-10-18T12:00:00.123457Z";
    const row = { ...source.occurrences[0], submittal_status:"submitted", submittal_updated_at:initial };
    const sent:unknown[]=[];
    vi.stubGlobal("fetch",vi.fn(async(_url:unknown,init?:RequestInit)=>{
      if(init?.method!=="PATCH"){
        if(sent.length===1)throw new Error("Refresh unavailable");
        if(sent.length===2)row.submittal_updated_at="2026-10-18T12:00:00.123458Z";
        return reply({...source,occurrences:[{...row}]});
      }
      sent.push(JSON.parse(String(init.body)));
      if(sent.length>1)return {...reply({error:"Reload this submittal before saving the change."},false),status:409};
      row.submittal_updated_at=next;
      row.submittal_status="accepted";
      return reply({record:{updated_at:next,status:"accepted",submitted_at:row.submitted_at,notes:row.fulfillment_evidence}});
    }));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    const record=await screen.findByRole("button",{name:"Save work done",hidden:true});
    const work=within(record.closest("details")!);
    fireEvent.change(work.getByLabelText("Status"),{target:{value:"accepted"}});
    fireEvent.click(record);
    await work.findByText("Saved.");
    const date="2026-10-18T17:33:00-04:00";
    const input=work.getByLabelText(/Date and time submitted/);
    fireEvent.change(input,{target:{value:date}});
    fireEvent.click(record);
    await work.findByText(/Reload this submittal/);
    await work.findByText(/Your edits are still here/);
    expect(input).toHaveValue(date);
    expect(record).toBeDisabled();
    fireEvent.click(work.getByText("Discard my edits"));
    expect(input).toHaveValue(row.submitted_at);
    expect(record).toBeEnabled();
    expect(sent).toEqual([{recordType:"submittal",status:"accepted",seen:initial},{recordType:"submittal",submittedAt:date,seen:next}]);
  });

  it.each([true, false])("keeps disputed evidence when a colleague edits it (rescheduled %s)", async rescheduled => {
    const source = history(r1, o1);
    const row = { ...source.occurrences[0], submittal_status: "submitted" };
    let patch: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.method !== "PATCH") return reply({ ...source, occurrences: [{ ...row }] });
      patch = init;
      if (rescheduled) row.id = o2;
      row.submittal_updated_at = "2026-10-18T12:00:00.123457Z";
      row.fulfillment_evidence = "Newer receipt";
      return { ...reply({ error: "Reload this submittal." }, false), status: 409 };
    }));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    fireEvent.click(await screen.findByText(/^Work done:/));
    if (rescheduled) fireEvent.change(screen.getByLabelText("Status"), { target: { value: "accepted" } });
    fireEvent.change(screen.getByLabelText("Evidence"), { target: { value: "My receipt" } });
    fireEvent.click(screen.getByRole("button", { name: "Save work done" }));
    expect(await screen.findByText(/Your edits are still here/)).toBeVisible();
    expect(screen.getByLabelText("Evidence")).toHaveValue("My receipt");
    expect(screen.getByLabelText("Status")).toHaveValue(rescheduled ? "accepted" : "submitted");
    expect(screen.getByRole("button", { name: "Save work done" })).toBeDisabled();
    expect(JSON.parse(String(patch?.body))).toMatchObject({ note: "My receipt", seen: openedVersion });
    expect(patch?.headers).toMatchObject({ "x-openplan-expected-user": "planner" });
    fireEvent.click(screen.getByText("Discard my edits"));
    expect(screen.getByLabelText("Evidence")).toHaveValue("Newer receipt");
  });

  it.each(["replacement", "withdrawal"])("keeps a refused outcome on the original record after %s", async change => {
    const source = history(r1, o1);
    source.occurrences[0].submittal_status = "submitted";
    const next = history(r2, o2);
    if (change === "replacement") {
      Object.assign(next.occurrences[0], { submittal_id: handoffId(32), submittal_status: "draft", fulfillment_evidence: "Replacement only" });
    } else next.occurrences = [];
    const writes: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "PATCH") return reply(writes.length ? next : source);
      writes.push(url);
      return { ...reply({ error: "Reload this submittal." }, false), status: 409 };
    }));
    const editor = (userId: string, canWrite = true) => <AwardConditionHandoff userId={userId} canWrite={canWrite}
      awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>;
    const view = render(editor("planner"));
    fireEvent.click(await screen.findByText(/^Work done:/));
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "accepted" } });
    fireEvent.change(screen.getByLabelText(/Date and time submitted/), { target: { value: "2026-10-22T15:30:00-07:00" } });
    fireEvent.change(screen.getByLabelText("Evidence"), { target: { value: "Private draft receipt" } });
    fireEvent.click(screen.getByRole("button", { name: "Save work done" }));
    const notice = await screen.findByText(/no longer part of the award/i);
    const retired = within(notice.closest("section")!);
    const text = retired.getByRole("textbox", { name: "Unsaved work" });
    expect(text).toHaveAttribute("readonly");
    expect(text).toHaveValue("Status: accepted\nSubmitted: 2026-10-22T15:30:00-07:00\nEvidence: Private draft receipt");
    expect(retired.queryByText("Save work done")).toBeNull();
    expect(writes).toEqual(["/api/projects/" + handoffId(3) + "/records/" + handoffId(31)]);
    if (change === "replacement") {
      fireEvent.click(screen.getByText(/^Work done:/));
      expect(screen.getByLabelText("Evidence")).toHaveValue("Replacement only");
      expect(screen.getByLabelText("Status")).toHaveValue("draft");
      fireEvent.click(retired.getByText("Discard my edits"));
      expect(screen.queryByText(/no longer part of the award/i)).toBeNull();
      expect(screen.getByLabelText("Evidence")).toHaveValue("Replacement only");
    } else {
      const toggle = screen.getByText(/Record award conditions:/);
      fireEvent.click(toggle);
      fireEvent.click(toggle);
      expect(await screen.findByDisplayValue(/Private draft receipt/)).toBeVisible();
      view.rerender(editor("other"));
      expect(screen.queryByDisplayValue(/Private draft receipt/)).toBeNull();
    }
    expect(writes).toHaveLength(1);
  });

  it("keeps an outcome open while the award editor reloads rescheduled terms", async () => {
    sessionStorage.setItem(`award-handoff-pending:planner:${awardId}`, JSON.stringify(ready(awardTermsFixture())));
    const next = history(r2, o2);
    next.occurrences[0].submittal_updated_at = "2026-10-18T12:00:00.123457Z";
    let finish!: () => void;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(history(r1, o1)))
      .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(reply(next)); })));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    fireEvent.click(await screen.findByText(/^Work done:/));
    fireEvent.change(screen.getByLabelText("Evidence"), { target: { value: "Check the receipt" } });
    fireEvent.click(screen.getByText("Discard and start from the saved terms"));
    await act(async () => finish());
    expect(screen.getByLabelText("Evidence")).toHaveValue("Check the receipt");
    expect(screen.getByText(/Your edits are still here/)).toBeVisible();
  });

  it("records an actual outcome by naming only what was changed",async()=>{
    const sent:unknown[]=[];
    vi.stubGlobal("fetch",vi.fn(async(_url:unknown,init?:RequestInit)=>{
      if(init?.method==="PATCH"){sent.push(JSON.parse(String(init.body)));return reply({});}
      return reply(history(r1,o1));
    }));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    const record=await screen.findByRole("button",{name:"Save work done",hidden:true});
    fireEvent.click(record);
    expect(await screen.findByText("No changes to save.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Evidence"),{target:{value:"Filed copy"}});
    fireEvent.click(record);
    await waitFor(()=>expect(sent).toEqual([{recordType:"submittal",note:"Filed copy",seen:openedVersion}]));
  });

  it("reads the current terms and actual work to a read-only member with nothing to fill in or save",async()=>{
    // A review left in this tab before the role changed is not offered either.
    sessionStorage.setItem(`award-handoff-pending:planner:${awardId}`,JSON.stringify(ready(awardTermsFixture())));
    vi.stubGlobal("fetch",vi.fn(async()=>reply(history(r1,o1))));
    render(<AwardConditionHandoff userId="planner" canWrite={false} awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    expect(await screen.findByRole("heading",{name:"Current terms"})).toBeInTheDocument();
    expect(screen.getByText(/^Work done: .*Synthetic actual receipt$/)).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((button)=>button.textContent)).toEqual(["Award conditions: Synthetic award","Download the exact copy"]);
    // The title is as long as the award's own, so the label wraps on a phone.
    expect(screen.getByRole("button",{name:/^Award conditions/})).toHaveClass("whitespace-normal","h-auto","max-w-full");
    for(const role of ["textbox","combobox","checkbox"])expect(screen.queryAllByRole(role),role).toHaveLength(0);
  });

  // Walk defects 239 and 260, and the review of 239: the summary a reader got left out the issuance decision, so a
  // rescinded award read as a plain ceiling, and each revision printed its stored timestamp.
  it("shows a read-only member the whole current version on the workspace clock, rescission included",async()=>{
    const view=async(state:"issued"|"rescinded"|"corrected")=>{
      const saved=history(r1,o1);saved.history[0].created_at="2026-10-19T03:30:00+00:00";
      saved.history[0].terms.issuanceDisposition={state,evidence:"Synthetic funder letter",priorRevisionId:state==="issued"?null:handoffId(10)};
      vi.stubGlobal("fetch",vi.fn(async()=>reply(saved)));
      return render(<AwardConditionHandoff userId="planner" canWrite={false} calendar={{timeZone:"America/Chicago",source:"workspace_setting"}} awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    };
    // The same version is also in the saved versions, so look only under the heading.
    const current=async()=>within((await screen.findByRole("heading",{name:"Current terms"})).parentElement!);
    const issued=await view("issued");
    const terms=await current();
    expect(terms.getByText("Issuance decision: Award issued. Synthetic funder letter")).toBeInTheDocument();
    expect(terms.getByText(/^Recorded award ceiling: \$100\.01/)).toBeInTheDocument();
    expect(terms.getByText(/^Uploaded PDF\. Version: Synthetic notice v1\./)).toBeInTheDocument();
    // 03:30 UTC on the 19th is the evening of the 18th in Chicago.
    expect(screen.getByText("Revision 1, Oct 18, 2026, 10:30 PM CDT")).toBeInTheDocument();
    issued.unmount();
    const rescinded=await view("rescinded");
    const after=await current();
    expect(after.getByText("Issuance decision: Award rescinded. Synthetic funder letter")).toBeInTheDocument();
    expect(after.getByText(`Prior issuance version: name unavailable.`)).toBeInTheDocument();
    rescinded.unmount();
    await view("corrected");
    expect((await current()).getByText("Issuance decision: Award corrected. Synthetic funder letter")).toBeInTheDocument();
  });

  it("tells a read-only member when an award has no current terms, or terms that cannot be shown whole",async()=>{
    const empty={...history(null,o1),history:[]};empty.award.latest_handoff_revision_id=null as unknown as string;
    vi.stubGlobal("fetch",vi.fn(async()=>reply(empty)));
    const none=render(<AwardConditionHandoff userId="planner" canWrite={false} awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    expect(await screen.findByText("No current terms yet.")).toBeInTheDocument();
    none.unmount();
    const partial=history(r1,o1);(partial.history[0].terms as Partial<AwardTerms>).sources=undefined;
    vi.stubGlobal("fetch",vi.fn(async()=>reply(partial)));
    render(<AwardConditionHandoff userId="planner" canWrite={false} awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    expect(await screen.findByText("The current terms could not be read completely. The stored copy is under its revision.")).toBeInTheDocument();
    expect(screen.queryByText(/Recorded award ceiling/)).toBeNull();
  });

  it("names missing amounts and offers only selected PDF titles for evidence", async () => {
    const empty = { ...history(null, o1), award: { ...history(null, o1).award, workspace_id: awardId }, history: [] };
    const notice = { workspace_id: awardId, id: r2, title: "Bridge award letter", content_type: "application/pdf", source_kind: "uploaded_pdf", status: "stored" };
    vi.stubGlobal("fetch", vi.fn(async (url) => reply(String(url).includes("documents") ? { documents: [notice] } : empty)));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Review these terms" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Review these terms" }));
    expect.soft(screen.getByLabelText("Currency code, such as USD")).toHaveAccessibleDescription("Enter the currency code, such as USD.");
    expect.soft(screen.getByLabelText("Required match, or 0 if none")).toHaveAccessibleDescription("Enter the required match, or 0 if none.");
    fireEvent.change(screen.getByLabelText("Notice version"), {target: {value: "1"}});
    expect.soft(screen.getAllByLabelText(/^Document showing/)[0]).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Find an uploaded notice" }));
    await screen.findByRole("option", { name: notice.title });
    fireEvent.change(screen.getByLabelText("Award notice PDF"), {target: {value: r2}});
    for (const choice of screen.getAllByLabelText(/^Document showing/)) {
      expect(within(choice).getByRole("option", { name: notice.title })).toHaveValue(r2);
    }
  });

  // Defect 3 of the grants walk: a refused review printed raw checks and 250,000 was not an amount.
  it("says in plain words beside each box what it needs, and keeps what was typed",async()=>{
    const empty={...history(null,o1),history:[]};
    const fetchMock=vi.fn(async(_url:unknown,_init?:RequestInit)=>reply(empty));vi.stubGlobal("fetch",fetchMock);
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(screen.getByLabelText("Required match, or 0 if none"),{target:{value:"25,00"}});
    fireEvent.change(screen.getByLabelText("Currency code, such as USD"),{target:{value:"dollars"}});
    fireEvent.click(screen.getByRole("button",{name:"Review these terms"}));
    const ceiling=screen.getByLabelText("Award ceiling");
    expect(ceiling).toHaveAccessibleDescription("Award ceiling is missing.");
    expect(ceiling).toHaveFocus();
    expect(screen.getByLabelText("Required match, or 0 if none")).toHaveAccessibleDescription("Give the required match in dollars and cents, such as $1,250.50.");
    expect(screen.getByLabelText("Required match, or 0 if none")).toHaveValue("25,00");
    expect(screen.getByLabelText("Currency code, such as USD")).toHaveAccessibleDescription("Use the three-letter code of a currency with two decimal places, such as USD.");
    expect(screen.getByLabelText("Award notice PDF")).toHaveAccessibleDescription("Award notice PDF is missing.");
    expect(screen.getByLabelText("Notice version")).toHaveAccessibleDescription("Notice version is missing.");
    expect(document.body).not.toHaveTextContent(/Error:|must match pattern|Too small|currency\.code/);
    // Every box counted is marked on the page, and a fixed one is cleared at once.
    const marked=()=>document.querySelectorAll('[aria-invalid="true"]').length;
    expect(screen.getByRole("alert")).toHaveTextContent(`${marked()} boxes need a change.`);
    const before=marked();
    fireEvent.change(ceiling,{target:{value:"250,000"}});
    expect(ceiling).not.toHaveAttribute("aria-invalid");
    expect(marked()).toBe(before-1);
    expect(fetchMock.mock.calls.every(([,init])=>!init?.method)).toBe(true);
  });

  it("asks for the earlier version beside its box before a rescission or correction is sent",async()=>{
    const fetchMock=vi.fn(async(_url:unknown,init?:RequestInit)=>init?.method?reply(ready(JSON.parse(String(init.body)).terms)):reply(history(r1,o1)));vi.stubGlobal("fetch",fetchMock);
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Funder's decision"),{target:{value:"rescinded"}});
    preparePreview();
    const version=screen.getByLabelText("Version corrected or rescinded");
    expect(version).toHaveAccessibleDescription("Select the version that was corrected or rescinded.");
    expect(fetchMock.mock.calls.every(([,init])=>!init?.method)).toBe(true);
    fireEvent.change(version,{target:{value:r1}});
    fireEvent.click(screen.getByRole("button",{name:"Review these terms"}));
    await screen.findByRole("button",{name:"Save these terms"});
  });

  it("marks what a new requirement still needs beside its own boxes",async()=>{
    vi.stubGlobal("fetch",vi.fn(async()=>reply(history(r1,o1))));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());
    fireEvent.change(screen.getByLabelText("What puts these terms in effect"),{target:{value:"Notice, page 1"}});
    fireEvent.click(screen.getByRole("button",{name:"Add an entry"}));
    fireEvent.change(screen.getAllByLabelText("What to do")[1],{target:{value:"replace"}});
    fireEvent.change(screen.getAllByLabelText("Requirement code, such as report")[1],{target:{value:"final report"}});
    fireEvent.click(screen.getByRole("button",{name:"Review these terms"}));
    expect(screen.getAllByLabelText("Requirement code, such as report")[1]).toHaveAccessibleDescription("Use letters, numbers, dots, dashes or underscores, with no spaces.");
    expect(screen.getAllByLabelText("Requirement")[1]).toHaveAccessibleDescription("Requirement is missing.");
    expect(screen.getByLabelText("What the date waits on")).toHaveAccessibleDescription("What the date waits on is missing.");
    expect(screen.getAllByLabelText("Requirement")[0]).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("alert")).toHaveTextContent(`${document.querySelectorAll('[aria-invalid="true"]').length} boxes need a change.`);
  });

  it("asks to bring in the existing obligation before the review, beside the entry to change",async()=>{
    const saved=history(r1,o1);const obligation={id:handoffId(40),title:"Obligate the funds",status:"complete",actual_date:"2026-12-01",handoff_origin_revision_id:null};
    const fetchMock=vi.fn(async(_url:unknown,init?:RequestInit)=>init?.method?reply(ready(JSON.parse(String(init.body)).terms)):reply({...saved,obligations:[obligation]}));vi.stubGlobal("fetch",fetchMock);
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());
    fireEvent.click(screen.getByRole("button",{name:"Add an entry"}));
    fireEvent.click(screen.getByRole("button",{name:"Add an entry"}));
    // Only an entry just added can be taken out. One in the terms in effect is withdrawn instead.
    expect(screen.queryByRole("button",{name:"Remove entry 1"})).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Remove entry 3"}));
    expect(screen.getByRole("button",{name:"Add an entry"})).toHaveFocus();
    const entry=within(screen.getByRole("group",{name:"Entry 2"}));
    for(const [label,value] of [["Requirement code, such as report","obligation"],["Date code, such as first","first"],["Requirement","Obligate the funds"],["Responsible organization or role","Agency"],["Page or clause in the notice","Page 3"],["What sets this entry apart in the notice","Clause 4"],["What the date waits on","The agreement"],["Kind","obligation"]])fireEvent.change(entry.getByLabelText(label),{target:{value}});
    preparePreview();
    const action=entry.getByLabelText("What to do");
    expect(action).toHaveAccessibleDescription('This award already has the obligation "Obligate the funds". Choose "Bring an existing obligation into the award conditions" and select it.');
    expect(action).toHaveFocus();
    expect(fetchMock.mock.calls.every(([,init])=>!init?.method)).toBe(true);
    fireEvent.change(action,{target:{value:"adopt_legacy"}});
    fireEvent.change(entry.getByLabelText("Existing obligation"),{target:{value:obligation.id}});
    fireEvent.click(entry.getByLabelText(/^Work already done still meets/));
    fireEvent.click(screen.getByRole("button",{name:"Review these terms"}));
    await screen.findByRole("button",{name:"Save these terms"});
  });

  // A draft invoice can be deleted, and then the form has no row to untick it.
  it("leaves out a covered invoice that is no longer on the award, says so, and keeps what was typed",async()=>{
    const saved=history(r1,o1);
    const invoice=(n:number)=>({id:handoffId(50+n),invoice_number:`INV-${n}`,award_handoff_revision_id:r1,currency_code:"USD",status:"draft"});
    saved.history[0].terms.invoiceApplicability=[1,2,3].map((n)=>({invoiceId:invoice(n).id,reason:"Same work"}));
    let invoices=[invoice(2),invoice(3)];const previews:AwardTerms[]=[];
    vi.stubGlobal("fetch",vi.fn(async(_url:unknown,init?:RequestInit)=>{
      if(!init?.method)return reply({...saved,invoices});
      if(init.method==="PATCH")return reply({});
      const body=JSON.parse(String(init.body));previews.push(body.terms);return reply(ready(body.terms));
    }));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    expect(await screen.findByText("1 invoice on the saved terms is no longer on this award, so it is left out here.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Award ceiling"),{target:{value:"90,000"}});
    // Another draft is deleted while the form is open, and saving work done reads the award again.
    invoices=[invoice(3)];
    fireEvent.change(screen.getByLabelText("Evidence"),{target:{value:"Filed copy"}});
    fireEvent.click(screen.getByRole("button",{name:"Save work done",hidden:true}));
    expect(await screen.findByText("2 invoices on the saved terms are no longer on this award, so they are left out here.")).toBeInTheDocument();
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());
    preparePreview();
    await screen.findByRole("button",{name:"Save these terms"});
    expect(previews[0]).toMatchObject({ceiling:"90000",invoiceApplicability:[{invoiceId:invoice(3).id,reason:"Same work"}]});
  });

  it("takes an amount with commas, sends its exact digits and shows it formatted",async()=>{
    const previews:AwardTerms[]=[];
    vi.stubGlobal("fetch",vi.fn(async(_url:unknown,init?:RequestInit)=>{
      if(!init?.method)return reply(history(r1,o1));
      const body=JSON.parse(String(init.body));previews.push(body.terms);return reply(ready(body.terms));
    }));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review these terms"})).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Award ceiling"),{target:{value:"250,000"}});
    fireEvent.change(screen.getByLabelText("Currency code, such as USD"),{target:{value:"usd"}});
    preparePreview();
    await screen.findByText("Recorded award ceiling: $250,000.00. Required match: $0.00.");
    expect(previews[0]).toMatchObject({ceiling:"250000",currency:{code:"USD"}});
  });

  it("reads a saved version as text and offers the exact record as a download",async()=>{
    const saved=history(r1,o1);
    saved.history[0].proposal={sections:[{title:"Need statement",finalText:"The crossing floods."}]};
    saved.history[0].receipt={revisionId:r1};
    vi.stubGlobal("fetch",vi.fn(async()=>reply(saved)));
    render(<AwardConditionHandoff userId="planner" canWrite awardId={awardId} opportunityId={opportunityId} title="Synthetic award" initiallyOpen/>);
    const version=(await screen.findByText(/^Revision 1,/)).closest("details")!;
    expect(version).toHaveTextContent("Recorded award ceiling: $100.01.");
    expect(version).toHaveTextContent("The crossing floods.");
    expect(document.querySelector("pre")).toBeNull();
    expect(version.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    fireEvent.click(within(version).getByRole("button",{name:"Download the exact copy",hidden:true}));
    const [content,name]=download.mock.calls[0];
    expect(name).toBe("award-terms-revision-1.json");
    expect(JSON.parse(content)).toEqual({proposal:saved.history[0].proposal,terms:saved.history[0].terms,receipt:saved.history[0].receipt});
  });
});

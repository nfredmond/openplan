import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EngagementReviewFiles } from "@/components/engagement/engagement-review-files";
const job=(id:string,format:number|null,scope="internal")=>({id,report_id:id,scope,snapshot_format:format,filters_json:{},snapshot_sha256:"synthetic",status:"complete",phase:"Ready",failure_detail:null,created_at:"2026-09-14T00:00:00Z",artifacts_json:[]});
beforeEach(()=>{
 localStorage.clear();vi.stubGlobal("fetch",vi.fn(async()=>({ok:true,json:async()=>({jobs:[job("old",1),job("new",2),job("unknown",null),job("public",1,"public")],canWrite:true})})));
});
describe("decision-history scope at report preparation and retrieval",()=>{
 it("shows the broader private history scope before queueing and removes it for public selection",async()=>{
  render(<EngagementReviewFiles campaignId="synthetic-consultation"/>);
  await screen.findByLabelText("Who it is for");
  expect(screen.getByText(/Internal files also retain the entire consultation decision history/)).toBeVisible();
  fireEvent.change(screen.getByLabelText("Who it is for"),{target:{value:"public"}});
  expect(screen.queryByText(/Internal files also retain the entire consultation decision history/)).not.toBeInTheDocument();
  expect(screen.getByLabelText("Review status")).toHaveValue("approved");
 });
 it("distinguishes old, new and unknown saved formats instead of showing absent history as zero",async()=>{
  render(<EngagementReviewFiles campaignId="synthetic-consultation"/>);
  expect(await screen.findByText(/This earlier saved format does not contain decision history/)).toBeVisible();
  expect(screen.getByText(/Includes the entire consultation decision history/)).toBeVisible();
  expect(screen.getByText(/Decision-history availability could not be determined/)).toBeVisible();
  expect(screen.getAllByText(/This earlier saved format does not contain decision history/)).toHaveLength(1);
 });
 it("hides the files box for a report with no matching file request", async () => {
  render(<EngagementReviewFiles campaignId="synthetic-consultation" reportId="unrelated"/>);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(screen.queryByText("Engagement review files")).toBeNull();
 });
 it("retains the old-format notice when opening that exact saved report",async()=>{
  render(<EngagementReviewFiles campaignId="synthetic-consultation" reportId="old"/>);
  expect(await screen.findByText(/This earlier saved format does not contain decision history/)).toBeVisible();
  expect(screen.queryByText(/Includes the entire consultation decision history/)).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Who it is for")).not.toBeInTheDocument();
 });
 it("keeps an unconfirmed file request for the person who made it, and only until that request is accepted",async()=>{
  const key="openplan-engagement-export-request:planner:synthetic-consultation";
  const kept=JSON.stringify({id:"first",payload:JSON.stringify({scope:"public",filters:{status:"approved"}})});
  localStorage.setItem(key,kept);
  const view=render(<EngagementReviewFiles userId="colleague" campaignId="synthetic-consultation"/>);
  expect(await screen.findByLabelText("Who it is for")).toHaveValue("internal");
  view.unmount();
  render(<EngagementReviewFiles userId="planner" campaignId="synthetic-consultation"/>);
  await waitFor(()=>expect(screen.getByLabelText("Who it is for")).toHaveValue("public"));
  // Another tab asks for other files while this one waits for its answer.
  const other=JSON.stringify({id:"second",payload:kept});
  vi.stubGlobal("fetch",vi.fn(async(_url:string,init?:RequestInit)=>{if(init?.method==="POST")localStorage.setItem(key,other);return {ok:true,json:async()=>({jobs:[],canWrite:true})};}));
  fireEvent.click(screen.getByRole("button",{name:/Prepare/}));
  await waitFor(()=>expect(screen.getByRole("button",{name:/Prepare/})).toBeEnabled());
  expect(localStorage.getItem(key)).toBe(other);
 });
});

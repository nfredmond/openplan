import { readEveryPage } from "@/lib/supabase/paged-read";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { classifyCronFreshness, readCronHeartbeatAt, CRON_JOB_SWEEP_DEADLINES } from "@/lib/notifications/cron-heartbeat";
import { isEmailTransportConfigured } from "@/lib/notifications/email";
import { contractMoney } from "@/lib/invoicing/contracts/money";
import { counted } from "@/lib/text/words";
import { ForecastTable } from "@/components/invoicing/contracts/delivery-management";
import { ContractScheduleTimeline } from "@/components/invoicing/contracts/schedule-timeline";
import { reconcileContract } from "@/lib/invoicing/contracts/reconciliation";
import type { ContractState } from "@/lib/invoicing/contracts/schema";
import { isUuid } from "@/lib/uuid";
export const dynamic="force-dynamic";
export const metadata={title:"Weekly assignment management"};
export default async function WeeklyManagement({params}:{params:Promise<{projectId:string}>}){
 const {projectId}=await params;
 if(!isUuid(projectId))notFound();
 const client=await createClient(),{data:{user}}=await client.auth.getUser();
 if(!user)return <div className="p-8">Sign in to review your assignments.</div>;
 const project=await client.from("projects").select("id,name,workspace_id").eq("id",projectId).maybeSingle();
 if(project.error||!project.data)return <div className="p-8">Project unavailable.</div>;
 const workspaceId=project.data.workspace_id;
 const service=createServiceRoleClient(),states:ContractState[]=[];let unavailable=0;
 const read=await readEveryPage<{id:string}>((from,to)=>client.from("invoicing_engagements").select("id").eq("project_id",projectId).eq("workspace_id",workspaceId).order("id").range(from,to),{pageSize:200});
 const readFailed=!read.complete;
 if(read.complete)for(const row of read.rows){const r=await service.rpc("read_contract_management",{p_engagement_id:row.id,p_actor_id:user.id});if(r.error||!["owner","admin","pm","finance"].includes(r.data?.role))unavailable++;else states.push(r.data as ContractState);}
 const heartbeat=await readCronHeartbeatAt(service as unknown as Parameters<typeof readCronHeartbeatAt>[0],CRON_JOB_SWEEP_DEADLINES),freshness=classifyCronFreshness(heartbeat);
 return <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8"><Link className="underline" href={`/projects/${projectId}`}>Project overview</Link><h1 className="text-3xl font-semibold">Weekly assignment management</h1><p>{project.data.name}</p><p>Review the remaining work in each contract, shared staff reservations and saved response. Costs are shown only for assignments you manage.</p>{readFailed&&<p role="alert">The contract register could not be fully read. This view is incomplete.</p>}{unavailable>0&&<p>{unavailable} contracts require separate management access. Their costs and work are withheld.</p>}<section className="space-y-2 rounded border p-4"><h2 className="font-semibold">Updates and reminders</h2><Link className="underline" href={`/my-work?workspaceId=${project.data.workspace_id}`}>Open My work for assigned tasks and pending PM reviews</Link><p>Existing reminder sweep: {freshness==="healthy"?`last succeeded ${heartbeat}`:freshness==="stale"?`stale, last succeeded ${heartbeat}`:"no successful run recorded"}. Email transport: {isEmailTransportConfigured()?"configured; delivery is recorded per message":"not configured"}.</p><p>Contract-specific automatic reminders are awaiting installation. My Work lists pending reviews when opened.</p></section>
 {states.map(state=>{
 const url=`/invoicing/engagements/${state.engagement.id}`,forecast=state.delivery?.forecasts.at(-1);let position:ReturnType<typeof reconcileContract>|null=null;try{position=reconcileContract(state);}catch{}
 return <section key={state.engagement.id} className="space-y-4 rounded border p-4"><h2 className="text-xl font-semibold"><Link className="underline" href={url}>{state.engagement.title}</Link></h2><nav className="flex flex-wrap gap-4">{["Updates","Schedule","Capacity","Forecasts","Responses"].map(section=><Link className="underline" key={section} href={`${url}?tab=remaining&section=${section}`}>{section}</Link>)}</nav>{forecast?<><p>Reviewed forecast {forecast.version}: {forecast.input_hash===state.delivery?.inputHash?"up to date":"out of date, review what changed"}.</p><ForecastTable result={forecast.content.result} state={state}/><ContractScheduleTimeline result={forecast.content.result}/></>:<p>No reviewed forecast. Review staff updates and calculate a forecast.</p>}
 {position?<details><summary>Cost by task, staff and deliverable</summary>{([['Tasks',position.byTask],['Staff',position.byStaff],['Deliverables',position.byDeliverable]] as const).map(([title,rows])=><div key={title} className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><caption className="text-left font-semibold">{title}</caption><thead><tr><th>Work</th><th>Cost</th><th>Hours</th><th>Open commitments</th></tr></thead><tbody>{rows.map(r=><tr className="border-t" key={r.id}><th className="py-2 font-normal">{r.label}</th><td>{contractMoney(r.totals.incurred,position.currency)}</td><td>{r.totals.hours}</td><td>{contractMoney(r.totals.commitments,position.currency)}</td></tr>)}</tbody></table></div>)}</details>:<p role="alert">The entries do not add up, so cost totals are not shown.</p>}
 <p>{counted(state.responses?.responses.length??0,"saved comparison","saved comparisons")}, {state.responses?.applications.length??0} applied to the schedule.</p></section>;
 })}{!states.length&&!readFailed&&<p>No contracts with designated management access are available here.</p>}</div>;
}

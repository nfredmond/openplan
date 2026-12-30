// Prepared, unrun. Mocks cover server dispatch/projections, not SQL or Storage custody.
import {beforeEach,describe,it,expect,vi} from 'vitest';
import {NextRequest,NextResponse} from 'next/server';
import {awardTermsFixture,handoffId as id} from './fixtures/grants/award-handoff';
import {HANDOFF_AWARD_SELECT} from '@/lib/grants/award-handoff';
const mock=vi.hoisted(()=>({client:vi.fn(),service:vi.fn(),access:vi.fn(),rpc:vi.fn(),verify:vi.fn()}));
vi.mock('@/lib/supabase/server',()=>({createClient:mock.client,createServiceRoleClient:mock.service}));
vi.mock('@/lib/programs/api',()=>({loadProjectAccess:mock.access}));
vi.mock('@/lib/grants/award-handoff-server',()=>({verifyHandoffBytes:mock.verify,handoffFailure:(e:{message:string;code?:string})=>NextResponse.json({error:e.message},{status:e.code==='PT409'?409:503})}));
vi.mock('@/lib/observability/audit',()=>({createApiAuditLogger:()=>({info:vi.fn(),warn:vi.fn(),error:vi.fn()})}));
vi.mock('@/lib/assistant/action-approval-server',()=>({readAssistantExecutionSource:(r:NextRequest)=>r.headers.has('x-openplan-assistant-execution-source')?'planner_agent_quick_link':'manual'}));
import {GET,POST} from '@/app/api/funding-awards/[awardId]/handoff/route';
const documentFilters = vi.fn();
let selected:string[];let prior:unknown=null;let historyCount=0;let obligations:unknown[]=[];
const award={id:id(1),workspace_id:id(2),project_id:id(3),funding_opportunity_id:id(4)};
const reviewed={schemaVersion:1,requestKey:id(7),opportunityId:id(4),terms:awardTermsFixture(),state:{awardId:id(1),workspaceId:id(2),sources:[]}};
const context={params:Promise.resolve({awardId:id(1)})};
const request=(body:unknown,agent=false)=>new NextRequest('http://localhost/api/funding-awards/award/handoff',{method:'POST',headers:{'content-type':'application/json',...(agent?{'x-openplan-assistant-execution-source':'planner_agent_quick_link'}:{})},body:JSON.stringify(body)});
beforeEach(()=>{
 vi.clearAllMocks();selected=[];prior=null;historyCount=0;obligations=[];
 mock.client.mockResolvedValue({auth:{getUser:async()=>({data:{user:{id:id(5)}}})},from:(table:string)=>{
  const data=table==='kb_documents'?[{id:id(9),title:'Bridge award letter'}]:table==='funding_opportunities'?{id:id(4),workspace_id:id(2),project_id:id(3),pursuit_kind:'grant'}:table==='funding_awards'?award:table==='funding_award_handoff_revisions'?prior:table==='project_milestones'?obligations:[];
  const result={data:table==='funding_award_handoff_revisions'&&!prior?[]:data,error:null,count:table==='funding_award_handoff_revisions'?historyCount:table==='project_milestones'?obligations.length:0};
  const chain={select:(projection:string)=>{selected.push(`${table}:${projection}`);return chain;},eq:(field:string,value:string)=>{if(table==='kb_documents')documentFilters(field,value);return chain;},in:(field:string,values:string[])=>{documentFilters(field,values);return chain;},is:()=>chain,order:()=>chain,maybeSingle:async()=>({data,error:null}),then:(resolve:(v:unknown)=>unknown)=>Promise.resolve(result).then(resolve)};return chain;
 }});
 mock.access.mockResolvedValue({project:{id:id(3),workspace_id:id(2)},membership:{role:'member'},allowed:true,error:null});
 mock.service.mockReturnValue({rpc:mock.rpc});mock.verify.mockResolvedValue([{id:id(9),checksum:'a'.repeat(64)}]);
 mock.rpc.mockResolvedValue({data:{reviewed,reviewHash:'a'.repeat(64)},error:null});
});
describe('manual actor-bound award handoff route',()=>{
 it('reads the outcome and exact version together and refuses missing submittals',async()=>{
  const client=await mock.client();
  const from=client.from;
  const updated_at="2026-10-18T12:00:00.123456Z";
  const parents=[{id:id(31),updated_at,status:"accepted",submitted_at:updated_at,notes:"Receipt"}];
  const project=vi.fn(),ids=vi.fn();
  client.from=(table:string)=>{
   if(table!=="funding_award_handoff_fulfillment"&&table!=="project_submittals")return from(table);
   const data=table==="project_submittals"?parents:[{submittal_id:id(31),submittal_status:"submitted",submitted_at:null}];
   const chain={data,error:null,count:data.length,select:(s:string)=>{selected.push(table+":"+s);return chain;},
    eq:(k:string,v:string)=>{if(table==="project_submittals")project(k,v);return chain;},
    in:(k:string,v:string[])=>{ids(k,v);return chain;},order:()=>chain};
   return chain;
  };
  const read=()=>GET(new NextRequest('http://localhost/history'),context);
  expect((await (await read()).json()).occurrences).toEqual([{submittal_id:id(31),submittal_status:"accepted",
   submitted_at:updated_at,submittal_updated_at:updated_at,fulfillment_evidence:"Receipt"}]);
  expect(selected).toContain("project_submittals:id, status, submitted_at, notes, updated_at");
  expect(project).toHaveBeenCalledWith("project_id",award.project_id);
  expect(project).toHaveBeenCalledWith("funding_award_id",award.id);
  expect(ids).toHaveBeenCalledWith("id",[id(31)]);
  parents.length=0;
  expect((await read()).status).toBe(503);
 });
 it('refuses agent writes before any client/service/byte call',async()=>{
  expect((await POST(request({operation:'preview'},true),context)).status).toBe(403);
  expect(mock.client).not.toHaveBeenCalled();expect(mock.service).not.toHaveBeenCalled();expect(mock.verify).not.toHaveBeenCalled();
 });
 it('binds the exact award projection and authenticated actor for preview and verifies bytes',async()=>{
  const response=await POST(request({operation:'preview',requestKey:id(7),opportunityId:id(4),terms:awardTermsFixture()}),context);
  expect(response.status).toBe(200);expect(selected).toContain(`funding_awards:${HANDOFF_AWARD_SELECT}`);
  expect(mock.access).toHaveBeenCalledWith(expect.anything(),id(3),id(5),'programs.write');
  expect(mock.rpc).toHaveBeenCalledWith('award_handoff_command',expect.objectContaining({p_actor:id(5),p_award:id(1),p_operation:'preview'}));expect(mock.verify).toHaveBeenCalledWith(reviewed);
 });
 it('retains exact committed replay and rechecks SQL authorization without source-byte writes',async()=>{
  prior={id:id(11)};mock.rpc.mockResolvedValue({data:{revisionId:id(11)},error:null});
  const response=await POST(request({operation:'apply',reviewed,reviewHash:'a'.repeat(64)}),context);
  expect(response.status).toBe(200);expect(mock.verify).not.toHaveBeenCalled();
  expect(mock.rpc).toHaveBeenCalledWith('award_handoff_command',{p_actor:id(5),p_award:id(1),p_operation:'apply',p_payload:reviewed,p_hash:'a'.repeat(64),p_verified:[]});
 });
 it('refuses changed sources before apply and never fetches submitted storage paths',async()=>{
  mock.rpc.mockResolvedValue({data:{reviewed,reviewHash:'b'.repeat(64)},error:null});
  expect((await POST(request({operation:'apply',reviewed,reviewHash:'a'.repeat(64)}),context)).status).toBe(409);
  expect(mock.verify).not.toHaveBeenCalled();expect(mock.rpc).toHaveBeenCalledTimes(1);
 });
 it('refuses denied membership without creating a service client',async()=>{
  mock.access.mockResolvedValue({allowed:false,membership:{role:'viewer'},project:{workspace_id:id(2)},error:null});
  expect((await POST(request({operation:'preview',requestKey:id(7),opportunityId:id(4),terms:awardTermsFixture()}),context)).status).toBe(403);expect(mock.service).not.toHaveBeenCalled();
 });
 it('says at the review which entry the save would refuse, and what to choose',async()=>{
  obligations=[{id:id(40),title:'Obligate the funds',handoff_origin_revision_id:null}];
  const terms=awardTermsFixture();terms.occurrences[1].kind='obligation';
  const preview=()=>POST(request({operation:'preview',requestKey:id(7),opportunityId:id(4),terms}),context);
  const refused=await preview();
  expect(refused.status).toBe(422);
  expect(await refused.json()).toEqual({error:'Entry 2: This award already has the obligation "Obligate the funds". Choose "Bring an existing obligation into the award conditions" and select it.'});
  expect(mock.verify).not.toHaveBeenCalled();
  // Terms not in effect yet change no work, so the save takes them.
  terms.effective=false;expect((await preview()).status).toBe(200);
 });
 it('looks up saved PDF titles only in this workspace and keeps the stored terms intact',async()=>{
  const terms=awardTermsFixture();
  prior=[{id:id(11),terms},{id:id(12),terms}];historyCount=2;
  const response=await GET(new NextRequest('http://localhost/history'),context);
  expect(await response.json()).toMatchObject({history:prior,titles:{[id(9)]:'Bridge award letter'}});
  expect(selected).toContain("kb_documents:id, title");
  expect(documentFilters).toHaveBeenCalledWith("workspace_id",award.workspace_id);
  expect(documentFilters).toHaveBeenCalledWith("id",[id(9)]);
  expect(mock.service).not.toHaveBeenCalled();
 });
 it('refuses incomplete history rather than a partial successful read',async()=>{
  historyCount=2;expect((await GET(new NextRequest('http://localhost/history'),context)).status).toBe(503);
 });
 it('refuses a preview whose complete retained apply transport cannot be replayed',async()=>{
  mock.rpc.mockResolvedValue({data:{reviewed:{...reviewed,state:{...reviewed.state,proposal:'é'.repeat(1024*1024)}},reviewHash:'a'.repeat(64)},error:null});
  const response=await POST(request({operation:'preview',requestKey:id(7),opportunityId:id(4),terms:awardTermsFixture()}),context);
  expect(response.status).toBe(422);expect(await response.json()).toMatchObject({error:expect.stringContaining('too large to save')});
  expect(mock.verify).not.toHaveBeenCalled();
 });

});

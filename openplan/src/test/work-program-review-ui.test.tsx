// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkProgramWorkflow } from '@/components/programs/work-program/workflow';
import { emptyWorkflow } from '@/lib/programs/work-program/workflow';
import { SIGNED_IN_AS_ANOTHER } from '@/lib/http/expected-user';
import type { WorkProgramPreparation, WorkProgramRevision } from '@/lib/programs/work-program/types';
const one={id:'11111111-1111-4111-8111-111111111111',revision:1,created_by:'33333333-3333-4333-8333-333333333333',content_sha256:'a'.repeat(64)} as WorkProgramRevision;
const two={...one,id:'22222222-2222-4222-8222-222222222222',revision:2,content_sha256:'b'.repeat(64)};
vi.mock('@/components/programs/work-program/exports',()=>({WorkProgramExports:({packet}:{packet:{publicReviewed:boolean}})=><div data-testid="disclosure">{String(packet.publicReviewed)}</div>}));
let sequence=0;
const response=()=>({state:{...emptyWorkflow,sequence},events:[],assignments:[],members:[]});
const props=(latest=one)=>({programId:'program',workspaceId:'team 1',userId:'user',preparation:{latest,revisions:[two,one],sources:[]} as WorkProgramPreparation,dirty:false,canWrite:true,documents:[],onAmendment:vi.fn()});
beforeEach(()=>{sequence=0;sessionStorage.clear();vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>response()})));});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('exact version review form',()=>{
 const keyForReview='owp-review:user:program';
 const refusal={error:'You are not a reviewer of this version. Ask the person who submitted it to assign you.'};

 it.each(['{broken', JSON.stringify({kind:'comment',note:'a'.repeat(12001)})])('recovers a newer draft independently of invalid request %#',async invalid=>{
  const draft={revisionId:one.id,revisionHash:one.content_sha256,form:{kind:'comment',note:' New comment ',visibility:'internal'}};
  sessionStorage.setItem(keyForReview,invalid);
  sessionStorage.setItem(keyForReview+':draft',JSON.stringify(draft));
  const posts:string[]=[];
  vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>{
   if(init.method!=='POST')return Response.json(response());
   posts.push(String(init.body));
   return posts.length===1?Response.json({error:'Unconfirmed'},{status:503}):Response.json({});
  });
  const mount=()=>render(<WorkProgramWorkflow {...props(two)}/>);
  const view=mount();
  const note='Review note or requested changes';
  expect(await screen.findByLabelText(note)).toHaveValue(draft.form.note);
  expect(screen.getByLabelText('Unsaved review text')).toHaveValue(invalid);
  fireEvent.click(screen.getByText('Save selected action'));
  await screen.findByText('Retry');
  expect(JSON.parse(posts[0])).toMatchObject({...draft.form,revisionId:one.id,revisionHash:one.content_sha256});
  expect(sessionStorage.getItem(keyForReview)).toBe(posts[0]);
  view.unmount();mount();
  expect(await screen.findByLabelText(note)).toHaveValue(draft.form.note);
  fireEvent.click(screen.getByText('Retry'));
  await waitFor(()=>expect(posts).toEqual([posts[0],posts[0]]));
  expect(screen.getByLabelText('Unsaved review text')).toHaveValue(invalid);
 });

 it('keeps overlong text editable without posting it',async()=>{
  const view=render(<WorkProgramWorkflow {...props()}/>);
  const note='Review note or requested changes', long='a'.repeat(12001);
  fireEvent.change(await screen.findByLabelText(note),{target:{value:long}});
  fireEvent.click(screen.getByText('Save selected action'));
  expect(screen.getByRole('alert')).toHaveTextContent('12,000');
  expect(sessionStorage.getItem(keyForReview)).toBeNull();
  view.unmount();render(<WorkProgramWorkflow {...props(two)}/>);
  expect(await screen.findByLabelText(note)).toHaveValue(long);
  expect(fetch).not.toHaveBeenCalledWith(expect.anything(),expect.objectContaining({method:'POST'}));
 });

 it('reserves the request before posting and replays a different outstanding request verbatim',async()=>{
  const note='Review note or requested changes';
  render(<WorkProgramWorkflow {...props(two)}/>);
  await screen.findByLabelText(note);
  const other=JSON.stringify({requestId:crypto.randomUUID(),kind:'comment',note:'Other',revisionId:one.id,revisionHash:one.content_sha256,expectedSequence:0,expectedRevision:1,visibility:'internal'},null,2);
  sessionStorage.setItem(keyForReview,other);
  fireEvent.change(screen.getByLabelText(note),{target:{value:'Corrected'}});
  fireEvent.click(screen.getByText('Save selected action'));
  expect(sessionStorage.getItem(keyForReview)).toBe(other);
  expect(fetch).not.toHaveBeenCalledWith(expect.anything(),expect.objectContaining({method:'POST'}));
  cleanup();render(<WorkProgramWorkflow {...props(two)}/>);
  fireEvent.click(await screen.findByText('Retry'));
  await waitFor(()=>expect(sessionStorage.getItem(keyForReview)).toBeNull());
  expect(fetch).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({method:'POST',body:other}));
  expect(screen.getByLabelText(note)).toHaveValue('Corrected');
 });

 it('recovers a decision made before entering its note',async()=>{
  const first=render(<WorkProgramWorkflow {...props()}/>);
  fireEvent.change(await screen.findByLabelText('Review action'),{target:{value:'approve'}});
  first.unmount();
  render(<WorkProgramWorkflow {...props(two)}/>);
  expect(await screen.findByLabelText('Review action')).toHaveValue('approve');
  expect(screen.getByLabelText('Version to review')).toHaveValue(one.id);
 });

 it('keeps an approval on its exact version until the reviewer explicitly moves it',async()=>{
  const posts:string[]=[];
  vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>{
   if(init.method!=='POST')return Response.json(response());
   posts.push(String(init.body));
   return Response.json({error:'Changed'},{status:409});
  });
  const view=render(<WorkProgramWorkflow {...props()}/>);
  const submit=()=>fireEvent.click(screen.getByText('Save selected action'));
  const version=()=>screen.getByLabelText('Version to review');
  fireEvent.change(await screen.findByLabelText('Review action'),{target:{value:'approve'}});
  fireEvent.change(screen.getByLabelText('Review note or requested changes'),{target:{value:'Only version one'}});
  submit();
  await screen.findByText('Changed');
  view.rerender(<WorkProgramWorkflow {...props(two)}/>);
  expect(version()).toHaveValue(one.id);
  expect(JSON.parse(sessionStorage.getItem(keyForReview+':draft')!)).toMatchObject({revisionId:one.id,revisionHash:one.content_sha256});
  await act(async()=>{submit();});
  expect(JSON.parse(posts[1])).toMatchObject({kind:'approve',revisionId:one.id,revisionHash:one.content_sha256,expectedRevision:2});
  view.rerender(<WorkProgramWorkflow {...props(two)} preparation={{...props(two).preparation,revisions:[two,{...one,content_sha256:two.content_sha256}]}}/>);
  expect(screen.getByText('Save selected action')).toBeDisabled();
  fireEvent.change(version(),{target:{value:two.id}});
  await act(async()=>{submit();});
  expect(JSON.parse(posts[2])).toMatchObject({revisionId:two.id,revisionHash:two.content_sha256});
 });

 function delayedApproval() {
  const body=Promise.withResolvers<unknown>(), posts:string[]=[];
  const denied=new Response(new ReadableStream({
   async start(controller){
    const result=await body.promise;
    controller.enqueue(new TextEncoder().encode(JSON.stringify(result)));
    controller.close();
   },
  }),{status:403});
  const replies:(Response | Promise<Response>)[]=[denied];
  vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>{
   if(init.method!=='POST')return Response.json(response());
   posts.push(String(init.body));
   return replies.shift() ?? Response.json({});
  });
  const mount=()=>render(<WorkProgramWorkflow {...props()}/>);
  const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
  const note='Review note or requested changes';
  const type=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
  const reload=async()=>{
   await waitFor(()=>expect(screen.queryByLabelText(note)).toBeNull());
   click('Reload review history');
   await screen.findByLabelText(note);
  };
  const finish=async(result:unknown)=>act(async()=>{body.resolve(result);});
  const approve=async()=>{
   await screen.findByLabelText(note);
   type('Review action','approve');
   type(note,' Private approval ');
   click('Save selected action');
   await waitFor(()=>expect(screen.queryByLabelText(note)).toBeNull());
   expect(screen.queryByDisplayValue(' Private approval ')).toBeNull();
   expect(sessionStorage.getItem(keyForReview)).toBe(posts[0]);
  };
  return {mount,click,note,type,reload,finish,approve,replies,posts};
 }

 it.each(['before reload','after reload','after remount','after refused retry'])('releases a refused approval %s and lets the writer comment',async timing=>{
  const {mount,click,note,type,reload,finish,approve,replies,posts}=delayedApproval();
  const view=mount();
  await approve();
  if(timing==='before reload')await finish(refusal);
  if(timing==='after remount'){
   view.unmount();mount();
   await screen.findByLabelText(note);
  } else await reload();
  expect(screen.getByLabelText(note)).toHaveValue(' Private approval ');
  if(timing==='after refused retry'){
   replies.push(Response.json(refusal,{status:403}));
   click('Retry');
   await reload();
   expect(posts).toEqual([posts[0],posts[0]]);
  }
  type('Review action','comment');
  type(note,'New comment');
  if(timing!=='before reload')await finish(refusal);
  expect(screen.getByLabelText(note)).toHaveValue('New comment');
  click('Save selected action');
  expect(JSON.parse(posts.at(-1)!)).toMatchObject({kind:'comment',note:'New comment'});
  await waitFor(()=>expect(screen.getByLabelText(note)).toHaveValue(''));
  expect(sessionStorage.getItem(keyForReview)).toBeNull();
  expect(screen.queryByRole('button',{name:'Retry'})).toBeNull();
 });

 it.each(['changed user','incomplete','unknown retry','unknown first','newer request'])('keeps the exact outstanding action after a delayed 403 and %s',async scenario=>{
  const {mount,click,note,type,reload,finish,approve,replies,posts}=delayedApproval();
  const view=mount();
  await approve();
  await reload();
  const unknown=Response.json({error:'Not confirmed'},{status:503});
  if(scenario==='changed user'||scenario==='incomplete'||scenario==='unknown first'){
   await finish(scenario==='changed user'?SIGNED_IN_AS_ANOTHER:scenario==='incomplete'?{}:Promise.reject(new Error('Lost body')));
   replies.push(Response.json(refusal,{status:403}));
   click('Retry');
   await reload();
  } else {
   if(scenario==='unknown retry')replies.push(unknown);
   click('Retry');
   if(scenario==='newer request'){
    await waitFor(()=>expect(screen.getByLabelText(note)).toHaveValue(''));
    type('Review action','comment');
    type(note,'Newer request');
    replies.push(unknown);
    click('Save selected action');
   }
   await screen.findByRole('button',{name:'Retry'});
   await finish(refusal);
  }
  expect(posts[1]).toBe(posts[0]);
  const pending=scenario==='newer request'?posts[2]:posts[0];
  expect(sessionStorage.getItem(keyForReview)).toBe(pending);
  view.unmount();mount();
  await screen.findByRole('button',{name:'Retry'});
  click('Retry');
  await waitFor(()=>expect(sessionStorage.getItem(keyForReview)).toBeNull());
  expect(posts.at(-1)).toBe(pending);
 });

 it.each([403,503])('waits for an overlapping retry before settling a refused approval (retry %i)',async status=>{
  const {mount,click,note,reload,finish,approve,replies,posts}=delayedApproval();
  const retry=Promise.withResolvers<Response>();
  replies.push(retry.promise);
  mount();
  await approve();
  await reload();
  click('Retry');
  await finish(refusal);
  expect(posts).toEqual([posts[0],posts[0]]);
  expect(sessionStorage.getItem(keyForReview)).toBe(posts[0]);
  await act(async()=>retry.resolve(Response.json(refusal,{status})));
  if(status===403)await reload();
  expect(screen.getByLabelText(note)).toHaveValue(' Private approval ');
  expect(sessionStorage.getItem(keyForReview)).toBe(status===403?null:posts[0]);
  expect(Boolean(screen.queryByRole('button',{name:'Retry'}))).toBe(status===503);
 });

 it('preserves an unknown first result when the retry loses access and its refusal arrives after remount',async()=>{
  const {mount,click,note,reload,finish,replies,posts,type}=delayedApproval();
  replies.unshift(Response.json({error:'Unconfirmed'},{status:503}));
  mount();
  await screen.findByLabelText(note);
  type('Review action','approve');
  type(note,' Exact approval ');
  click('Save selected action');
  fireEvent.click(await screen.findByRole('button',{name:'Retry'}));
  await reload();
  await finish(refusal);
  expect(sessionStorage.getItem(keyForReview)).toBe(posts[0]);
  type(note,'Later note');
  click('Retry');
  await waitFor(()=>expect(sessionStorage.getItem(keyForReview)).toBeNull());
  expect(posts).toEqual([posts[0],posts[0],posts[0]]);
  expect(screen.getByLabelText(note)).toHaveValue('Later note');
 });

 it.each([200,409])('keeps the second pending comment across a late %i and reload',async status=>{
  const first=Promise.withResolvers<Response>(), posts:string[]=[];
  vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>{
   if(init.method!=='POST')return Response.json(response());
   posts.push(String(init.body));
   return posts.length===1 ? first.promise : Response.json({}, {status:posts.length===3 ? 503 : 200});
  });
  const view=render(<WorkProgramWorkflow {...props()}/>);
  await screen.findByText(/Review status: Draft/);
  const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
  const comment=(value:string)=>{
   fireEvent.change(screen.getByLabelText('Review note or requested changes'),{target:{value}});
   click('Save selected action');
  };
  fireEvent.change(screen.getByLabelText('Review action'),{target:{value:'comment'}});
  comment('First');
  view.rerender(<WorkProgramWorkflow {...props()} canWrite={false}/>);
  view.rerender(<WorkProgramWorkflow {...props()}/>);
  await screen.findByText(/Review status: Draft/);
  click('Retry');
  await waitFor(()=>expect(screen.getByLabelText('Review note or requested changes')).toHaveValue(''));
  comment('Second');
  await screen.findByRole('button',{name:'Retry'});
  expect(posts).toHaveLength(3);
  await act(async()=>first.resolve(Response.json({}, {status})));
  view.unmount();
  render(<WorkProgramWorkflow {...props()}/>);
  await screen.findByText(/Review status: Draft/);
  expect(sessionStorage.getItem('owp-review:user:program')).toBe(posts[2]);
  click('Retry');
  await waitFor(()=>expect(posts).toEqual([posts[0],posts[0],posts[2],posts[2]]));
  expect(JSON.parse(posts[2]).requestId).not.toBe(JSON.parse(posts[0]).requestId);
 });
 it('does not clear a different stored comment while the original form stays open',async()=>{
  const key='owp-review:user:program';
  const late=Promise.withResolvers<Response>();
  vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>init.method==='POST'?late.promise:Response.json(response()));
  render(<WorkProgramWorkflow {...props()}/>);
  await screen.findByText(/Review status: Draft/);
  fireEvent.change(screen.getByLabelText('Review action'),{target:{value:'comment'}});
  fireEvent.change(screen.getByLabelText('Review note or requested changes'),{target:{value:'Original'}});
  fireEvent.click(screen.getByRole('button',{name:'Save selected action'}));
  const other=JSON.stringify({...JSON.parse(sessionStorage.getItem(key)!),requestId:crypto.randomUUID(),note:'Other'});
  sessionStorage.setItem(key,other);
  await act(async()=>late.resolve(Response.json({})));
  expect(sessionStorage.getItem(key)).toBe(other);
 });
 it.each([false, true])('keeps a newer note when the original action is retried (remount %s)',async remount=>{
  const posts:RequestInit[]=[];
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init:RequestInit)=>{
   if(init.method!=='POST')return Response.json(response());
   posts.push(init);
   return posts.length===1?Response.json(SIGNED_IN_AS_ANOTHER,{status:403}):Response.json({});
  }));
  const open=()=>render(<WorkProgramWorkflow {...props()} />);
  const note=()=>screen.getByLabelText('Review note or requested changes');
  let view=open();
  await screen.findByText(/Review status: Draft/);
  fireEvent.change(screen.getByLabelText('Review action'),{target:{value:'comment'}});
  fireEvent.change(note(),{target:{value:' Original note '}});
  fireEvent.click(screen.getByRole('button',{name:'Save selected action'}));
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  expect(screen.queryByDisplayValue(' Original note ')).toBeNull();
  expect(screen.queryByText('Retry',{selector:'button'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Reload review history'}));
  await screen.findByText(/Review status: Draft/);
  fireEvent.change(note(),{target:{value:'Newer note'}});
  if(remount){view.unmount();view=open();await screen.findByText(/Review status: Draft/);}
  fireEvent.click(screen.getByRole('button',{name:'Retry'}));
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Retry'})).toBeNull());
  expect(note()).toHaveValue('Newer note');
  expect(screen.getByText(/still unsaved/i)).toBeInTheDocument();
  expect(posts).toHaveLength(2);
  expect(JSON.parse(String(posts[1].body))).toEqual(JSON.parse(String(posts[0].body)));
  expect(posts.map(post=>new Headers(post.headers).get('x-openplan-expected-user'))).toEqual(['user','user']);
  expect(sessionStorage.getItem('owp-review:user:program')).toBeNull();
  view.unmount();open();await screen.findByText(/Review status: Draft/);
  expect(note()).toHaveValue('Newer note');
  fireEvent.click(screen.getByRole('button',{name:'Save selected action'}));
  await waitFor(()=>expect(note()).toHaveValue(''));
  expect(JSON.parse(String(posts[2].body)).note).toBe('Newer note');
  expect(JSON.parse(String(posts[2].body)).requestId).not.toBe(JSON.parse(String(posts[0].body)).requestId);
  expect(sessionStorage.getItem('owp-review:user:program:draft')).toBeNull();
 });
 it('requires a new public disclosure acknowledgement after selecting another revision or history version',async()=>{
  render(<WorkProgramWorkflow {...props()} />);
  await screen.findByText(/Review status: Draft/);
  fireEvent.change(screen.getByRole('combobox',{name:'Review file audience'}),{target:{value:'public'}});
  const consent=screen.getByRole('checkbox');fireEvent.click(consent);
  expect(screen.getByTestId('disclosure')).toHaveTextContent('true');
  fireEvent.change(screen.getByRole('combobox',{name:'Version to review'}),{target:{value:two.id}});
  expect(screen.getByTestId('disclosure')).toHaveTextContent('false');
  fireEvent.click(consent);expect(screen.getByTestId('disclosure')).toHaveTextContent('true');
  sequence=1;fireEvent.click(screen.getByRole('button',{name:'Reload review history'}));
  await waitFor(()=>expect(screen.getByTestId('disclosure')).toHaveTextContent('false'));
 });
 it('recovers unfinished notes against their original revision when a newer one appears',async()=>{
  const view=render(<WorkProgramWorkflow {...props()} />);await screen.findByText(/Review status: Draft/);
  fireEvent.change(screen.getByRole('combobox',{name:'Review action'}),{target:{value:'comment'}});
  fireEvent.change(screen.getByLabelText('Review note or requested changes'),{target:{value:'Comment about revision one'}});
  await waitFor(()=>expect(sessionStorage.getItem('owp-review:user:program:draft')).toContain(one.id));
  view.unmount();render(<WorkProgramWorkflow {...props(two)} />);
  await waitFor(()=>expect(screen.getByLabelText('Review note or requested changes')).toHaveValue('Comment about revision one'));
  expect(screen.getByRole('combobox',{name:'Version to review'})).toHaveValue(one.id);
 });
 it('says where to upload a supporting document when none can be chosen',async()=>{
  const view=render(<WorkProgramWorkflow {...props()} />);await screen.findByText(/Review status: Draft/);
  fireEvent.change(screen.getByRole('combobox',{name:'Review action'}),{target:{value:'adoption'}});
  expect(screen.getByRole('group',{name:'Supporting documents'})).toHaveTextContent('No document here has its original file. Upload it in Documents, then reload this page.');
  expect(screen.getByRole('link',{name:'Upload it in Documents'})).toHaveAttribute('href','/knowledge-base?workspaceId=team%201');
  view.unmount();render(<WorkProgramWorkflow {...props()} documents={[{id:two.id,title:'Board resolution'}]} />);
  await screen.findByRole('checkbox',{name:'Board resolution'});
  expect(screen.queryByRole('link',{name:'Upload it in Documents'})).toBeNull();
 });
 it.each(['switch version','retype comment'])('retires only the submitted comment on remount and retry (%s)',async action=>{
  const retyped=action==='retype comment';
  const postBodies:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>{
   if(init?.method==='POST'){postBodies.push(String(init.body));if(postBodies.length===1)throw new Error('Synthetic lost response');return {ok:true,json:async()=>({event:{id:'event'}})};}
   return {ok:true,json:async()=>response()};
  }));
  render(<WorkProgramWorkflow {...props()} />);await screen.findByText(/Review status: Draft/);
  fireEvent.change(screen.getByRole('combobox',{name:'Review action'}),{target:{value:'comment'}});
  fireEvent.change(screen.getByLabelText('Review note or requested changes'),{target:{value:'Exact retry'}});
  fireEvent.click(screen.getByRole('button',{name:'Save selected action'}));
  await screen.findByText('This may not have been saved. Retry it.');
  const note=()=>screen.getByLabelText('Review note or requested changes');
  if(!retyped)fireEvent.change(screen.getByLabelText('Version to review'),{target:{value:two.id}});
  if(retyped){
   fireEvent.change(note(),{target:{value:''}});
   fireEvent.change(note(),{target:{value:'Exact retry'}});
  }
  cleanup();
  render(<WorkProgramWorkflow {...props()} />);
  await screen.findByText(/Review status: Draft/);
  expect(screen.getByLabelText('Version to review')).toHaveValue(retyped?one.id:two.id);
  fireEvent.click(screen.getByRole('button',{name:'Retry'}));
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Retry'})).toBeNull());
  expect(postBodies).toEqual([postBodies[0],postBodies[0]]);
  expect(note()).toHaveValue(retyped?'Exact retry':'');
  if(!retyped){
   await act(async()=>{fireEvent.change(screen.getByLabelText('Version to review'),{target:{value:one.id}});});
   expect(screen.getByRole('button',{name:'Save selected action'})).toBeDisabled();
  }
 });
 it('sends only visible authority fields after switching to a comment',async()=>{
  let sent:Record<string,unknown>|undefined;
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>{
   if(init?.method==='POST'){sent=JSON.parse(String(init.body));return {ok:true,json:async()=>({event:{id:'event'}})};}
   return {ok:true,json:async()=>response()};
  }));
  render(<WorkProgramWorkflow {...props()} />);await screen.findByText(/Review status: Draft/);
  fireEvent.change(screen.getByRole('combobox',{name:'Review action'}),{target:{value:'adoption'}});
  fireEvent.change(screen.getByLabelText('Who decided'),{target:{value:'Prior authority'}});
  fireEvent.change(screen.getByLabelText('What it covers, and any conditions'),{target:{value:'Prior scope'}});
  fireEvent.change(screen.getByLabelText('Decision or authorization date'),{target:{value:'2026-09-07'}});
  fireEvent.change(screen.getByRole('combobox',{name:'Review action'}),{target:{value:'comment'}});
  fireEvent.change(screen.getByLabelText('Review note or requested changes'),{target:{value:'Independent comment'}});
  fireEvent.click(screen.getByRole('button',{name:'Save selected action'}));
  await waitFor(()=>expect(sent).toBeDefined());
  expect(sent).toMatchObject({kind:'comment',authority:'',scope:'',evidenceDate:null,reviewerIds:[],dueOn:null,targetEventId:null});
 });

 it.each(['{broken', JSON.stringify({revisionId:one.id,revisionHash:'wrong',form:{kind:'comment',note:'Retain me',visibility:'internal'}})])('preserves unreadable or mismatched recovered draft text: %s',async raw=>{
  sessionStorage.setItem('owp-review:user:program:draft',raw);
  render(<WorkProgramWorkflow {...props(two)} />);
  await waitFor(()=>expect(sessionStorage.getItem('owp-review:user:program:unreadable')).toBe(raw));
  expect(screen.getByRole('combobox',{name:'Version to review'})).toHaveValue(two.id);
  expect(screen.getByLabelText('Review note or requested changes')).toHaveValue('');
  expect(screen.getByDisplayValue(raw)).toBeInTheDocument();
 });

 it('keeps recovered text and retry private until review history confirms access',async()=>{
  const key='owp-review:user:program';
  let offline=false;
  vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>init.method==='POST'||offline
   ? Response.json({error:'Offline'},{status:503}) : Response.json(response()));
  const view=render(<WorkProgramWorkflow {...props()}/>);
  await screen.findByText(/Review status: Draft/);
  fireEvent.change(screen.getByLabelText('Review action'),{target:{value:'comment'}});
  fireEvent.change(screen.getByLabelText('Review note or requested changes'),{target:{value:'Private note'}});
  fireEvent.click(screen.getByRole('button',{name:'Save selected action'}));
  await screen.findByRole('button',{name:'Retry'});
  view.unmount();
  sessionStorage.setItem(key+':unreadable','Private backup');
  offline=true;
  render(<WorkProgramWorkflow {...props()}/>);
  await screen.findByText('Offline');
  expect(screen.queryByDisplayValue('Private note')).toBeNull();
  expect(screen.queryByDisplayValue('Private backup')).toBeNull();
  expect(screen.queryByRole('button',{name:'Retry'})).toBeNull();
  offline=false;
  fireEvent.click(screen.getByRole('button',{name:'Reload review history'}));
  await screen.findByRole('button',{name:'Retry'});
  expect(screen.getByDisplayValue('Private note')).toBeInTheDocument();
  expect(screen.getByDisplayValue('Private backup')).toBeInTheDocument();
 });
 it('lets the planner remove unavailable selections from a recovered form',async()=>{
  sessionStorage.setItem('owp-review:user:program:draft',JSON.stringify({revisionId:one.id,revisionHash:one.content_sha256,form:{kind:'submit',note:'Saved review request',visibility:'internal',reviewerIds:[two.id],documentIds:[one.id]}}));
  render(<WorkProgramWorkflow {...props()} />);await screen.findByText(/Review status: Draft/);
  const reviewer=screen.getByRole('checkbox',{name:/Unavailable reviewer/});
  const document=screen.getByRole('checkbox',{name:/Unavailable document/});
  expect(reviewer).toBeChecked();expect(document).toBeChecked();
  fireEvent.click(reviewer);fireEvent.click(document);
  await waitFor(()=>{
   const saved=JSON.parse(sessionStorage.getItem('owp-review:user:program:draft')!);
   expect(saved.form.reviewerIds).toEqual([]);expect(saved.form.documentIds).toEqual([]);
  });
 });

});

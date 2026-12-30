import { renderToString } from "react-dom/server";
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {submitPortalInput} from '@/lib/engagement/submit-portal-input';
import {PORTAL_PHOTO_BYTES,uploadPortalPhoto} from '@/lib/engagement/portal-photo';
import {PublicMapSidebar} from '@/components/engagement/public-map-sidebar';
import {PortalSubmissionForm} from '@/components/engagement/portal-submission-form';
import {createPortalTranslator} from '@/lib/engagement/portal-i18n/translator';
import {buildPortalMessageBundle} from '@/lib/engagement/portal-i18n/messages';
import {resolvePortalLocale} from '@/lib/engagement/portal-i18n/locales';
import type {PortalText} from '@/lib/engagement/portal-i18n/operator-text';
const {refresh}=vi.hoisted(()=>({refresh:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh})}));
const translator=createPortalTranslator(buildPortalMessageBundle(resolvePortalLocale({requested:'en',acceptLanguage:null})));
function setup(){render(<PublicMapSidebar campaignTitle="Main Street" shareToken="retry-photo-test" acceptingSubmissions categories={[]} demographicsEnabled={false} translator={translator} geometry={null} onClearGeometry={()=>{}} drawMode="point" onDrawModeChange={()=>{}} mapAvailable={false}/>);}
const next=()=>fireEvent.click(screen.getByRole('button',{name:'Next'}));
beforeEach(()=>{localStorage.clear();vi.stubGlobal("Image", class { async decode() {} });vi.stubGlobal('URL',Object.assign(URL,{createObjectURL:vi.fn(()=> 'blob:photo'),revokeObjectURL:vi.fn()}));});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
it("waits for hydration before accepting the place in a public comment", async () => {
  const form = <PortalSubmissionForm campaignTitle="Main Street" shareToken="retry-photo-test" acceptingSubmissions categories={[]}
    demographicsEnabled={false} translator={translator}
    place={{ source: "stage", mapAvailable: false, geometry: null, drawMode: "point", onDrawModeChange: vi.fn(), onClearGeometry: vi.fn() }} />;
  const container = document.createElement("div");
  container.innerHTML = renderToString(form);
  const place = container.querySelector("#portal-where-words")!;
  expect(place).toBeDisabled();
  const view = render(form, { container, hydrate: true });
  await waitFor(() => expect(place).toBeEnabled());
  fireEvent.change(place, { target: { value: "At the library" } });
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  expect(view.getByTestId("portal-step-what")).toBeTruthy();
  await waitFor(() => expect(JSON.parse(localStorage.getItem("openplan-engagement-draft:retry-photo-test:new")!)).toMatchObject({
    whereWords: "At the library",
  }));
});

function mockPhotoCanvas() {
 const bitmap = { width: 3000, height: 4000, close: vi.fn() };
 const decode = vi.fn(async () => bitmap);
 vi.stubGlobal("createImageBitmap", decode);
 const drawImage = vi.fn();
 vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({drawImage,fillRect:vi.fn()} as unknown as CanvasRenderingContext2D);
 vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, type) => done(new Blob(["pixels"], {type})));
 return { bitmap, decode, drawImage };
}

it("re-encodes an oriented phone photo, retries under the size ceiling and handles a plain 413", async () => {
 const {bitmap,decode,drawImage} = mockPhotoCanvas();
 vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce((done) => done(new Blob([new Uint8Array(4_000_000)], {type:"image/jpeg"})));
 const fetchPhoto = vi.fn(async (_url:string, _init:RequestInit) => new Response("Request too large", {status:413}));
 vi.stubGlobal("fetch",fetchPhoto);
 const photoFile = new File([new Uint8Array(6_000_000)], "phone.png", {type:"image/png"});
 const result = await submitPortalInput({shareToken:"photo-test", photoFile, body:"Crossing", website:""});
 expect(result).toMatchObject({ok:false,stage:"photo",photoError:"tooLarge"});
 expect(decode).toHaveBeenCalledWith(photoFile,{imageOrientation:"from-image"});
 expect(drawImage).toHaveBeenCalledWith(bitmap,0,0,1800,2400);
 expect(bitmap.close).toHaveBeenCalled();
 expect(fetchPhoto).toHaveBeenCalledTimes(1);
 const init = fetchPhoto.mock.calls[0][1];
 expect(init.headers).toMatchObject({"content-type":"image/jpeg"});
 expect(init.body).toMatchObject({type:"image/jpeg",size:6});
});

const photoReply = () => vi.fn(async (_url:string, _init:RequestInit) => new Response(JSON.stringify({photoPath:"campaign/photo.jpg"}),{status:201}));

it("sends a photo within the limit byte for byte, in a browser that cannot redraw one", async () => {
 vi.stubGlobal("createImageBitmap", undefined);
 const send = photoReply();
 vi.stubGlobal("fetch", send);
 const file = new File([new Uint8Array(PORTAL_PHOTO_BYTES)], "phone.webp", {type:"image/webp"});
 expect(await uploadPortalPhoto("photo-test", file)).toEqual({ok:true,path:"campaign/photo.jpg",mime:"image/webp",size:PORTAL_PHOTO_BYTES});
 expect(send.mock.calls[0][1].body).toBe(file);
});

it.each([
 ["has no createImageBitmap", () => vi.stubGlobal("createImageBitmap", undefined)],
 ["has no canvas", () => vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null)],
 ["does not know the orientation option", () => vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new TypeError("enum")))],
])("says an oversized photo is too large when the browser %s", async (_name, breakBrowser) => {
 mockPhotoCanvas();
 breakBrowser();
 const send = vi.fn();
 vi.stubGlobal("fetch", send);
 const file = new File([new Uint8Array(PORTAL_PHOTO_BYTES + 1)], "phone.jpg", {type:"image/jpeg"});
 expect(await uploadPortalPhoto("photo-test", file)).toMatchObject({ok:false,photoError:"tooLarge"});
 expect(send).not.toHaveBeenCalled();
});

it("uses the PNG a browser returns for WebP only when the question accepts PNG", async () => {
 mockPhotoCanvas();
 vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done) => done(new Blob(["pixels"], {type:"image/png"})));
 const send = photoReply();
 vi.stubGlobal("fetch", send);
 const file = new File([new Uint8Array(PORTAL_PHOTO_BYTES + 1)], "phone.webp", {type:"image/webp"});
 expect(await uploadPortalPhoto("photo-test", file, {accept:["image/webp"]})).toMatchObject({photoError:"tooLarge"});
 expect(send).not.toHaveBeenCalled();
 expect(await uploadPortalPhoto("photo-test", file, {accept:["image/png","image/webp"]})).toMatchObject({ok:true,mime:"image/png",size:6});
 expect(send.mock.calls[0][1].headers).toMatchObject({"content-type":"image/png"});
});

it("keeps the typed comment when an oversized photo cannot be resized, and sends it without the photo", async () => {
 vi.stubGlobal("createImageBitmap", undefined);
 const send = vi.fn(async (_url:string, _init:RequestInit) => new Response(JSON.stringify({success:true,submissionId:"received-id"}),{status:201}));
 vi.stubGlobal("fetch", send);
 setup();await waitFor(()=>expect(localStorage.length).toBeGreaterThan(0));next();
 fireEvent.change(document.querySelector("#portal-body")!,{target:{value:"The crossing is too wide"}});next();
 fireEvent.change(document.querySelector("#portal-photo")!,{target:{files:[new File([new Uint8Array(PORTAL_PHOTO_BYTES + 1)],"phone.jpg",{type:"image/jpeg"})]}});await waitFor(() => expect(screen.getByRole("button", {name: "Next"})).toBeEnabled());next();next();
 fireEvent.click(screen.getByRole("button",{name:"Send what I wrote"}));
 await screen.findAllByText(/Photo is too large/);
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:/3\.\s*Photo and details/}));
 fireEvent.click(screen.getByRole("button",{name:/Remove photo/i}));next();next();
 fireEvent.click(screen.getByRole("button",{name:"Send what I wrote"}));
 await waitFor(()=>expect(send).toHaveBeenCalledTimes(1));
 expect(JSON.parse(send.mock.calls[0][1].body as string).body).toBe("The crossing is too wide");
});

it("does not send an unreadable photo or its comment", async () => {
 const {decode} = mockPhotoCanvas();
 decode.mockRejectedValueOnce(new Error("decode"));
 const send = vi.fn();
 vi.stubGlobal("fetch", send);
 const photoFile = new File([new Uint8Array(PORTAL_PHOTO_BYTES + 1)], "phone.jpg", {type:"image/jpeg"});
 const result = await submitPortalInput({shareToken:"photo-test",photoFile,body:"Crossing",website:""});
 expect(result).toMatchObject({ok:false,stage:"photo",photoError:"unreadable"});
 expect(send).not.toHaveBeenCalled();
});

it("rejects an image that cannot open before leaving the photo step and keeps the previous photo", async () => {
  const decode = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Damaged PNG"));
  vi.stubGlobal("Image", class { decode = decode; });
  setup();
  await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
  next();
  fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "A crossing" } });
  next();
  const choose = (name: string) => fireEvent.change(document.querySelector("#portal-photo")!, { target: { files: [new File(["image"], name, { type: "image/png" })] } });
  choose("one.png");
  expect(await screen.findByAltText("Preview of the attached photo")).toBeInTheDocument();
  choose("bad.png");
  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  expect(await screen.findByRole("alert")).toHaveTextContent("We could not read this photo.");
  next(); next();
  expect(screen.getByTestId("portal-step-send")).toHaveTextContent("one.png");
  expect(screen.getByTestId("portal-step-send")).not.toHaveTextContent("bad.png");
});

it("replays one committed photo comment after a lost reply with storage blocked", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Blocked"); });
  const committed = new Map<string, string>();
  const requests: string[] = [];
  const receipt = { submissionId: "original-receipt", receivedAt: "2026-12-29T18:30:00Z" };
  let uploads = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/photo-upload")) return Response.json({ photoPath: "campaign/" + ++uploads + ".png" });
    const body = String(init.body);
    const { requestId } = JSON.parse(body);
    requests.push(body);
    const saved = committed.get(requestId);
    if (!saved) {
      committed.set(requestId, body);
      throw new Error("Reply lost after commit");
    }
    if (saved !== body) return Response.json({ previousReceipt: receipt }, { status: 409 });
    return Response.json({ success: true, ...receipt, replayed: true });
  }));
  setup();
  await screen.findByText(/Browser storage is unavailable/);
  next();
  fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "Fix this crossing" } });
  next();
  fireEvent.change(document.querySelector("#portal-photo")!, { target: { files: [new File(["image"], "walk.png", { type: "image/png" })] } });
  await screen.findByAltText("Preview of the attached photo");
  next();
  next();
  const send = screen.getByRole("button", { name: "Send what I wrote" });
  fireEvent.click(send);
  await waitFor(() => expect(requests).toHaveLength(1));
  await waitFor(() => expect(send).toBeEnabled());
  expect(JSON.parse(requests[0])).toMatchObject({ requestId: expect.any(String), photoPath: "campaign/1.png" });
  fireEvent.click(send);
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]).toBe(requests[0]);
  expect(uploads).toBe(1);
  expect(committed.size).toBe(1);
  expect(await screen.findByTestId("portal-sidebar-received")).toHaveTextContent(receipt.submissionId.slice(0, 8));
  const href = screen.getByRole("link", { name: "Save receipt" }).getAttribute("href")!;
  expect(decodeURIComponent(href)).toContain("Receipt " + receipt.submissionId + "\n");
  expect(decodeURIComponent(href)).toContain("Fix this crossing");
});

describe('photograph choices after an interrupted submission',()=>{
 for(const action of ['remove','replace'])it.each([false,true])(`honors ${action} after upload succeeds but submission fails (reload %s)`,async(reload)=>{
  const bodies:Record<string,unknown>[]=[],uploads:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
   if(url.endsWith('/photo-upload')){uploads.push((init.body as File).name);return new Response(JSON.stringify({photoPath:`campaign/photo-${uploads.length}.png`}),{status:201});}
   bodies.push(JSON.parse(init.body as string));return new Response(JSON.stringify(bodies.length===1?{error:'Interrupted'}:{success:true,submissionId:'received-id'}),{status:bodies.length===1?503:201});
  }));
  setup();await waitFor(()=>expect(localStorage.length).toBeGreaterThan(0));next();fireEvent.change(document.querySelector('#portal-body')!,{target:{value:'A demonstration photo report'}});next();
  fireEvent.change(document.querySelector('#portal-photo')!,{target:{files:[new File(['first'],'first.png',{type:'image/png'})]}});await waitFor(() => expect(screen.getByRole("button", {name: "Next"})).toBeEnabled());next();next();
  expect(screen.getByTestId('portal-step-send')).toHaveTextContent('first.png');
  fireEvent.click(screen.getByRole('button',{name:'Send what I wrote'}));await waitFor(()=>expect(bodies).toHaveLength(1));
  if (reload) {
    // The upload succeeded, so a reload will send that same photo on retry.
    cleanup();setup();
    next();await screen.findByDisplayValue('A demonstration photo report');next();next();next();
    expect(screen.getByTestId('portal-step-send')).toHaveTextContent('first.png');
  }
  fireEvent.click(screen.getByRole('button',{name:/3\.\s*Photo and details/}));
  if(action==='remove')fireEvent.click(screen.getByRole('button',{name:/Remove photo/i}));else fireEvent.change(document.querySelector('#portal-photo')!,{target:{files:[new File(['second'],'second.png',{type:'image/png'})]}});
  await waitFor(() => expect(screen.getByRole("button", {name: "Next"})).toBeEnabled());
  next();next();
  const review=screen.getByTestId('portal-step-send');
  expect(review).not.toHaveTextContent('first.png');
  if(action==='replace')expect(review).toHaveTextContent('second.png');
  fireEvent.click(screen.getByRole('button',{name:'Send what I wrote'}));await waitFor(()=>expect(bodies).toHaveLength(2));
  expect(bodies[1].requestId).toBe(bodies[0].requestId);expect(bodies[1].photoPath).toBe(action==='remove'?undefined:'campaign/photo-2.png');expect(uploads).toEqual(action==='remove'?['first.png']:['first.png','second.png']);
 });
 it("does not promise a photo that never uploaded before reload", async () => {
   localStorage.setItem("openplan-engagement-draft:retry-photo-test:new", JSON.stringify({
     version: 1, requestId: "11111111-1111-4111-8111-111111111111", body: "A crossing",
     hadPhoto: true, photoName: "missing.jpg",
   }));
   setup();
   await screen.findByText(/attach your photo again/i);
   next();next();next();next();
   expect(screen.getByTestId("portal-step-send")).not.toHaveTextContent("missing.jpg");
 });
 for(const action of ['send','remove'])it(`shows the uploaded photo after a reload and honors ${action}`,async()=>{
  const bodies:Record<string,unknown>[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
   if(url.endsWith('/photo-upload'))return new Response(JSON.stringify({photoPath:'campaign/photo-1.png'}),{status:201});
   bodies.push(JSON.parse(init.body as string));return new Response(JSON.stringify(bodies.length===1?{error:'Interrupted'}:{success:true,submissionId:'received-id'}),{status:bodies.length===1?503:201});
  }));
  setup();await waitFor(()=>expect(localStorage.length).toBeGreaterThan(0));next();fireEvent.change(document.querySelector('#portal-body')!,{target:{value:'A demonstration photo report'}});next();
  fireEvent.change(document.querySelector('#portal-photo')!,{target:{files:[new File(['first'],'first.png',{type:'image/png'})]}});await waitFor(() => expect(screen.getByRole("button", {name: "Next"})).toBeEnabled());next();next();fireEvent.click(screen.getByRole('button',{name:'Send what I wrote'}));await waitFor(()=>expect(bodies).toHaveLength(1));
  // Two reloads: the file and its preview are gone, the upload is not.
  for(let reload=0;reload<2;reload+=1){
   cleanup();setup();await waitFor(()=>expect((document.querySelector('#portal-body') as HTMLTextAreaElement|null)?.value??screen.queryByRole('button',{name:'Next'})).toBeTruthy());
   next();await waitFor(()=>expect((document.querySelector('#portal-body') as HTMLTextAreaElement).value).toBe('A demonstration photo report'));next();
   expect(screen.getByText('Your earlier photo is still attached.')).toBeInTheDocument();
   expect(screen.queryByText(/attach your photo again/)).toBeNull();
  }
  if(action==='remove'){fireEvent.click(screen.getByRole('button',{name:/Remove photo/i}));expect(screen.queryByText('Your earlier photo is still attached.')).toBeNull();}
  next();next();fireEvent.click(screen.getByRole('button',{name:'Send what I wrote'}));await waitFor(()=>expect(bodies).toHaveLength(2));
  expect(bodies[1].requestId).toBe(bodies[0].requestId);expect(bodies[1].photoPath).toBe(action==='remove'?undefined:'campaign/photo-1.png');
 });
 it('never sends an uploaded photo the form does not show',async()=>{
  localStorage.setItem('openplan-engagement-photo:photo-test:11111111-1111-4111-8111-111111111111','campaign/unseen.png');
  const send=vi.fn(async(_url:string,_init:RequestInit)=>new Response(JSON.stringify({success:true,submissionId:'received-id'}),{status:201}));
  vi.stubGlobal('fetch',send);
  const input={shareToken:'photo-test',requestId:'11111111-1111-4111-8111-111111111111',body:'Crossing',website:''};
  await submitPortalInput(input);await submitPortalInput({...input,keepUploadedPhoto:true});
  expect(send.mock.calls.map(([,init])=>JSON.parse(init.body as string).photoPath)).toEqual([undefined,'campaign/unseen.png']);
 });
 it('keeps participation available when browser storage cannot be read',async()=>{vi.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw new Error('Storage disabled');});setup();await screen.findByText(/Browser storage is unavailable/);next();expect(document.querySelector('#portal-body')).toBeTruthy();});
});

describe("a campaign the team changed under a draft", () => {
  const KEY = "openplan-engagement-draft:retry-photo-test:new";
  const TOPIC = "22222222-2222-4222-8222-222222222222";
  const form = (configurationVersionId: string, categories: { id: string; labelText: PortalText }[] = []) => (
    <PublicMapSidebar campaignTitle="Main Street" shareToken="retry-photo-test" configurationVersionId={configurationVersionId} acceptingSubmissions categories={categories} demographicsEnabled={false} translator={translator} geometry={null} onClearGeometry={() => {}} drawMode="point" onDrawModeChange={() => {}} mapAvailable={false} />
  );

  // The draft was kept under "a" or, already warned about at the top of the form, an older version.
  it.each(["a", "older"])("says so by the send button, keeps the words, and does not send a topic that is gone (draft %s)", async (version) => {
    localStorage.setItem(KEY, JSON.stringify({ version: 1, configurationVersionId: version, requestId: "11111111-1111-4111-8111-111111111111", body: "A crossing", categoryId: TOPIC }));
    const send = vi.fn(async (_url: string, _init: RequestInit) => send.mock.calls.length === 1
      ? new Response(JSON.stringify({ error: "Changed", code: "CAMPAIGN_CHANGED" }), { status: 409 })
      : new Response(JSON.stringify({ success: true, submissionId: "sent-id" }), { status: 201 }));
    vi.stubGlobal("fetch", send);
    const view = render(form("a"));
    await screen.findByText(version === "a" ? /We brought back a comment/ : /questions or categories changed/);
    next(); next(); next(); next();
    fireEvent.click(screen.getByRole("button", { name: "Send what I wrote" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/questions or categories changed/);
    expect(refresh).toHaveBeenCalledOnce();
    view.rerender(form("b"));
    // Once, by the button, and still there when the campaign has loaded again.
    expect(screen.getByText(/questions or categories changed/).closest("[data-testid]")).toBe(screen.getByTestId("portal-submit-error"));
    expect(screen.getByTestId("portal-review-body")).toHaveTextContent("A crossing");
    fireEvent.click(screen.getByRole("button", { name: "Send what I wrote" }));
    await screen.findByTestId("portal-sidebar-received");
    const body = JSON.parse(send.mock.calls[1][1].body as string);
    expect(body).toMatchObject({ body: "A crossing", configurationVersionId: "b" });
    expect(body).not.toHaveProperty("categoryId");
  });
});

describe('retained receipt and edited draft have separate meaning',()=>{
 it('keeps the earlier receipt free of the edited text and uses a new identifier only after the participant chooses it',async()=>{
  const bodies:Record<string,unknown>[]=[];
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init:RequestInit)=>{bodies.push(JSON.parse(init.body as string));return new Response(JSON.stringify(bodies.length===1?{error:'Already received',previousReceipt:{submissionId:'earlier-id',receivedAt:'2026-09-01'}}:{success:true,submissionId:'new-id'}),{status:bodies.length===1?409:201});}));
  setup();await waitFor(()=>expect(localStorage.length).toBeGreaterThan(0));next();fireEvent.change(document.querySelector('#portal-body')!,{target:{value:'Edited and still unsent'}});next();next();next();fireEvent.click(screen.getByRole('button',{name:'Send what I wrote'}));
  await screen.findByText(/An earlier version was received/);expect(screen.getByRole('alert')).toHaveFocus();const href=screen.getByRole('link',{name:'Save receipt'}).getAttribute('href')!;expect(decodeURIComponent(href)).toMatch(/Main Street\nReceipt earlier-id\nSep 1, 2026/);expect(decodeURIComponent(href)).not.toContain('Edited and still unsent');
  fireEvent.click(screen.getByRole('button',{name:'Keep this edited draft as a new contribution'}));fireEvent.click(screen.getByRole('button',{name:'Send what I wrote'}));await waitFor(()=>expect(bodies).toHaveLength(2));expect(bodies[1].requestId).not.toBe(bodies[0].requestId);expect(bodies[1].body).toBe('Edited and still unsent');await screen.findByTestId('portal-sidebar-received');
 });
 it('restores optional participant details and keeps an existing receipt accessible after closing',async()=>{
  localStorage.setItem('openplan-engagement-draft:retry-photo-test:new',JSON.stringify({version:1,body:'Original',geometry:{type:'LineString',coordinates:[[1,2],[1,2]]},requestId:'11111111-1111-4111-8111-111111111111',ageBand:'35_44',zip5:'95945',primaryLanguage:'en',raceEthnicity:['white'],householdTenure:'rent',receipt:{submissionId:'saved-id',receivedAt:'2026-09-01'}}));
  render(<PublicMapSidebar campaignTitle="Main Street" shareToken="retry-photo-test" acceptingSubmissions={false} categories={[]} demographicsEnabled translator={translator} geometry={null} onClearGeometry={()=>{}} drawMode="point" onDrawModeChange={()=>{}} mapAvailable={false}/>);
  await screen.findByTestId('portal-sidebar-received');await waitFor(()=>{const saved=JSON.parse(localStorage.getItem('openplan-engagement-draft:retry-photo-test:new')!);expect(saved).toMatchObject({ageBand:'35_44',zip5:'95945',primaryLanguage:'en',raceEthnicity:['white'],householdTenure:'rent'});});
 });
});

it("keeps the attached photo when a wrong file is refused", async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/photo-upload")) return new Response(JSON.stringify({ photoPath: "campaign/first.png" }), { status: 201 });
    bodies.push(JSON.parse(init.body as string));
    return new Response(JSON.stringify({ success: true, submissionId: "received-id" }), { status: 201 });
  }));
  setup();
  await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
  next();
  fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "A crossing" } });
  next();
  const choose = (file: File) => fireEvent.change(document.querySelector("#portal-photo")!, { target: { files: [file] } });
  choose(new File(["first"], "first.png", { type: "image/png" }));
  await screen.findByAltText("Preview of the attached photo");
  choose(new File(["notes"], "notes.txt", { type: "text/plain" }));
  expect(screen.getByText("Please choose a JPEG, PNG, or WebP image.")).toBeInTheDocument();
  expect(screen.getByAltText("Preview of the attached photo")).toBeInTheDocument();
  next(); next();
  fireEvent.click(screen.getByRole("button", { name: "Send what I wrote" }));
  await waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0].photoPath).toBe("campaign/first.png");
});

describe("a comment kept in the browser of a shared phone", () => {
  const KEY = "openplan-engagement-draft:retry-photo-test:new";
  const base = { version: 1, requestId: "11111111-1111-4111-8111-111111111111" };
  const kept = () => JSON.parse(localStorage.getItem(KEY)!);

  it("says an unsent comment came back, and clears it on request", async () => {
    localStorage.setItem(KEY, JSON.stringify({ ...base, body: "First resident's words", submittedBy: "First resident" }));
    setup();
    expect(await screen.findByRole("status")).toHaveTextContent(/We brought back a comment saved in this browser/);
    fireEvent.click(screen.getByRole("button", { name: "Start a new draft" }));
    await waitFor(() => expect(kept()).toMatchObject({ body: "", submittedBy: "" }));
    expect(screen.queryByText(/We brought back/)).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    next();
    expect(document.querySelector("#portal-body")).toHaveValue("");
  });

  it.each([undefined, "an-earlier-version"])("says nothing about a draft that holds nothing, kept under version %s", async (configurationVersionId) => {
    localStorage.setItem(KEY, JSON.stringify({ ...base, body: "", configurationVersionId }));
    setup();
    await waitFor(() => expect(kept()).toHaveProperty("whereWords", ""));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("tells a shared computer how to clear a sent comment, and the button clears it", async () => {
    localStorage.setItem(KEY, JSON.stringify({ ...base, body: "First resident's words", receipt: { submissionId: "sent-id", receivedAt: null } }));
    setup();
    expect(await screen.findByText(/On a shared computer, use the button below to clear it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear the saved copy · Share another response" }));
    await waitFor(() => expect(kept().body).toBe(""));
    expect(localStorage.getItem(KEY)).not.toContain("First resident");
  });

  describe("when it is sent", () => {
    const sending = async () => {
      localStorage.setItem(KEY, JSON.stringify({ ...base, body: "A crossing" }));
      let arrive!: (response: Response) => void;
      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { arrive = resolve; })));
      setup();
      await screen.findByText(/We brought back a comment/);
      next(); next(); next(); next();
      fireEvent.click(screen.getByRole("button", { name: "Send what I wrote" }));
      return () => act(async () => arrive(new Response(JSON.stringify({ success: true, submissionId: "sent-id" }), { status: 201 })));
    };

    it("keeps the receipt when the reply arrives after the form was closed", async () => {
      const arrive = await sending();
      cleanup();
      await arrive();
      expect(kept()).toMatchObject({ body: "A crossing", receipt: { submissionId: "sent-id" } });
      setup();
      expect(await screen.findByTestId("portal-sidebar-received")).toBeInTheDocument();
    });

    it("leaves newer words from another tab unsent, and opens them next", async () => {
      const arrive = await sending();
      const newer = JSON.stringify({ ...base, body: "A crossing and a bench" });
      localStorage.setItem(KEY, newer);
      await arrive();
      await screen.findByTestId("portal-sidebar-received");
      expect(localStorage.getItem(KEY)).toBe(newer);
      fireEvent.click(screen.getByRole("button", { name: "Clear the saved copy · Share another response" }));
      expect(await screen.findByText(/We brought back a comment/)).toBeInTheDocument();
      next();
      expect(document.querySelector("#portal-body")).toHaveValue("A crossing and a bench");
    });

    it("does not leave a sent comment behind as unsent when the receipt cannot be kept", async () => {
      const arrive = await sending();
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
      await arrive();
      await screen.findByTestId("portal-sidebar-received");
      expect(localStorage.getItem(KEY)).toBeNull();
    });
  });

  describe("while replying to somebody", () => {
    const REPLY_KEY = "openplan-engagement-draft:retry-photo-test:parent-1";
    const rail = (parentItemId: string | null, onCancelReply: () => void) => (
      <PortalSubmissionForm campaignTitle="Main Street" shareToken="retry-photo-test" acceptingSubmissions categories={[]} demographicsEnabled={false} translator={translator}
        place={{ source: "stage", geometry: null, onClearGeometry: () => {}, drawMode: "point", onDrawModeChange: () => {}, mapAvailable: false }}
        parentItemId={parentItemId} replyingToLabel={parentItemId ? "Another resident" : null} onCancelReply={onCancelReply} />
    );
    const openReply = async () => {
      const view = render(rail("parent-1", () => view.rerender(rail(null, () => {}))));
      await waitFor(() => expect(JSON.parse(localStorage.getItem(REPLY_KEY)!)).toHaveProperty("whereWords"));
    };
    const cancelReply = () => fireEvent.click(screen.getByRole("button", { name: "Cancel reply" }));
    const settled = (body: string) => waitFor(() => expect(kept()).toMatchObject({ body, whereWords: "" }));

    it("clears the reply's own copy, and leaves a separate unsent comment alone", async () => {
      localStorage.setItem(REPLY_KEY, JSON.stringify({ ...base, body: "A private reply" }));
      localStorage.setItem(KEY, JSON.stringify({ ...base, requestId: "22222222-2222-4222-8222-222222222222", body: "My separate comment" }));
      await openReply();
      fireEvent.click(screen.getByRole("button", { name: "Start a new draft" }));
      await settled("My separate comment");
      expect(kept().requestId).toBe("22222222-2222-4222-8222-222222222222");
      expect(localStorage.getItem(REPLY_KEY)).toBeNull();
      expect(screen.getByText(/We brought back a comment/)).toBeInTheDocument();
      expect(document.activeElement).not.toBe(document.body);
      next();
      expect(document.querySelector("#portal-body")).toHaveValue("My separate comment");
    });

    // An empty draft is what opening the form once leaves behind.
    it.each([null, { ...base, body: "" }])("keeps what was just typed when the reply is cancelled, and does not call it brought back (saved: %j)", async (saved) => {
      if (saved) localStorage.setItem(KEY, JSON.stringify(saved));
      await openReply();
      next();
      fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "Typed just now" } });
      cancelReply();
      await settled("Typed just now");
      expect(document.querySelector("#portal-body")).toHaveValue("Typed just now");
      expect(screen.queryByText(/We brought back/)).toBeNull();
    });

    it("keeps the open form, and its map, when a brought-back reply is cancelled", async () => {
      localStorage.setItem(REPLY_KEY, JSON.stringify({ ...base, body: "A private reply" }));
      await openReply();
      const form = screen.getByTestId("portal-guided-form");
      cancelReply();
      await settled("A private reply");
      expect(screen.getByTestId("portal-guided-form")).toBe(form);
    });

    it("brings back a separate comment on cancel without the reply's photo, and keeps the reply", async () => {
      localStorage.setItem(KEY, JSON.stringify({ ...base, body: "My separate comment" }));
      await openReply();
      next();
      fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "A reply" } });
      next();
      fireEvent.change(document.querySelector("#portal-photo")!, { target: { files: [new File(["first"], "first.png", { type: "image/png" })] } });
      expect(await screen.findByAltText("Preview of the attached photo")).toBeInTheDocument();
      cancelReply();
      await settled("My separate comment");
      expect(screen.queryByAltText("Preview of the attached photo")).toBeNull();
      expect(kept().hadPhoto).toBe(false);
      expect(JSON.parse(localStorage.getItem(REPLY_KEY)!).body).toBe("A reply");
    });

    it("moves a cancelled reply to the standalone comment and leaves no copy behind", async () => {
      await openReply();
      next();
      fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "Private reply" } });
      const { requestId } = JSON.parse(localStorage.getItem(REPLY_KEY)!);
      cancelReply();
      await settled("Private reply");
      expect(kept().requestId).toBe(requestId);
      await waitFor(() => expect(localStorage.getItem(REPLY_KEY)).toBeNull());
      // Start over on the standalone form, then open Reply on the same comment.
      cleanup();
      render(rail(null, () => {}));
      fireEvent.click(await screen.findByRole("button", { name: "Start a new draft" }));
      await settled("");
      cleanup();
      await openReply();
      next();
      expect(document.querySelector("#portal-body")).toHaveValue("");
      expect(JSON.stringify(localStorage)).not.toContain("Private reply");
    });

    it("keeps a longer reply another tab wrote when this one is cancelled", async () => {
      await openReply();
      next();
      fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "Add a crossing" } });
      const here = JSON.parse(localStorage.getItem(REPLY_KEY)!);
      expect(here.body).toBe("Add a crossing");
      const longer = JSON.stringify({ ...here, body: "Add a crossing by the school" });
      localStorage.setItem(REPLY_KEY, longer);
      cancelReply();
      await settled("Add a crossing");
      expect(localStorage.getItem(REPLY_KEY)).toBe(longer);
    });

    it("writes nothing over another tab's draft until something is typed here", async () => {
      const view = render(rail("parent-1", () => {}));
      await waitFor(() => expect(JSON.parse(localStorage.getItem(REPLY_KEY)!)).toHaveProperty("whereWords"));
      const theirs = JSON.stringify({ ...base, body: "From the other tab" });
      localStorage.setItem(REPLY_KEY, theirs);
      view.rerender(rail("parent-1", () => {}));
      expect(localStorage.getItem(REPLY_KEY)).toBe(theirs);
      next();
      fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "Typed here last" } });
      expect(JSON.parse(localStorage.getItem(REPLY_KEY)!).body).toBe("Typed here last");
    });

    it("holds still while a reply is sent, and gives the receipt to the reply", async () => {
      const separate = { ...base, body: "Unsent main comment" };
      localStorage.setItem(KEY, JSON.stringify(separate));
      localStorage.setItem(REPLY_KEY, JSON.stringify({ ...base, requestId: "22222222-2222-4222-8222-222222222222", body: "Reply only" }));
      let arrive!: (response: Response) => void;
      const send = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>((resolve) => { arrive = resolve; }));
      vi.stubGlobal("fetch", send);
      await openReply();
      next(); next(); next(); next();
      fireEvent.click(screen.getByRole("button", { name: "Send what I wrote" }));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      for (const name of ["Cancel reply", "Start a new draft", "Back", /^2\./]) expect(screen.getByRole("button", { name })).toBeDisabled();
      cancelReply();
      fireEvent.click(screen.getByRole("button", { name: "Start a new draft" }));
      arrive(new Response(JSON.stringify({ success: true, submissionId: "reply-id" }), { status: 201 }));
      const save = await screen.findByRole("link", { name: "Save receipt" });
      expect(decodeURIComponent(save.getAttribute("href")!.split(",").slice(1).join(","))).toBe("Main Street\nReceipt reply-id\n\nReply only");
      await waitFor(() => expect(JSON.parse(localStorage.getItem(REPLY_KEY)!).receipt).toMatchObject({ submissionId: "reply-id", body: "Reply only" }));
      // Nobody sent the standalone comment, so it has no receipt.
      expect(kept()).toEqual(separate);
    });
  });

  it("shows a place that came back when there is no map, and lets the resident clear it", async () => {
    localStorage.setItem(KEY, JSON.stringify({ ...base, body: "A crossing", geometry: { type: "Point", coordinates: [-121, 39] } }));
    setup();
    expect(await screen.findByTestId("portal-location-status")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: translator.t("portal.clearLocation") }));
    await waitFor(() => expect(kept().geometry).toBeNull());
    expect(screen.queryByTestId("portal-location-status")).toBeNull();
  });
});

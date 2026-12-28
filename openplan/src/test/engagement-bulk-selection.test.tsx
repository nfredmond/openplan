import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';import {EngagementBulkModeration} from '@/components/engagement/engagement-bulk-moderation';
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}));const initial={id:'item',campaign_id:'campaign',category_id:null,title:'Synthetic pending input',status:'pending',source_type:'public',updated_at:'2026-09-06T00:00:00Z'};
beforeEach(()=>vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}'))));afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});
describe('bulk review selects exact visible versions',()=>{
 it('refuses a selected item after the input list refreshes to a newer version',async()=>{const view=render(<EngagementBulkModeration campaignId="campaign" items={[initial]} categories={[]}/>);fireEvent.click(screen.getByRole('checkbox'));view.rerender(<EngagementBulkModeration campaignId="campaign" items={[{...initial,updated_at:'2026-09-07T00:00:00Z'}]} categories={[]}/>);fireEvent.change(screen.getByLabelText('Review reason for selected contributions'),{target:{value:'Reviewed'}});fireEvent.click(screen.getByRole('button',{name:'Approve 1 selected'}));await screen.findByText(/The selection changed/);expect(fetch).not.toHaveBeenCalled();});
 it('sends the exact selected ID, reason and unchanged version',async()=>{render(<EngagementBulkModeration campaignId="campaign" items={[initial]} categories={[]}/>);fireEvent.click(screen.getByRole('checkbox'));fireEvent.change(screen.getByLabelText('Review reason for selected contributions'),{target:{value:'Reviewed original and location'}});fireEvent.click(screen.getByRole('button',{name:'Approve 1 selected'}));await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));expect(fetch).toHaveBeenCalledWith('/api/engagement/campaigns/campaign/items/item',expect.objectContaining({body:JSON.stringify({status:'approved',expectedUpdatedAt:initial.updated_at,reviewReason:'Reviewed original and location'})}));});
});

describe("bulk review shows what each comment says", () => {
  const comment = (id: string, body: string, over: Record<string, unknown> = {}) => ({ ...initial, id, title: null, body, ...over });
  const show = (items: Parameters<typeof EngagementBulkModeration>[0]["items"]) => <EngagementBulkModeration campaignId="campaign" items={items} categories={[]} />;

  it("names an untitled comment by its text, and shows the text under a title", () => {
    render(show([comment("a", "Cars speed past the school on Oak St"), comment("b", "The crossing is dark", { title: "Oak and Third" })]));
    expect(screen.getByRole("checkbox", { name: /Cars speed past the school on Oak St/ })).toBeInTheDocument();
    expect(screen.queryByText("Untitled")).toBeNull();
    expect(screen.getByRole("checkbox", { name: /Oak and Third/ })).toBeInTheDocument();
    expect(screen.getByText("The crossing is dark")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Read all of/ })).toBeNull();
  });

  /** Lays the preview out as the browser would: two lines of so many letters, and the text's real height. */
  function layOut(lettersPerLine: number) {
    const lines = (element: Element) => Math.ceil((element.textContent ?? "").length / lettersPerLine);
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) { return lines(this) * 20; });
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) { return Math.min(lines(this), this.classList.contains("line-clamp-2") ? 2 : Infinity) * 20; });
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly changed: () => void) {}
      // Effects run inside the test's own act, so the first reading lands with the render.
      observe() { this.changed(); }
      disconnect() {}
    });
  }

  it("offers to read all of a comment exactly when the row is too narrow for it", () => {
    const sixty = "Drivers run the red light at the crossing near the bus stop.";
    expect(sixty).toHaveLength(60);
    layOut(26);
    render(show([comment("a", sixty), comment("b", "The crossing is dark"), comment("c", sixty, { title: "Red light" })]));
    fireEvent.click(screen.getByRole("button", { name: `Read all of ${sixty}` }));
    fireEvent.click(screen.getByRole("button", { name: `Show less of ${sixty}` }));
    expect(screen.getByRole("button", { name: `Read all of ${sixty}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Read all of Red light" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Read all of/ })).toHaveLength(2);
    cleanup();
    layOut(90);
    render(show([comment("a", sixty)]));
    expect(screen.queryByRole("button", { name: /^Read all of/ })).toBeNull();
  });

  it("opens a long comment without selecting it", () => {
    const long = `Trucks use this street all night. ${"They do not slow down. ".repeat(8)}`.trim();
    layOut(26);
    render(show([comment("a", long)]));
    const text = screen.getByText(long);
    expect(text).toHaveClass("line-clamp-2");
    fireEvent.click(screen.getByRole("button", { name: /^Read all of Trucks use this street/ }));
    expect(text).not.toHaveClass("line-clamp-2");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("names the one comment that failed, with the reason, after the list refreshes", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/b") ? new Response(JSON.stringify({ error: "Another reviewer changed this contribution." }), { status: 409 }) : new Response("{}")));
    const items = [comment("a", "First comment"), comment("b", "Second comment"), comment("c", "Third comment")];
    const view = render(show(items));
    fireEvent.click(screen.getByRole("button", { name: /^Select all actionable/ }));
    fireEvent.change(screen.getByLabelText("Review reason for selected contributions"), { target: { value: "Read" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve 3 selected" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Updated 2 items to Approved. 1 failed.");
    // Someone else has since approved the one that failed, so nothing waits.
    view.rerender(show(items.map((item) => ({ ...item, status: "approved" }))));
    const failures = screen.getByRole("list", { name: "Comments that were not updated" });
    expect(failures).toHaveTextContent("Second comment: Another reviewer changed this contribution.");
    expect(failures).not.toHaveTextContent("First comment");
    // Nothing is left to select or decide, so only the outcome stays.
    expect(screen.getByRole("status")).toHaveTextContent("Updated 2 items to Approved. 1 failed.");
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/Showing 0 pending/)).toBeNull();
    expect(screen.getAllByRole("list")).toEqual([failures]);
  });
});

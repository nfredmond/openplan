import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: refreshMock,
  }),
}));

import { ClientInvoiceComposer } from "@/components/invoicing/client-invoice-composer";
import { mayHaveUnsavedWork } from "@/lib/ui/unsaved-work";

const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CLIENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ENGAGEMENT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const baseProps = {
  workspaceId: WORKSPACE_ID,
  canWrite: true,
  clients: [{ id: CLIENT_ID, name: "River City" }],
  engagements: [
    {
      id: ENGAGEMENT_ID,
      clientId: CLIENT_ID,
      projectId: null,
      title: "Corridor study on-call",
      notToExceedAmount: 50000,
    },
  ],
  projects: [],
  deliverables: [],
  rateTables: [
    {
      name: "On-call rates",
      engagementId: ENGAGEMENT_ID,
      effectiveDate: "2026-01-01",
      entries: [{ laborCategory: "Senior Planner", hourlyRate: 180 }],
    },
    {
      name: "Standard rates",
      engagementId: null,
      effectiveDate: null,
      entries: [{ laborCategory: "Associate Planner", hourlyRate: 120 }],
    },
  ],
  staff: [
    { id: "staff-1", name: "Jane Doe" },
    { id: "staff-2", name: "Ada Park" },
  ],
};

const unbilledEntries = [
  { id: "te-1", engagement_id: ENGAGEMENT_ID, entry_date: "2026-01-01", staff_id: "staff-1", labor_category: "Senior Planner", hours: 2, billable: true, billed_line_item_id: null },
  { id: "te-2", engagement_id: ENGAGEMENT_ID, entry_date: "2026-01-31", staff_id: "staff-1", labor_category: "Senior Planner", hours: 3, billable: true, billed_line_item_id: null },
  { id: "te-3", engagement_id: ENGAGEMENT_ID, entry_date: "2026-01-14", staff_id: "staff-2", labor_category: "GIS Analyst", hours: 4, billable: true, billed_line_item_id: null },
];

function stubFetch({ nteWarning, ntePositionSource, nteNotCompared }: { nteWarning?: import("@/lib/invoicing/receivables").EngagementNteWarning; ntePositionSource?: { state: "complete" | "pending" | "unavailable" }; nteNotCompared?: import("@/lib/invoicing/receivables").EngagementNteNotCompared } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: { method?: string }) => {
    if (!init?.method || init.method === "GET") {
      expect(url).toContain("/api/invoicing/time-entries?");
      return { ok: true, json: async () => ({ timeEntries: unbilledEntries, hasMore: false, olderCount: 3, laterCount: 1 }) };
    }
    return { ok: true, json: async () => ({ invoice: { id: "inv-1" }, lineItems: [], nteWarning, ntePositionSource, nteNotCompared }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function fillRequiredHeader() {
  fireEvent.change(screen.getByLabelText("Invoice currency code"), {target:{value:"USD"}});
  fireEvent.change(screen.getByLabelText("Client"), { target: { value: CLIENT_ID } });
  fireEvent.change(screen.getByLabelText("Invoice number"), { target: { value: "INV-2026-014" } });
}

async function pullUnbilledTime() {
  fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
  fireEvent.change(screen.getByLabelText("Period start"), { target: { value: "2026-01-01" } });
  fireEvent.change(screen.getByLabelText("Period end"), { target: { value: "2026-01-31" } });
  fireEvent.click(screen.getByRole("button", { name: "Pull unbilled time" }));
  await waitFor(() => expect(screen.getByText(/draft lines pulled from 3 unbilled time entries/)).toBeInTheDocument());
}

describe("ClientInvoiceComposer", () => {
  it("distinguishes reversed pull dates from missing ones",()=>{
    render(<ClientInvoiceComposer {...baseProps}/>);
    fillRequiredHeader();
    fireEvent.change(screen.getByLabelText("Contract"),{target:{value:ENGAGEMENT_ID}});
    fireEvent.change(screen.getByLabelText("Period start"),{target:{value:"2026-06-30"}});
    fireEvent.change(screen.getByLabelText("Period end"),{target:{value:"2026-06-01"}});
    expect(screen.getByText("The end date is before the start date.")).toBeTruthy();
    expect(screen.getByRole("button",{name:"Pull unbilled time"})).toBeDisabled();
  });
  it.each(["pending", "unavailable"] as const)("ESComplete shows %s summary after a successful authorized draft", async (state) => {
    stubFetch({ ntePositionSource: { state } });
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
    fireEvent.change(screen.getByLabelText(/Description \(line 1\)/), { target: { value: "New work" } });
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Unit rate"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save client invoice" }));
    await waitFor(() => expect(screen.getByText("Client invoice saved as draft.")).toBeInTheDocument());
    const notice = await screen.findByText(/billing totals could not be read/);
    expect(notice).toHaveTextContent("this invoice was not compared with the not-to-exceed");
    const number=screen.getByLabelText("Invoice number");
    if(state==="pending") fireEvent.invalid(number);
    else fireEvent.change(number,{target:{value:"Next"}});
    expect(screen.queryByText("Client invoice saved as draft.")).toBeNull();
    expect(notice).not.toBeInTheDocument();
    expect(refreshMock).toHaveBeenCalled();
  });
  beforeEach(() => {
    refreshMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("computes line amounts and invoice totals live with the shared helpers", () => {
    render(<ClientInvoiceComposer {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Invoice currency code"), {target:{value:"USD"}});

    fireEvent.change(screen.getByLabelText(/Description \(line 1\)/), { target: { value: "Planning services" } });
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Unit rate"), { target: { value: "150" } });
    fireEvent.change(screen.getByLabelText("Retention %"), { target: { value: "10" } });

    const aside = screen.getByText("Invoice totals").closest("aside") as HTMLElement;
    const totals = within(aside);
    expect(totals.getByText("$1,500.00")).toBeInTheDocument();
    expect(totals.getByText("Retention (10.00%)")).toBeInTheDocument();
    expect(totals.getByText("$150.00")).toBeInTheDocument();
    expect(totals.getByText("$1,350.00")).toBeInTheDocument();
  });

  it("will not send a due date before the invoice date, and keeps what was typed", async () => {
    const fetchMock = stubFetch();
    render(<ClientInvoiceComposer {...baseProps} />);
    expect(mayHaveUnsavedWork()).toBe(false);
    fireEvent.change(screen.getByLabelText(/Description \(line 1\)/), { target: { value: "Planning services" } });
    expect(mayHaveUnsavedWork()).toBe(true);
    fillRequiredHeader();
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Unit rate"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Invoice date"), { target: { value: "2026-12-10" } });
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-12-01" } });
    expect(screen.getByLabelText("Due date")).toHaveAttribute("min", "2026-12-10");

    const form = screen.getByRole("button", { name: "Save client invoice" }).closest("form")!;
    fireEvent.submit(form);
    expect(screen.getByRole("alert")).toHaveTextContent("The due date cannot be before the invoice date.");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Due date")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("Invoice number")).toHaveValue("INV-2026-014");

    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-12-10" } });
    fireEvent.submit(form);
    await waitFor(() => expect(screen.getByText("Client invoice saved as draft.")).toBeInTheDocument());
    // The client and terms stay for the next invoice, with nothing left to lose.
    await waitFor(() => expect(mayHaveUnsavedWork()).toBe(false));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    expect(JSON.parse(init.body)).toMatchObject({ invoiceDate: "2026-12-10", dueDate: "2026-12-10" });
  });

  it("keeps an unchosen currency unassessed and submits an explicitly chosen different currency",async()=>{
    const fetchMock=stubFetch();render(<ClientInvoiceComposer {...baseProps}/>);
    expect(screen.getByLabelText("Invoice currency code")).toHaveValue("");
    fireEvent.change(screen.getByLabelText(/Description \(line 1\)/),{target:{value:"Synthetic fixed fee"}});
    fireEvent.change(screen.getByLabelText("Quantity"),{target:{value:"1"}});
    fireEvent.change(screen.getByLabelText("Unit rate"),{target:{value:"1000"}});
    const totals=within(screen.getByText("Invoice totals").closest("aside") as HTMLElement);
    expect(totals.getAllByText("1,000.00 (no currency stated)")).toHaveLength(2);
    fireEvent.submit(screen.getByRole("button",{name:"Save client invoice"}).closest("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the invoice currency");
    fillRequiredHeader();fireEvent.change(screen.getByLabelText("Invoice currency code"),{target:{value:"eur"}});
    expect(totals.getAllByText("€1,000.00")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button",{name:"Save client invoice"}));
    await waitFor(()=>expect(fetchMock).toHaveBeenCalled());
    const call=fetchMock.mock.calls.find(([,init])=>init?.method==="POST") as unknown as [string,{body:string}];
    expect(JSON.parse(call[1].body)).toMatchObject({currencyCode:"EUR",lineItems:[{quantity:1,unitAmount:1000}]});
  });

  it("does not talk about saved changes when unbilled time cannot be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<ClientInvoiceComposer {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
    fireEvent.click(screen.getByLabelText("Include all service dates"));
    fireEvent.click(screen.getByRole("button", { name: "Pull unbilled time" }));
    expect(await screen.findByText("Could not load the unbilled time. Check your connection and try again.")).toBeInTheDocument();
  });

  it("keeps older time separate, avoids duplicate hours and flags only lines outside an edited period", async () => {
    const fetchMock = stubFetch();
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    await pullUnbilledTime();
    const params = new URL(fetchMock.mock.calls[0][0], "http://localhost").searchParams;
    expect(Object.fromEntries(params)).toMatchObject({
      workspaceId: WORKSPACE_ID, engagementId: ENGAGEMENT_ID, periodStart: "2026-01-01", periodEnd: "2026-01-31",
    });
    expect(screen.getByText(/3 older unbilled entries before 2026-01-01/)).toBeInTheDocument();
    expect(screen.getByText(/1 later unbilled entry after 2026-01-31/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pull unbilled time" }));
    expect(await screen.findByText(/already drafted/)).toBeInTheDocument();
    expect(screen.getAllByLabelText(/Description \(line/)).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("Period end"), { target: { value: "2026-01-30" } });
    expect(screen.getByText(/outside this period/i).closest("li")).toContainElement(screen.getByLabelText("Description (line 1)"));
    expect(screen.queryByText(/older unbilled entries/)).toBeNull();
    const save = screen.getByRole("button", { name: "Save client invoice" });
    expect(save).toBeDisabled();
    expect(save.parentElement).toHaveTextContent("Fix the flagged time lines to save.");
    fireEvent.submit(save.closest("form")!);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fireEvent.change(screen.getByLabelText("Period end"), { target: { value: "2026-01-31" } });
    expect(save).toBeEnabled();
    expect(screen.queryByText(/Fix the flagged time lines/)).toBeNull();
  });

  it("keeps the remaining-time notice through a period edit while its lines are on the invoice", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ timeEntries: unbilledEntries, hasMore: true }) })));
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    await pullUnbilledTime();
    fireEvent.change(screen.getByLabelText("Period end"), { target: { value: "2026-01-30" } });
    fireEvent.change(screen.getByLabelText("Period end"), { target: { value: "2026-01-31" } });
    expect(screen.getByText(/More unbilled time remains/)).toBeInTheDocument();
    for (const remove of screen.getAllByRole("button", { name: "Remove" })) fireEvent.click(remove);
    expect(screen.queryByText(/More unbilled time remains/)).toBeNull();
  });

  it("states a rate source only for pulled lines on this engagement", async () => {
    stubFetch();
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    await pullUnbilledTime();
    fireEvent.change(screen.getByLabelText("Contract"), { target: { value: "" } });
    expect(screen.queryByText("Rate sources")).toBeNull();
    fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    expect(screen.queryByText(/Senior Planner: \$180/)).toBeNull();
    expect(screen.getByText(/GIS Analyst: no rate found in any table/)).toBeInTheDocument();
  });

  it("requires an explicit all-dates pull and keeps the page warning on a second pull", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ timeEntries: unbilledEntries, hasMore: true }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
    const pull = screen.getByRole("button", { name: "Pull unbilled time" });
    expect(pull).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Include all service dates"));
    fireEvent.click(pull);
    expect(await screen.findByText(/more unbilled time/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("allDates=1"));
    fireEvent.click(pull);
    expect(await screen.findByText(/already drafted/)).toBeInTheDocument();
    expect(screen.getByText(/more unbilled time/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Period start"), { target: { value: "2026-01-01" } });
    expect(pull).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save client invoice" })).toBeDisabled();
  });

  it("requires a fresh pull for a claimed hour while preserving the other manual amount", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ timeEntries: unbilledEntries, olderCount: 0 }) })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Already billed.", timeLine: 0 }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    await pullUnbilledTime();
    const manual = screen.getByPlaceholderText("Rate or amount");
    fireEvent.change(manual, { target: { value: "400" } });
    const save = screen.getByRole("button", { name: "Save client invoice" });
    fireEvent.click(save);
    expect(await screen.findByText(/This time changed/)).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    expect(manual).toHaveValue("400");
    expect(save).toBeEnabled();
  });

  it("pulls unbilled time into grouped draft lines with rate sources disclosed", async () => {
    stubFetch();
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    await pullUnbilledTime();

    // Rated group: 5 hours of Senior Planner priced from the engagement table.
    expect(screen.getByDisplayValue("Senior Planner: Jane Doe")).toBeInTheDocument();
    expect(screen.getByText("Senior Planner: $180.00/hour from On-call rates (contract, effective Jan 1, 2026)")).toBeInTheDocument();
    // Rateless group is flagged, never priced.
    expect(screen.getByDisplayValue("GIS Analyst: Ada Park")).toBeInTheDocument();
    expect(screen.getByText("GIS Analyst: no rate found in any table in force on the day worked; enter a rate or an amount")).toBeInTheDocument();
    expect(screen.getByText("No rate found. Enter a rate or an amount.")).toBeInTheDocument();
    expect(screen.queryByText(/No single rate/)).not.toBeInTheDocument();
  });

  describe("rate changes and deliverables", () => {
    const hour = { staff_id: "staff-1", engagement_id: ENGAGEMENT_ID, labor_category: "Senior Planner", billable: true, billed_line_item_id: null };
    const entries = [
      { ...hour, id: "january", entry_date: "2027-01-04", hours: 2, deliverable_id: "deliverable-1" },
      { ...hour, id: "december", entry_date: "2026-12-30", hours: 5, deliverable_id: "deliverable-2" },
    ];
    const rateTable = (name: string, effectiveDate: string | null, hourlyRate: number) => ({
      name, effectiveDate, engagementId: ENGAGEMENT_ID, entries: [{ laborCategory: "Senior Planner", hourlyRate }],
    });
    const props = {
      ...baseProps,
      projects: [{ id: "project-1", name: "Corridor study" }, { id: "project-2", name: "Bridge" }],
      deliverables: [
        { id: "deliverable-1", projectId: "project-1", title: "Draft plan" },
        { id: "deliverable-2", projectId: "project-2", title: "Bridge memo" },
      ],
      rateTables: [rateTable("Calendar 2027", "2027-01-01", 200), rateTable("Calendar 2026", "2026-01-01", 180)],
    };

    async function pull(overrides: Partial<typeof props> = {}) {
      const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ timeEntries: entries }) }));
      vi.stubGlobal("fetch", fetchMock);
      render(<ClientInvoiceComposer {...props} {...overrides} />);
      fillRequiredHeader();
      fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
      fireEvent.click(screen.getByLabelText("Include all service dates"));
      fireEvent.click(screen.getByRole("button", { name: "Pull unbilled time" }));
      await screen.findByText(/pulled from 2 unbilled time entries/);
      return fetchMock;
    }

    it("prices each hour from the table in force that day and saves only deliverables in the invoice's project", async () => {
      const fetchMock = await pull();
      expect(screen.getByText("Senior Planner: $200.00/hour from Calendar 2027 (contract, effective Jan 1, 2027)")).toBeInTheDocument();
      expect(screen.getByText("Senior Planner: $180.00/hour from Calendar 2026 (contract, effective Jan 1, 2026)")).toBeInTheDocument();
      expect(screen.getAllByText("Choose the project to keep this time's deliverable.")).toHaveLength(2);
      expect(screen.queryByText(/deliverable is not listed/)).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText("Project link"), { target: { value: "project-1" } });
      expect(screen.getByLabelText("Deliverable for line 1")).toHaveValue("deliverable-1");
      expect(screen.getByLabelText("Deliverable for line 2")).toHaveValue("");
      expect(screen.getAllByText(/deliverable is not listed/)).toHaveLength(1);

      fireEvent.click(screen.getByRole("button", { name: "Save client invoice" }));
      await screen.findByText("Client invoice saved as draft.");
      const [, init] = fetchMock.mock.calls[1] as unknown as [string, { body: string }];
      const [january, december] = JSON.parse(init.body).lineItems;
      expect(january).toMatchObject({ quantity: 2, unitAmount: 200, deliverableId: "deliverable-1", sourceTimeEntryIds: ["january"] });
      expect(december).toMatchObject({ quantity: 5, unitAmount: 180, sourceTimeEntryIds: ["december"] });
      expect(december).not.toHaveProperty("deliverableId");
    });

    it("asks for an amount when two tables start on the same day, and names both", async () => {
      await pull({ rateTables: [rateTable("Rates A", null, 180), rateTable("Rates B", null, 185)] });
      expect(screen.getByText("Senior Planner: Rates A and Rates B (no start date) give no single rate; enter a rate or an amount")).toBeInTheDocument();
      expect(screen.getAllByText("No single rate. Enter a rate or an amount.")).toHaveLength(2);
      expect(screen.queryByText(/^No rate found/)).not.toBeInTheDocument();
      fireEvent.change(screen.getAllByLabelText("Unit rate")[0], { target: { value: "182" } });
      expect(screen.getAllByText("No single rate. Enter a rate or an amount.")).toHaveLength(1);
    });
  });

  it("does not pull time when the rate tables could not be read", () => {
    const fetchMock = stubFetch();
    render(<ClientInvoiceComposer {...baseProps} rateTables={null} />);
    fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
    fireEvent.click(screen.getByLabelText("Include all service dates"));
    fireEvent.click(screen.getByRole("button", { name: "Pull unbilled time" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Rate tables could not be loaded.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("works the amount out when quantity and rate are filled, and lets it be typed when either is cleared", async () => {
    const fetchMock = stubFetch();
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    type(/Description \(line 1\)/, "Field visit");
    type("Amount", "500");
    type("Quantity", "2");
    // One of the two leaves the typed amount standing.
    expect(screen.getByLabelText("Amount")).toHaveValue("500");
    expect(screen.getByLabelText("Amount")).not.toHaveAttribute("readonly");

    type("Unit rate", "150");
    expect(screen.getByLabelText("Amount")).toHaveValue("300.00");
    expect(screen.getByLabelText("Amount")).toHaveAttribute("readonly");
    type("Unit rate", "15,00");
    expect(screen.getByLabelText("Amount")).toHaveValue("");

    type("Unit rate", "");
    type("Amount", "425");
    expect(screen.getByLabelText("Amount")).toHaveValue("425");
    type("Unit rate", "150");

    fireEvent.click(screen.getByRole("button", { name: "Save client invoice" }));
    await screen.findByText("Client invoice saved as draft.");
    const [, init] = fetchMock.mock.calls.find(([, options]) => (options as { method?: string } | undefined)?.method === "POST") as unknown as [string, { body: string }];
    const [line] = (JSON.parse(init.body) as { lineItems: Array<Record<string, unknown>> }).lineItems;
    // The amount typed earlier is not sent beside the quantity and rate that replaced it.
    expect(line).toMatchObject({ quantity: 2, unitAmount: 150 });
    expect(line).not.toHaveProperty("amount");
  });

  it("takes a rate typed for pulled time that had none", async () => {
    const fetchMock = stubFetch();
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    await pullUnbilledTime();
    fireEvent.change(screen.getAllByLabelText("Unit rate").find((input) => !(input as HTMLInputElement).value)!, { target: { value: "95" } });
    fireEvent.click(screen.getByRole("button", { name: "Save client invoice" }));
    await screen.findByText("Client invoice saved as draft.");
    expect(fetchMock.mock.calls.some(([, init]) => (init as { method?: string } | undefined)?.method === "POST")).toBe(true);
  });

  it("refuses to submit while a rateless pulled line has no manual amount", async () => {
    const fetchMock = stubFetch();
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    await pullUnbilledTime();

    fireEvent.click(screen.getByRole("button", { name: "Save client invoice" }));

    await waitFor(() =>
      expect(
        screen.getByText("Enter a rate or an amount for every pulled line without one.")
      ).toBeInTheDocument()
    );
    // Only the GET for time entries ran; no invoice POST.
    expect(fetchMock.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("submits the contract payload with sourceTimeEntryIds once the manual amount is set", async () => {
    const fetchMock = stubFetch();
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    await pullUnbilledTime();

    fireEvent.change(screen.getByPlaceholderText("Rate or amount"), { target: { value: "$400.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save client invoice" }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => (init as { method?: string } | undefined)?.method === "POST")).toBe(true)
    );

    const postCall = fetchMock.mock.calls.find(
      ([, init]) => (init as { method?: string } | undefined)?.method === "POST"
    ) as unknown as [string, { body: string }];
    expect(postCall[0]).toBe("/api/invoicing/client-invoices");
    const payload = JSON.parse(postCall[1].body) as {
      workspaceId: string;
      clientId: string;
      engagementId: string;
      invoiceNumber: string;
      currencyCode: string;
      lineItems: Array<Record<string, unknown>>;
    };

    expect(payload.workspaceId).toBe(WORKSPACE_ID);
    expect(payload.clientId).toBe(CLIENT_ID);
    expect(payload.engagementId).toBe(ENGAGEMENT_ID);
    expect(payload.invoiceNumber).toBe("INV-2026-014");
    expect(payload.currencyCode).toBe("USD");
    // The untouched starter line is dropped; only the two pulled groups remain.
    expect(payload.lineItems).toHaveLength(2);

    const rated = payload.lineItems.find((line) => line.description === "Senior Planner: Jane Doe");
    expect(rated).toMatchObject({
      quantity: 5,
      unitLabel: "hour",
      unitAmount: 180,
      sourceTimeEntryIds: ["te-1", "te-2"],
    });
    expect(rated).not.toHaveProperty("amount");

    const rateless = payload.lineItems.find((line) => line.description === "GIS Analyst: Ada Park");
    expect(rateless).toMatchObject({
      quantity: 4,
      unitLabel: "hour",
      amount: 400,
      sourceTimeEntryIds: ["te-3"],
    });
    expect(rateless).not.toHaveProperty("unitAmount");

    await waitFor(() => expect(screen.getByText("Client invoice saved as draft.")).toBeInTheDocument());
    expect(refreshMock).toHaveBeenCalled();
  });

  it.each([
    ["EUR", "€1.01"],
    ["JPY", "¥1"],
  ])("keeps %s invoice currency separate from exact unassessed warning context", async (currencyCode, invoiceAmount) => {
    // A stray currency field must not override the context's unassessed currency.
    const warning = { basis: "legacy_terms_unassessed" as const, billedToDate: 60000, projectedBilledToDate: "90999999999999.09", notToExceed: "50000.01", overBy: "90999999949999.08", currencyCode };
    const fetchMock = stubFetch({ nteWarning: warning });
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    fireEvent.change(screen.getByLabelText("Invoice currency code"), { target: { value: currencyCode } });
    fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
    fireEvent.change(screen.getByLabelText(/Description \(line 1\)/), { target: { value: "Known invoice amount" } });
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Unit rate"), { target: { value: "1.01" } });
    const totals = within(screen.getByText("Invoice totals").closest("aside") as HTMLElement);
    expect(totals.getAllByText(invoiceAmount)).toHaveLength(2);
    expect(screen.getByText(/carries a 50,000.00 \(no currency stated\) not-to-exceed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save client invoice" }));
    await waitFor(() => expect(screen.getByText("Client invoice saved as draft.")).toBeInTheDocument());
    const notice = screen.getByText(/This invoice takes the contract to/).textContent!;
    expect(notice).toContain("90,999,999,999,999.09 projected gross billing");
    expect(notice).toContain("50,000.01 not-to-exceed");
    expect(notice).toContain("90,999,999,949,999.08 over");
    expect(notice).toContain("These figures state no currency, and invoices on the contract may state different ones.");
    expect(notice.match(/no currency/g)).toHaveLength(1);
    expect(notice).not.toMatch(/unassessed|legacy/i);
    expect(notice).toContain("They compare the numbers only, not the terms of the agreement.");
    expect(notice).toContain("Recorded as a warning; nothing was blocked.");
    expect(notice).not.toContain("60000");
    expect(notice).not.toMatch(/[€¥$]/);
    const postCall = fetchMock.mock.calls.find(([, init]) => init?.method === "POST") as unknown as [string, { body: string }];
    expect(JSON.parse(postCall[1].body)).toMatchObject({ currencyCode, lineItems: [{ unitAmount: 1.01 }] });
    expect(refreshMock).toHaveBeenCalled();
  });

  it("names the unsent drafts a not-to-exceed warning leaves out", async () => {
    const warning = { basis: "legacy_terms_unassessed" as const, billedToDate: 0, projectedBilledToDate: 1700.1, notToExceed: 1000, overBy: 700.1 };
    const save = async (otherDrafts: { invoiceNumbers: string[]; amount: number | null }) => {
      stubFetch({ nteWarning: { ...warning, otherDrafts } });
      const view = render(<ClientInvoiceComposer {...baseProps} />);
      fillRequiredHeader();
      fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
      fireEvent.change(screen.getByLabelText(/Description \(line 1\)/), { target: { value: "Work" } });
      fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "1" } });
      fireEvent.change(screen.getByLabelText("Unit rate"), { target: { value: "1700.1" } });
      fireEvent.click(screen.getByRole("button", { name: "Save client invoice" }));
      const text = (await screen.findByText(/This invoice takes the contract to/)).textContent;
      view.unmount();
      return text;
    };
    expect(await save({ invoiceNumbers: ["INV-B"], amount: 451.88 })).toContain("700.10 over. Not counted: unsent draft INV-B, 451.88 gross. These");
    expect(await save({ invoiceNumbers: ["INV-B", "INV-C"], amount: null })).toContain("Not counted: unsent drafts INV-B and INV-C, amount unavailable.");
  });

  it("says a saved invoice was not compared with the not-to-exceed across currencies", async () => {
    stubFetch({ nteNotCompared: { currencies: ["CAD", "USD"] } });
    render(<ClientInvoiceComposer {...baseProps} />);
    fillRequiredHeader();
    fireEvent.change(screen.getByLabelText("Contract"), { target: { value: ENGAGEMENT_ID } });
    fireEvent.change(screen.getByLabelText(/Description \(line 1\)/), { target: { value: "Known invoice amount" } });
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Unit rate"), { target: { value: "1.01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save client invoice" }));
    await waitFor(() => expect(screen.getByText("Client invoice saved as draft.")).toBeInTheDocument());
    expect(screen.getByText("Client invoice saved. Invoices on this contract state more than one currency (CAD, USD), so this one was not compared with the not-to-exceed.")).toBeInTheDocument();
    expect(screen.queryByText(/This invoice takes the contract to/)).not.toBeInTheDocument();
  });
});

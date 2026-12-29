import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "./guided-flow-jsdom-dialog-shim";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
}));

import { CommandPalette } from "@/components/cartographic/command-palette";
import { CartographicHeader } from "@/components/cartographic/cartographic-header";

/**
 * THE PALETTE IS A MODAL COMBOBOX, NOT A PAINTED OVERLAY — AND IT FINDS THINGS BY NAME.
 *
 * It was a hand-built overlay with `role="dialog"`: focus could leave it, and
 * moving the highlight with the arrow keys changed a background colour and told
 * a screen reader nothing. Then it only listed pages. These tests hold the parts
 * a sighted mouse user never notices are missing, and the ways a name search
 * goes wrong quietly: an old answer replacing a newer one or holding its rows
 * above a better match, a failed search reading as "nothing found", Enter
 * opening a row that just moved, and pages crowding out the record that was
 * typed.
 *
 * Blind category: jsdom has no top layer and no real focus trap, so this cannot
 * show that focus is held inside the dialog or returned on close. That is the
 * shared `ModalDialog`'s job and needs a browser.
 */

type SearchBody = {
  results: Array<{ kind: string; title: string; href: string }>;
  unsearched: string[];
  more?: boolean;
};
type Pending = { url: string; signal: AbortSignal | undefined; answer: (body: SearchBody, status?: number) => void; fail: () => void };

const NOTHING: SearchBody = { results: [], unsearched: [] };
const PAVING = { kind: "project", title: "Main Street paving", href: "/projects/p1" };

let requests: Pending[];
/** When set, every search is answered at once with this. Otherwise tests answer by hand. */
let autoAnswer: SearchBody | null;

function response(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  if (autoAnswer) return Promise.resolve(response(autoAnswer));
  return new Promise<Response>((resolve, reject) => {
    requests.push({
      url,
      signal: init?.signal ?? undefined,
      answer: (body, status = 200) => resolve(response(body, status)),
      fail: () => reject(new Error("network down")),
    });
  });
});

async function requestFor(query: string): Promise<Pending> {
  const url = `/api/search?q=${encodeURIComponent(query)}`;
  await waitFor(() => expect(requests.some((request) => request.url === url)).toBe(true));
  return requests.findLast((request) => request.url === url) as Pending;
}

function type(value: string) {
  fireEvent.change(screen.getByRole("combobox"), { target: { value } });
}

describe("CommandPalette", () => {
  beforeEach(() => {
    pushMock.mockClear();
    fetchMock.mockClear();
    requests = [];
    autoAnswer = NOTHING;
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders nothing while closed, and searches nothing", () => {
    render(<CommandPalette open={false} onOpenChange={() => {}} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["ctrlKey", "metaKey"])("selects a previous query on a repeated %s shortcut", async (modifier) => {
    render(<CommandPalette open onOpenChange={() => {}} />);
    const input = screen.getByRole("combobox") as HTMLInputElement;
    type("zzzznohits");
    input.setSelectionRange(input.value.length, input.value.length);
    input.blur();
    fireEvent.keyDown(window, { key: "k", [modifier]: true });
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    expect(input.parentElement).toHaveClass("py-2");
    expect(input).not.toHaveClass("outline-none");
  });

  it("exposes a listbox owned by the input, and names the highlighted option", async () => {
    render(<CommandPalette open onOpenChange={() => {}} />);

    const input = screen.getByRole("combobox", { name: "Find a project, plan or page" });
    const list = screen.getByRole("listbox", { name: "Search results" });
    expect(input.getAttribute("aria-controls")).toBe(list.id);

    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(5);
    await waitFor(() => expect(input.getAttribute("aria-activedescendant")).toBe(options[0].id));
    expect(options[0].getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(input, { key: "ArrowDown" });

    expect(input.getAttribute("aria-activedescendant")).toBe(options[1].id);
    expect(options[1].getAttribute("aria-selected")).toBe("true");
    expect(options[0].getAttribute("aria-selected")).toBe("false");
  });

  it("goes to the highlighted page on Enter and closes", () => {
    const onOpenChange = vi.fn();
    render(<CommandPalette open onOpenChange={onOpenChange} />);

    const input = screen.getByRole("combobox");
    type("grants");
    fireEvent.keyDown(input, { key: "Enter" });

    expect(pushMock).toHaveBeenCalledWith("/grants");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("finds pages by parts of words in any order", () => {
    render(<CommandPalette open onOpenChange={() => {}} />);

    type("plan land");

    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      expect.stringContaining("Land use plans"),
    ]);
  });

  it("matches a page's hidden keywords from the start of a word only", () => {
    render(<CommandPalette open onOpenChange={() => {}} />);
    const labels = () => screen.queryAllByRole("option").map((option) => option.textContent ?? "");

    // Dashboard's keywords include "cross-domain" and Projects' "milestones".
    type("cross");
    expect(labels()).toEqual([expect.stringContaining("Dashboard")]);
    type("domain");
    expect(labels()).toEqual([]);
    type("est");
    expect(labels().some((label) => label.startsWith("Projects"))).toBe(false);
    type("mile");
    expect(labels()).toEqual([expect.stringContaining("Projects")]);
    // The name on the row still matches anywhere in a word.
    type("ashbo");
    expect(labels()).toEqual([expect.stringContaining("Dashboard")]);
  });

  it("finds a page by the short name planners use for it", () => {
    render(<CommandPalette open onOpenChange={() => {}} />);
    const labels = () => screen.queryAllByRole("option").map((option) => option.textContent ?? "");

    // The registry listed "rtip" and "stip", and keywords match from the start
    // of a word, so the plain "tip" found nothing.
    for (const typed of ["tip", "ftip", "stip", "fstip", "mtip", "transportation improvement"]) {
      type(typed);
      expect(labels().some((label) => label.startsWith("Programming cycles")), typed).toBe(true);
    }
    for (const typed of ["mtp", "lrtp", "long range plan"]) {
      type(typed);
      expect(labels().some((label) => label.startsWith("Regional plan (RTP)")), typed).toBe(true);
    }
    type("nofo");
    expect(labels()).toEqual([expect.stringContaining("Grants")]);
    // The shortcut rows, through the box itself and not a copy of its filter.
    for (const typed of ["OWP", "UPWP", "overall work program"]) {
      type(typed);
      expect(labels().some((label) => label.startsWith("Work programs (OWP/UPWP)")), typed).toBe(true);
    }
    for (const typed of ["measure", "sales tax"]) {
      type(typed);
      expect(labels().some((label) => label.startsWith("Local measure funds")), typed).toBe(true);
    }
  });

  it("opens the Main Street project, not Dashboard, when a planner types main", async () => {
    autoAnswer = null;
    const onOpenChange = vi.fn();
    render(<CommandPalette open onOpenChange={onOpenChange} />);
    const input = screen.getByRole("combobox");

    type("main");
    const asked = await requestFor("main");
    await act(async () => asked.answer({ results: [PAVING], unsearched: [] }));

    const options = await screen.findAllByRole("option");
    expect(options[0].textContent).toContain("Main Street paving");
    expect(input.getAttribute("aria-activedescendant")).toBe(options[0].id);

    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).toHaveBeenCalledWith("/projects/p1");
    expect(pushMock).toHaveBeenCalledTimes(1);
  });

  it("says when matches were left out, and says nothing when the list is whole", async () => {
    autoAnswer = { results: [PAVING], unsearched: [], more: true };
    render(<CommandPalette open onOpenChange={() => {}} />);

    type("pavi");
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("More matches. Keep typing."));
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

    autoAnswer = { results: [PAVING], unsearched: [] };
    type("pavin");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/search?q=pavin", expect.anything()));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(""));
  });

  it("moves the highlight when the pointer moves, not when a row slides under it", async () => {
    render(<CommandPalette open onOpenChange={() => {}} />);
    const input = screen.getByRole("combobox");
    const options = screen.getAllByRole("option");
    await waitFor(() => expect(input.getAttribute("aria-activedescendant")).toBe(options[0].id));

    // Arrowing scrolls the list. A row that arrives under a resting pointer
    // gets `mouseenter` with no movement, and must not take the highlight.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.mouseEnter(options[3]);
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1].id);

    fireEvent.mouseMove(options[3]);
    expect(input.getAttribute("aria-activedescendant")).toBe(options[3].id);
  });

  it("finds a project by part of its name and opens it with Enter", async () => {
    autoAnswer = null;
    const onOpenChange = vi.fn();
    render(<CommandPalette open onOpenChange={onOpenChange} />);
    const input = screen.getByRole("combobox");

    type("pavi");
    // Asked, not yet answered: it says so, and does not say nothing was found.
    const asked = await requestFor("pavi");
    expect(screen.getByRole("status").textContent).toBe("Searching…");
    expect(screen.queryByText("Nothing found.")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).not.toHaveBeenCalled();

    await act(async () => asked.answer({ results: [PAVING], unsearched: [] }));

    const option = await screen.findByRole("option", { name: /Main Street paving/ });
    expect(option.textContent).toContain("Project");
    expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
    expect(screen.getByRole("status").textContent).toBe("");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).toHaveBeenCalledWith("/projects/p1");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("opens on what changed most recently, and highlights nothing until that list has answered", async () => {
    autoAnswer = null;
    render(<CommandPalette open onOpenChange={() => {}} />);
    const input = screen.getByRole("combobox");

    const asked = await requestFor("");
    // The recent rows will arrive above the pages. Enter now must not open
    // whatever happens to be first.
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).not.toHaveBeenCalled();

    await act(async () => asked.answer({ results: [PAVING], unsearched: [] }));

    const options = screen.getAllByRole("option");
    expect(options[0].textContent).toContain("Main Street paving");
    expect(screen.getByText("Recently updated")).toBeInTheDocument();
    expect(screen.getByText("Pages")).toBeInTheDocument();
    expect(input.getAttribute("aria-activedescendant")).toBe(options[0].id);
    expect(options.length).toBeGreaterThan(6);
  });

  it("never lets a slow older answer replace a newer one", async () => {
    autoAnswer = null;
    render(<CommandPalette open onOpenChange={() => {}} />);

    type("pav");
    const older = await requestFor("pav");
    type("pavi");
    const newer = await requestFor("pavi");
    expect(older.signal?.aborted).toBe(true);

    await act(async () => newer.answer({ results: [PAVING], unsearched: [] }));
    await screen.findByRole("option", { name: /Main Street paving/ });

    await act(async () =>
      older.answer({ results: [{ kind: "plan", title: "Pavement plan", href: "/plans/old" }], unsearched: [] })
    );

    expect(screen.queryByRole("option", { name: /Pavement plan/ })).toBeNull();
    expect(screen.getByRole("option", { name: /Main Street paving/ })).toBeInTheDocument();
  });

  it("puts the best match for the text now in the box first when one search replaces another", async () => {
    autoAnswer = null;
    render(<CommandPalette open onOpenChange={() => {}} />);
    const input = screen.getByRole("combobox");
    const labels = () => screen.queryAllByRole("option").map((option) => option.textContent ?? "");
    const STATUS_REPORT = { kind: "report", title: "K-9 resurfacing status", href: "/reports/r1" };

    type("status");
    await act(async () => (await requestFor("status")).answer({ results: [STATUS_REPORT], unsearched: [] }));
    await screen.findByRole("option", { name: /K-9 resurfacing status/ });

    // The row still matches, so it stays while the next answer is on its way,
    // but it was ranked for other text: nothing is highlighted and Enter waits.
    type("k-9");
    expect(labels()).toEqual([expect.stringContaining("K-9 resurfacing status")]);
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).not.toHaveBeenCalled();

    await act(async () =>
      (await requestFor("k-9")).answer({
        results: [{ kind: "project", title: "K-9 freight corridor resurfacing", href: "/projects/p1" }, STATUS_REPORT],
        unsearched: [],
      })
    );

    await waitFor(() =>
      expect(labels()).toEqual([
        expect.stringContaining("K-9 freight corridor resurfacing"),
        expect.stringContaining("K-9 resurfacing status"),
      ])
    );
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[0].id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).toHaveBeenCalledWith("/projects/p1");
  });

  it("lists a matching record before pages unless the page's own name matches better", async () => {
    autoAnswer = null;
    render(<CommandPalette open onOpenChange={() => {}} />);
    const input = screen.getByRole("combobox");
    const labels = () => screen.queryAllByRole("option").map((option) => option.textContent ?? "");
    const place = (name: string) => labels().findIndex((label) => label.startsWith(name));

    type("plan");
    const pagesAlone = labels().length;
    expect(pagesAlone).toBeGreaterThan(5);

    await act(async () =>
      (await requestFor("plan")).answer({
        // Best first, as the server ranks them: starts with it, starts a word, inside a word.
        results: [
          { kind: "plan", title: "Plan for downtown", href: "/plans/a" },
          { kind: "project", title: "Bike plan update", href: "/projects/b" },
          { kind: "report", title: "Floodplain memo", href: "/reports/c" },
        ],
        unsearched: [],
      })
    );

    await waitFor(() => expect(labels()).toHaveLength(pagesAlone + 3));
    // A record leads a page that matches no better ("Plans" also starts with it).
    expect(place("Plan for downtown")).toBe(0);
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[0].id);
    expect(place("Plans")).toBeLessThan(place("Bike plan update"));
    expect(place("Bike plan update")).toBeLessThan(place("Land use plans"));
    expect(place("Land use plans")).toBeLessThan(place("Floodplain memo"));
    // Pages found only by a keyword or their group come after every name.
    expect(place("Floodplain memo")).toBeLessThan(place("Programming cycles"));
    expect(place("Floodplain memo")).toBeLessThan(place("Documents"));
  });

  it("leads with the page a short name means, not a record that only contains those letters", async () => {
    render(<CommandPalette open onOpenChange={() => {}} />);
    const labels = () => screen.queryAllByRole("option").map((option) => option.textContent ?? "");
    const TRAIL = { kind: "project", title: "Multipurpose trail", href: "/projects/t" };

    autoAnswer = { results: [TRAIL], unsearched: [] };
    type("tip");
    await waitFor(() => expect(labels()).toEqual(["Programming cyclesPlans & programming", "Multipurpose trailProject"]));

    // A record that uses the short name as a word still leads the page.
    autoAnswer = { results: [{ kind: "program", title: "2027 TIP", href: "/programs/x" }, TRAIL], unsearched: [] };
    type("TIP");
    await waitFor(() =>
      expect(labels()).toEqual(["2027 TIPProgramming cycle", "Programming cyclesPlans & programming", "Multipurpose trailProject"])
    );
  });

  it("opens a page named exactly what was typed at once, and keeps it first when names arrive", async () => {
    autoAnswer = null;
    render(<CommandPalette open onOpenChange={() => {}} />);
    const input = screen.getByRole("combobox");

    type("reports");
    const first = screen.getAllByRole("option")[0];
    expect(first.textContent).toContain("Reports");
    expect(input.getAttribute("aria-activedescendant")).toBe(first.id);

    await act(async () =>
      (await requestFor("reports")).answer({
        results: [{ kind: "plan", title: "Reports", href: "/plans/named-reports" }],
        unsearched: [],
      })
    );

    const options = await screen.findAllByRole("option");
    expect(options.slice(0, 2).map((option) => option.textContent)).toEqual(["ReportsWorkspace", "ReportsPlan"]);
    expect(input.getAttribute("aria-activedescendant")).toBe(options[0].id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).toHaveBeenCalledWith("/reports");
    expect(pushMock).toHaveBeenCalledTimes(1);
  });

  it("highlights nothing while names are on their way, so Enter never opens a row that then moves", async () => {
    autoAnswer = null;
    render(<CommandPalette open onOpenChange={() => {}} />);
    const input = screen.getByRole("combobox");

    // "Reports" is first for now, but a record that starts with "report" will lead it.
    type("report");
    expect(screen.getAllByRole("option")[0].textContent).toContain("Reports");
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).not.toHaveBeenCalled();

    // A row the planner picks is followed wherever the answer moves it.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    await act(async () =>
      (await requestFor("report")).answer({
        results: [{ kind: "report", title: "Report on transit", href: "/reports/r1" }],
        unsearched: [],
      })
    );

    const options = await screen.findAllByRole("option");
    expect(options[0].textContent).toContain("Report on transit");
    expect(options[1].textContent).toContain("Reports");
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1].id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).toHaveBeenCalledWith("/reports");
    expect(pushMock).toHaveBeenCalledTimes(1);
  });

  it("says a search failed instead of saying nothing was found, keeps the text, and can try again", async () => {
    autoAnswer = null;
    render(<CommandPalette open onOpenChange={() => {}} />);
    const input = screen.getByRole("combobox") as HTMLInputElement;

    type("zzzz-no-such-page");
    await act(async () => (await requestFor("zzzz-no-such-page")).answer({ error: "Search failed" } as never, 500));

    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Search failed."));
    expect(screen.queryByText("Nothing found.")).toBeNull();
    expect(input.value).toBe("zzzz-no-such-page");

    const before = requests.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(requests.length).toBe(before + 1));
    expect(screen.getByRole("status").textContent).toBe("Searching…");
    await act(async () => requests.at(-1)?.fail());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Search failed."));
  });

  it("names the kinds it could not search, and still does not say nothing was found", async () => {
    autoAnswer = { results: [], unsearched: ["Reports", "Plans"] };
    render(<CommandPalette open onOpenChange={() => {}} />);

    type("zzzz-no-such-page");

    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Could not search: Reports, Plans."));
    expect(screen.queryByText("Nothing found.")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("says so when a finished search found nothing, and points at no option", async () => {
    render(<CommandPalette open onOpenChange={() => {}} />);

    const input = screen.getByRole("combobox");
    type("zzzz-no-such-page");

    expect(await screen.findByText("Nothing found.")).toBeInTheDocument();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("does not search names on one character", async () => {
    render(<CommandPalette open onOpenChange={() => {}} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    type("~");

    expect(screen.getByRole("status").textContent).toBe("Keep typing to search by name.");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("closes when the dimmed area outside the panel is pressed, not when the panel is", () => {
    const onOpenChange = vi.fn();
    render(<CommandPalette open onOpenChange={onOpenChange} />);

    fireEvent.click(screen.getByRole("listbox"));
    expect(onOpenChange).not.toHaveBeenCalled();

    // A backdrop press lands on the dialog element itself.
    fireEvent.click(screen.getByRole("dialog"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("has a close button a phone can tap", () => {
    const onOpenChange = vi.fn();
    render(<CommandPalette open onOpenChange={onOpenChange} />);

    const close = screen.getByRole("button", { name: "Close search" });
    // 44 px each way on a phone, like the rows; the small "esc" hint from `sm` up.
    expect(close.className.split(" ")).toEqual(
      expect.arrayContaining(["min-h-11", "min-w-11", "sm:min-h-0", "sm:min-w-0"])
    );
    fireEvent.click(close);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("the header search button", () => {
  const platform = Object.getOwnPropertyDescriptor(window.navigator, "platform");

  afterEach(() => {
    if (platform) Object.defineProperty(window.navigator, "platform", platform);
    else Reflect.deleteProperty(window.navigator, "platform");
  });

  function renderOn(value: string) {
    Object.defineProperty(window.navigator, "platform", { value, configurable: true });
    return render(<CartographicHeader workspaceName="Planning" />);
  }

  it("says what it finds and shows Ctrl K on Windows", () => {
    renderOn("Win32");

    const button = screen.getByRole("button", { name: "Find a project, plan or page" });
    expect(button.textContent).toContain("Ctrl K");
    expect(button.textContent).not.toContain("⌘");
  });

  it("shows the Command key on a Mac", () => {
    renderOn("MacIntel");

    expect(screen.getByRole("button", { name: "Find a project, plan or page" }).textContent).toContain("⌘K");
  });
});

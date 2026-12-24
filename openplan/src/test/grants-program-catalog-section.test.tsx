import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { GrantsProgramCatalogSection } from "@/components/grants/program-catalog-section";
import { GRANT_PROGRAM_CATALOG } from "@/lib/grants/program-catalog";

// The rendered half of the coverage promise: a workspace outside a state bundle's
// jurisdiction must SEE that on the surface, and must still see every program.

describe("GrantsProgramCatalogSection coverage labeling", () => {
  it("tells a workspace outside the registered state bundle that no bundle covers it", () => {
    render(
      <GrantsProgramCatalogSection
        trackedOpportunities={[]}
        canTrack
        workspaceJurisdiction={{ country: "US", subdivision: "VT" }}
      />
    );

    const disclosure = screen.getByTestId("grants-program-coverage-disclosure");
    expect(disclosure.textContent).toContain("No grant program bundle is registered for US-VT");
    expect(disclosure.textContent).toContain("not this workspace's funding menu");

    // Labeled, not hidden: a consultant may legitimately pursue another state's
    // programs, so every catalog entry is still on the page.
    expect(screen.getAllByText("California (not this workspace's jurisdiction)").length).toBeGreaterThan(0);
    for (const program of GRANT_PROGRAM_CATALOG) {
      expect(screen.getByText(program.name)).toBeTruthy();
    }
  });

  it("does not warn a workspace whose own jurisdiction is registered", () => {
    render(
      <GrantsProgramCatalogSection
        trackedOpportunities={[]}
        canTrack
        workspaceJurisdiction={{ country: "US", subdivision: "CA" }}
      />
    );

    expect(screen.queryByTestId("grants-program-coverage-disclosure")).toBeNull();
    expect(screen.queryByText("California (not this workspace's jurisdiction)")).toBeNull();
    // The jurisdiction is still stated on the program itself.
    expect(screen.getAllByText("California").length).toBeGreaterThan(0);
  });

  it("discloses an unset home geography rather than implying the catalog is this workspace's", () => {
    render(<GrantsProgramCatalogSection trackedOpportunities={[]} workspaceJurisdiction={null} canTrack />);

    const disclosure = screen.getByTestId("grants-program-coverage-disclosure");
    expect(disclosure.textContent).toContain("has not said where it works");
    expect(disclosure.textContent).toContain("home geography");
    expect(screen.getAllByText("California (coverage unconfirmed)").length).toBeGreaterThan(0);
    expect(screen.getAllByText("United States (coverage unconfirmed)").length).toBeGreaterThan(0);
  });
});

describe("tracking a catalog program", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  async function trackSs4a(focusedProjectId?: string | null) {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <GrantsProgramCatalogSection
        trackedOpportunities={[]}
        canTrack
        workspaceJurisdiction={{ country: "US", subdivision: "CA" }}
        focusedProjectId={focusedProjectId}
      />
    );
    const name = screen.getByText("Safe Streets and Roads for All (SS4A)");
    let row: HTMLElement | null = name as HTMLElement;
    while (row && !within(row).queryByRole("button", { name: /Track as opportunity/ })) row = row.parentElement;
    if (!row) throw new Error("SS4A row not found");
    await act(async () => {
      fireEvent.click(within(row as HTMLElement).getByRole("button", { name: /Track as opportunity/ }));
    });
    return JSON.parse(String(fetchMock.mock.calls[0][1].body)) as Record<string, unknown>;
  }

  it("links the opportunity to the project Grants was opened for", async () => {
    const body = await trackSs4a("11111111-1111-4111-8111-111111111111");
    expect(body.title).toBe("Safe Streets and Roads for All (SS4A)");
    expect(body.projectId).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("confirms the click where it happened", async () => {
    await trackSs4a(null);
    expect(screen.getAllByRole("status").map((status) => status.textContent)).toContain("Added to opportunities");
  });

  it("sends no project when Grants was opened for none", async () => {
    const body = await trackSs4a(null);
    expect(body).not.toHaveProperty("projectId");
  });

  const MAIN = { id: "a1a1a1a1-0000-4000-8000-0000000000a1", name: "Main Street sidewalk gap" };
  const SCHOOL = { id: "a2a2a2a2-0000-4000-8000-0000000000a2", name: "School crossing" };
  const SS4A = GRANT_PROGRAM_CATALOG.find((program) => program.key === "ss4a")!;
  type Props = Parameters<typeof GrantsProgramCatalogSection>[0];

  function mountCard(props: Partial<Props>, ok = true) {
    const fetchMock = vi.fn().mockResolvedValue({ ok, json: async () => (ok ? {} : { error: "Tracking refused" }) });
    vi.stubGlobal("fetch", fetchMock);
    const element = (next: Partial<Props>) => (
      // Outside California: the choice does not depend on one state's catalog.
      <GrantsProgramCatalogSection
        trackedOpportunities={[]}
        canTrack
        projectOptions={[MAIN, SCHOOL]}
        workspaceJurisdiction={{ country: "US", subdivision: "VT" }}
        {...next}
      />
    );
    const { rerender } = render(element(props));
    const card = () => within(screen.getByText(SS4A.name).closest("div.flex.flex-wrap.items-start") as HTMLElement);
    const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as Record<string, unknown>);
    return { card, sent, update: (next: Partial<Props>) => rerender(element(next)) };
  }
  const choices = (card: ReturnType<typeof within>) =>
    [...(card.getByLabelText(`Project for ${SS4A.name}`) as HTMLSelectElement).options].map((option) => option.text);

  it("asks which project a program is for when none is in focus, and allows none", async () => {
    const { card, sent } = mountCard({});
    fireEvent.click(card().getByRole("button", { name: "Track as opportunity" }));
    expect(sent()).toHaveLength(0);
    expect(choices(card())).toEqual(["No project yet", MAIN.name, SCHOOL.name]);
    await act(async () => { fireEvent.click(card().getByRole("button", { name: "Track" })); });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).not.toHaveProperty("projectId");
  });

  it("tracks a program again for a second project, with the catalog title and agency, and never twice for one", async () => {
    const first = { id: "op-1", title: SS4A.name, project: MAIN };
    const { card, sent, update } = mountCard({ trackedOpportunities: [first] });
    expect(card().getByText(`For ${MAIN.name}`)).toBeInTheDocument();

    fireEvent.click(card().getByRole("button", { name: "Track for another project" }));
    expect(choices(card())).toEqual(["Choose a project", SCHOOL.name]);
    expect(card().getByRole("button", { name: "Track" })).toBeDisabled();
    fireEvent.change(card().getByLabelText(`Project for ${SS4A.name}`), { target: { value: SCHOOL.id } });
    await act(async () => { fireEvent.click(card().getByRole("button", { name: "Track" })); });

    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ title: SS4A.name, agencyName: SS4A.administeringAgency, projectId: SCHOOL.id });
    // Before and after the page refreshes, neither project is offered again.
    for (const refreshed of [false, true]) {
      if (refreshed) update({ trackedOpportunities: [first, { id: "op-2", title: SS4A.name, project: SCHOOL }] });
      expect(card().getByRole("status")).toHaveTextContent("Added to opportunities");
      expect(card().getByText(`For ${MAIN.name}, ${SCHOOL.name}`)).toBeInTheDocument();
      expect(card().queryByRole("button", { name: "Track for another project" })).toBeNull();
    }
  });

  it("keeps the choice open when tracking is refused", async () => {
    const { card } = mountCard({ trackedOpportunities: [{ id: "op-1", title: SS4A.name, project: MAIN }] }, false);
    fireEvent.click(card().getByRole("button", { name: "Track for another project" }));
    fireEvent.change(card().getByLabelText(`Project for ${SS4A.name}`), { target: { value: SCHOOL.id } });
    await act(async () => { fireEvent.click(card().getByRole("button", { name: "Track" })); });
    expect(screen.getByRole("alert")).toHaveTextContent("Tracking refused");
    expect(card().getByLabelText(`Project for ${SS4A.name}`)).toHaveValue(SCHOOL.id);
    expect(card().queryByText("Added to opportunities")).toBeNull();
  });

  it("sends a program tracked without a project to its project link, not to a second copy", () => {
    const { card, update } = mountCard({ trackedOpportunities: [{ id: "op-1", title: SS4A.name, project: null }] });
    expect(card().getByRole("link", { name: "Link a project" })).toHaveAttribute(
      "href",
      "/grants?tab=opportunities&focusOpportunityId=op-1#funding-opportunity-op-1-project"
    );
    expect(card().queryByRole("button")).toBeNull();
    // A read-only member sees the same record with nothing to change it with.
    update({ canTrack: false, trackedOpportunities: [{ id: "op-1", title: SS4A.name, project: MAIN }, { id: "op-2", title: SS4A.name, project: null }] });
    expect(card().getByText(`For ${MAIN.name}`)).toBeInTheDocument();
    expect(card().queryByRole("button")).toBeNull();
    expect(card().queryByRole("link", { name: "Link a project" })).toBeNull();
  });

  it("offers tracking in a workspace with no projects, but never to a read-only member", () => {
    const { card, update } = mountCard({ projectOptions: [] });
    expect(card().getByRole("button", { name: "Track as opportunity" })).toBeInTheDocument();
    for (const projectOptions of [[], [MAIN, SCHOOL]]) {
      update({ canTrack: false, projectOptions });
      expect(card().queryByRole("button")).toBeNull();
    }
  });
});

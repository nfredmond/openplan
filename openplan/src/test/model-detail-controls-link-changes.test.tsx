import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { MODEL_FAMILY_OPTIONS, MODEL_STATUS_OPTIONS } from "@/lib/models/catalog";
import { fakeLinkTables } from "./helpers/fake-link-tables";

const createClientMock = vi.fn();
const refreshMock = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClientMock() }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));
// Every tab's fields at once, so the links can be reached without switching tabs.
vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TabsList: () => null,
  TabsTrigger: () => null,
  TabsContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import { PATCH } from "@/app/api/models/[modelId]/route";
import { ModelDetailControls } from "@/components/models/model-detail-controls";

const uuid = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const USER = uuid("1", 1);
const WORKSPACE = uuid("2", 1);
const MODEL = uuid("3", 1);
const PROJECT = uuid("4", 1);
const [MINE, COLLEAGUES, NEW, UNLISTED] = [1, 2, 3, 4].map((n) => uuid("5", n));
const REPORTS = [
  { id: MINE, title: "Mine" },
  { id: COLLEAGUES, title: "Colleague's" },
  { id: NEW, title: "New" },
];

let db: ReturnType<typeof fakeLinkTables>;
const bodies: Array<Record<string, unknown>> = [];
const link = (linkedId: string) => ({ id: `link-${linkedId}`, model_id: MODEL, link_type: "report", linked_id: linkedId, label: null });
const linked = () => db.tables.model_links.map((row) => row.linked_id).sort();

async function save(times: number) {
  fireEvent.click(screen.getByRole("button", { name: /save model record/i }));
  await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(times));
}

describe("the model edit form sends only the links it changed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bodies.length = 0;
    db = fakeLinkTables(
      {
        models: [{ id: MODEL, workspace_id: WORKSPACE, project_id: PROJECT, scenario_set_id: null, title: "Countywide model" }],
        workspace_members: [{ workspace_id: WORKSPACE, user_id: USER, role: "member" }],
        projects: [{ id: PROJECT, workspace_id: WORKSPACE, name: "Main Street" }],
        reports: [...REPORTS, { id: UNLISTED, title: "Not offered" }].map((row) => ({ ...row, workspace_id: WORKSPACE })),
        // One link to a report the form's list does not offer, which it can neither show nor unselect.
        model_links: [link(MINE), link(UNLISTED)],
      },
      USER
    );
    createClientMock.mockResolvedValue(db.client);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return PATCH(new NextRequest(`http://localhost${url}`, { method: "PATCH", body: init.body as string }), {
          params: Promise.resolve({ modelId: MODEL }),
        });
      })
    );

    render(
      <ModelDetailControls
        model={{
          id: MODEL,
          title: "Countywide model",
          project_id: PROJECT,
          scenario_set_id: null,
          model_family: MODEL_FAMILY_OPTIONS[0].value,
          status: MODEL_STATUS_OPTIONS[0].value,
          config_version: null,
          owner_label: null,
          horizon_label: null,
          assumptions_summary: null,
          input_summary: null,
          output_summary: null,
          summary: null,
          config_json: null,
          last_validated_at: "2026-03-01T10:00:37.123Z",
          last_run_recorded_at: null,
        }}
        projects={[{ id: PROJECT, name: "Main Street" }]}
        scenarioSets={[]}
        plans={[]}
        reports={REPORTS}
        datasets={[]}
        runs={[]}
        selectedLinks={{ scenarios: [], plans: [], reports: [MINE, UNLISTED], datasets: [], runs: [], relatedProjects: [] }}
      />
    );
  });

  it("names no link when none changed, so a colleague's link stays", async () => {
    // A colleague links a report after this page loaded.
    db.tables.model_links.push(link(COLLEAGUES));

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Countywide model, recalibrated" } });
    fireEvent.click(screen.getByRole("button", { name: /save model record/i }));
    // Nothing typed during a save can be lost or sit beside "Saved.".
    expect(screen.getByLabelText("Title")).toBeDisabled();
    await waitFor(() => expect(screen.getByLabelText("Title")).toBeEnabled());

    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    // Nor any other detail: a validation time keeps its seconds.
    expect(bodies[0]).toEqual({ title: "Countywide model, recalibrated" });
    expect(linked()).toEqual([MINE, COLLEAGUES, UNLISTED].sort());
  });

  it("names the box when Config JSON cannot be read, and keeps what was typed", async () => {
    const typed = '{"zones": 12,}';
    fireEvent.change(screen.getByLabelText("Config JSON"), { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: /save model record/i }));
    expect(await screen.findByText("Config JSON is not valid JSON. Check it, then save.")).toBeVisible();
    expect(screen.getByLabelText("Config JSON")).toHaveValue(typed);
    expect(bodies).toHaveLength(0);
  });

  it("sends one removal and one addition, then nothing on the next save", async () => {
    db.tables.model_links.push(link(COLLEAGUES));

    fireEvent.click(screen.getByRole("button", { name: "Remove Mine" }));
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    await save(1);

    expect(bodies[0].removeLinks).toEqual([{ linkType: "report", linkedId: MINE }]);
    expect(bodies[0].addLinks).toEqual([{ linkType: "report", linkedId: NEW }]);
    expect(linked()).toEqual([COLLEAGUES, NEW, UNLISTED].sort());

    // "Saved." goes away once there is something new to save.
    fireEvent.click(screen.getByRole("button", { name: "Remove New" }));
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New" }));

    fireEvent.click(screen.getByRole("button", { name: /save model record/i }));
    expect(await screen.findByText("No changes to save.")).toHaveAttribute("role", "status");
    expect(bodies).toHaveLength(1);
    expect(linked()).toEqual([COLLEAGUES, NEW, UNLISTED].sort());
  });
});

import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  resolveAerialProcessingSilenceMinutes,
  summarizeAerialProcessingJob,
  DEFAULT_AERIAL_PROCESSING_SILENCE_MINUTES,
} from "@/lib/aerial/catalog";
import { MAX_MISSION_PROCESSING_JOBS } from "@/lib/aerial/queries";
import { AerialProcessingRequestForm } from "@/components/aerial/aerial-processing-request";

/**
 * REGRESSION GUARD — `aerial_processing_jobs` must reach a person.
 *
 * THE DEFECT. The dispatch route and the processing callback have written
 * status, progress, message, artifacts, imagery counts, benchmark summary,
 * dispatch_error and callback timestamps to `aerial_processing_jobs` since
 * migration 20260721000001. `/aerial/missions/[missionId]` did not read that
 * table at all. An operator who dispatched a flight for processing opened the
 * mission page and saw it render exactly as if nothing had ever been
 * dispatched — no running job, no outputs, and no failure reason, even though
 * the reason was sitting in `dispatch_error` in the database.
 *
 * WHY THIS FILE DRIVES THE REAL PAGE AND THE REAL LOADER. Two of the three ways
 * this could ship broken are invisible to a component test:
 *
 *   1. The component could be perfect and mounted nowhere. So the server
 *      component itself is rendered, and the assertions are on the text a
 *      person would read.
 *   2. The `.select()` could stop asking for a column the page renders. Supabase
 *      clients here are deliberately untyped, so that is silent at build time
 *      AND silent in a page test — the fake client hands back its fixture no
 *      matter what was projected. So `@/lib/aerial/queries` is NOT mocked in
 *      this file: the real loader runs against a fake PostgREST chain that
 *      CAPTURES the projection, and the projection is asserted directly.
 *
 * THE CLAIM BOUNDARY UNDER TEST. OpenPlan never polls the worker; it learns a
 * job's state only from callbacks. So a job that has gone quiet must read as
 * "stopped reporting" — never as failed, never as finished — and a failed READ
 * of the table must never render as "no jobs".
 */

const MISSION_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const WORKER_URL_ENV = "OPENPLAN_AERIAL_PROCESSING_WORKER_URL";
const WORKER_TOKEN_ENV = "OPENPLAN_AERIAL_PROCESSING_WORKER_TOKEN";
const SILENCE_ENV = "OPENPLAN_AERIAL_PROCESSING_SILENCE_MINUTES";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const isoAgo = (ms: number) => new Date(Date.now() - ms).toISOString();
const isoAhead = (ms: number) => new Date(Date.now() + ms).toISOString();

const createClientMock = vi.fn();
const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();
const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const redirectMock = vi.fn(() => {
  throw new Error("redirect");
});

const missionMaybeSingleMock = vi.fn();
const packagesOrderMock = vi.fn();
const postureMaybeSingleMock = vi.fn();

/** Captures what the jobs loader actually projected. */
const jobsSelectSpy = vi.fn();
const jobsLimitMock = vi.fn();
const workspaceCalendarMock = vi.fn();
const jobsEqSpy = vi.fn();

function missionChain(): Record<string, unknown> {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: missionMaybeSingleMock };
  return chain;
}

function packagesChain(): Record<string, unknown> {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    range: async (from: number, to: number) => {
      const result = await packagesOrderMock();
      return { ...result, data: result.data?.slice(from, to + 1) ?? null };
    },
  };
  return chain;
}

function postureChain(): Record<string, unknown> {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: postureMaybeSingleMock };
  return chain;
}

/** Captures what the custody loader projected, and what it was told to hold. */
const custodySelectSpy = vi.fn();
const custodyOrderMock = vi.fn();

function custodyChain(): Record<string, unknown> {
  const chain = {
    select: (columns: string) => {
      custodySelectSpy(columns);
      return chain;
    },
    eq: () => chain,
    order: (field: string) => field === "kind" ? custodyOrderMock() : chain,
    range: async (from: number, to: number) => {
      const result = await custodyOrderMock();
      return { ...result, data: result.data?.slice(from, to + 1) ?? null };
    },
  };
  return chain;
}

function jobsChain(): Record<string, unknown> {
  const chain = {
    select: (columns: string) => {
      jobsSelectSpy(columns);
      return chain;
    },
    eq: (column: string, value: string) => {
      jobsEqSpy(column, value);
      return chain;
    },
    order: () => chain,
    limit: jobsLimitMock,
  };
  return chain;
}

const fromMock = vi.fn((table: string) => {
  if (table === "aerial_missions") return missionChain();
  if (table === "aerial_evidence_packages") return packagesChain();
  if (table === "aerial_project_posture") return postureChain();
  if (table === "aerial_processing_jobs") return jobsChain();
  if (table === "aerial_artifact_custody") return custodyChain();
  if (table === "workspaces") return { select: () => ({ eq: () => ({ maybeSingle: workspaceCalendarMock }) }) };
  throw new Error(`Unexpected table: ${table}`);
});

// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  redirect: () => redirectMock(),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
  createServiceRoleClient: () => ({}),
}));

vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));

import AerialMissionDetailPage from "@/app/(app)/aerial/missions/[missionId]/page";

type JobFixture = Record<string, unknown>;

function jobRow(overrides: JobFixture = {}): JobFixture {
  return {
    id: "job-1",
    request_id: "req-0001",
    job_reference: "worker-job-77",
    status: "running",
    progress: 60,
    message: null,
    preset_id: "balanced",
    imagery_url: "https://imagery.example.org/bucket/flight.zip?sig=secret-token",
    imagery_image_count: 482,
    imagery_size_bytes: 7_300_000,
    artifacts: null,
    benchmark_summary: null,
    last_callback_id: "cb-9",
    last_callback_at: isoAgo(4 * MINUTE),
    dispatch_error: null,
    created_at: isoAgo(30 * MINUTE),
    updated_at: isoAgo(4 * MINUTE),
    ...overrides,
  };
}

async function renderMissionPage(tab = "processing"): Promise<HTMLElement> {
  // Processing is the tab these checks are about; the page opens on Map.
  const { container } = render(
    await AerialMissionDetailPage({ params: Promise.resolve({ missionId: MISSION_ID }), searchParams: Promise.resolve({ tab }) })
  );
  return container;
}

/**
 * THE SETUP EVERY TEST THAT RENDERS THE PAGE NEEDS, in one place.
 *
 * It used to live only in the first describe's `beforeEach`, and the third
 * describe — which also renders the page — relied on the CONFIGURATION LEFT
 * BEHIND on those module-level mocks after the first describe had finished. A
 * `beforeEach` inside a describe runs only for that describe's tests, so the
 * third one never had setup of its own; it worked because nothing reset the
 * mocks in between and file order put it last.
 *
 * Under `--sequence.shuffle` a silence-boundary test can run first, `createClient`
 * has never been configured, and the page dies on `supabase.auth` — six failures
 * from one missing call. Sharing the setup is what makes each test's starting
 * state its own.
 */
function installMissionPageMocks() {
  vi.clearAllMocks();
    delete process.env[SILENCE_ENV];
    process.env[WORKER_URL_ENV] = "https://worker.example.com";
    process.env[WORKER_TOKEN_ENV] = "worker-token";

    // Nothing in custody by default: the ledger is empty until a callback has
    // taken bytes, which is the state every existing mission is in.
    custodyOrderMock.mockResolvedValue({ data: [], error: null });
    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: fromMock });
    authGetUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: WORKSPACE_ID, role: "member" },
    });
    missionMaybeSingleMock.mockResolvedValue({
      data: {
        id: MISSION_ID,
        workspace_id: WORKSPACE_ID,
        project_id: null,
        title: "Corridor survey",
        status: "active",
        mission_type: "corridor_survey",
        geography_label: null,
        collected_at: null,
        notes: null,
        aoi_geojson: null,
        created_at: isoAgo(10 * DAY),
        updated_at: isoAgo(1 * DAY),
        projects: null,
      },
      error: null,
    });
    packagesOrderMock.mockResolvedValue({ data: [], error: null });
    postureMaybeSingleMock.mockResolvedValue({ data: null, error: null });
  jobsLimitMock.mockResolvedValue({ data: [jobRow()], error: null });
  workspaceCalendarMock.mockResolvedValue({ data: { time_zone: "America/Denver", home_country_code: null }, error: null });
}

/** The env this file rewrites, captured once so every describe can restore it. */
const originalEnv = {
  [WORKER_URL_ENV]: process.env[WORKER_URL_ENV],
  [WORKER_TOKEN_ENV]: process.env[WORKER_TOKEN_ENV],
  [SILENCE_ENV]: process.env[SILENCE_ENV],
};

function restoreEnv() {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

describe("aerial mission processing jobs are visible", () => {
  beforeEach(installMissionPageMocks);
  afterEach(restoreEnv);

  it("puts Edit details beside the mission status", async () => {
    const page = await renderMissionPage("map");
    expect(page.querySelector("header")).toHaveTextContent("Edit details");
  });

  it("tells viewers what imagery is available without editing instructions", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValueOnce({
      membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
    });
    const page = await renderMissionPage("map");
    expect(page).toHaveTextContent("No imagery is ready to attach to a report yet.");
    expect(page).not.toHaveTextContent(/Edit details|Record at least|downstream|source-backed|Link the mission|Draw or attach/);
  });

  it("tells a viewer once that no area is drawn and offers no editing link", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValueOnce({
      membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
    });
    const tab = await renderMissionPage("plan");
    expect(tab.querySelector('a[href*="/edit"]')).toBeNull();
    expect(tab).toHaveTextContent("No mission area has been drawn yet.");
    expect(tab).not.toHaveTextContent(/Draw area|No area drawn yet|Mission area required|Set the camera/i);
  });

  it("keeps the area link for an editor", async () => {
    expect(await renderMissionPage("plan")).toHaveTextContent("Draw area");
    expect(screen.getByRole("link", { name: "Draw area" })).toHaveAttribute("href", `/aerial/missions/${MISSION_ID}/edit`);
  });

  it("shows a planned mission without a processing failure and dates the project summary on its clock", async () => {
    workspaceCalendarMock.mockResolvedValue({ data: { time_zone: "America/Denver", home_country_code: "US" }, error: null });
    const projectId = "44444444-4444-4444-8444-444444444444";
    missionMaybeSingleMock.mockResolvedValue({
      data: { id: MISSION_ID, workspace_id: WORKSPACE_ID, status: "planned", title: "New visit",
        mission_type: "general", project_id: projectId, projects: { id: projectId, name: "Park" },
        created_at: "2026-12-29T01:18:00Z", updated_at: "2026-12-29T01:18:00Z" },
      error: null,
    });
    postureMaybeSingleMock.mockResolvedValue({
      data: { posture: { missionCount: 1, readyPackageCount: 0, verificationReadiness: "none",
        activeMissionCount: 0, completeMissionCount: 0 }, updated_at: "2026-12-29T01:18:00Z" },
      error: null,
    });
    jobsLimitMock.mockResolvedValue({ data: [], error: null });
    const text = (await renderMissionPage("map")).textContent;
    expect(text).toContain("No imagery processed yet.");
    // Photos may already be uploaded, and a viewer cannot add any.
    expect(text).not.toContain("Add photos");
    expect(text).toContain("No packages yet");
    expect(text).not.toContain("ortho_preview");
    expect(text).toContain("0 ready · 1 mission");
    expect(text).not.toContain("No missions yet");
    expect(text).toContain("Dec 28, 2026, 6:18 PM MST");
  });

  it("counts every package even when a mission has more than 1,000", async () => {
    packagesOrderMock.mockResolvedValue({
      data: Array.from({ length: 1001 }, (_, i) => ({
        id: String(i), status: "ready", title: "Output", verification_readiness: "ready",
        package_type: "orthomosaic", updated_at: "2026-08-11T09:00:00Z",
      })),
      error: null,
    });
    const text = (await renderMissionPage("map")).textContent;
    expect(text).toContain("1001 ready · 1001 total");
  });

  it("does not claim no imagery was processed if the job history is unreadable", async () => {
    jobsLimitMock.mockResolvedValue({ data: null, error: { message: "offline" } });
    const text = (await renderMissionPage("map")).textContent;
    expect(text).not.toContain("No imagery processed yet");
    expect(text).toContain("No map preview is available");
  });

  it("asks the database for the columns it renders", async () => {
    await renderMissionPage();

    expect(jobsSelectSpy).toHaveBeenCalled();
    const projection = jobsSelectSpy.mock.calls.at(-1)?.[0] as string;

    // Every one of these is rendered somewhere in the job card. A page test
    // alone cannot catch a dropped column, because the fixture comes back
    // regardless of what was projected — so the projection is asserted here.
    for (const column of [
      "id",
      "request_id",
      "job_reference",
      "status",
      "progress",
      "message",
      "preset_id",
      "imagery_url",
      "imagery_image_count",
      "imagery_size_bytes",
      "artifacts",
      "benchmark_summary",
      "last_callback_id",
      "last_callback_at",
      "dispatch_error",
      "created_at",
    ]) {
      expect(projection).toContain(column);
    }
  });

  it("scopes the jobs read to this workspace and this mission", async () => {
    await renderMissionPage();

    expect(jobsEqSpy).toHaveBeenCalledWith("workspace_id", WORKSPACE_ID);
    expect(jobsEqSpy).toHaveBeenCalledWith("mission_id", MISSION_ID);
  });

  // Noon UTC on the 24th is already the 25th in Kiritimati and nowhere west of it.
  it("prints the mission's days on the workspace calendar, not the server's", async () => {
    workspaceCalendarMock.mockResolvedValue({ data: { time_zone: "Pacific/Kiritimati", home_country_code: "KI" }, error: null });
    const mission = (await missionMaybeSingleMock()).data;
    missionMaybeSingleMock.mockResolvedValue({
      data: { ...mission, collected_at: "2026-12-20", created_at: "2026-12-24T12:00:00Z", updated_at: "2026-12-24T12:00:00Z" },
      error: null,
    });
    const text = (await renderMissionPage("map")).textContent ?? "";

    expect(text).toContain("CollectedDec 20, 2026");
    expect(text).toContain("CreatedDec 25, 2026");
    expect(text).toContain("UpdatedDec 25, 2026");
  });

  it("shows a live job's status and its reported progress", async () => {
    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toContain("Running");
    expect(text).toContain("In progress");
    expect(text).toContain("60% reported");
    expect(text).toContain("482 images");
    // The job's own identifiers, so an operator can quote one at the worker.
    expect(text).toContain("worker-job-77");
    expect(text).toContain("req-0001");
  });

  it("never renders the signed imagery URL, only its host", async () => {
    const container = await renderMissionPage();
    const text = container.textContent ?? "";
    const html = container.innerHTML;

    expect(text).toContain("imagery.example.org");
    expect(text).not.toContain("secret-token");
    expect(html).not.toContain("secret-token");
  });

  /**
   * THE VERDICT THIS SURFACE EXISTS TO GET RIGHT. A job recorded as `running`
   * whose worker last spoke three days ago is not running, and OpenPlan cannot
   * know whether it finished — it has no way to ask. So the page says the one
   * true thing, and refuses both false ones.
   */
  it("calls a job that stopped sending callbacks stopped, not failed and not finished", async () => {
    jobsLimitMock.mockResolvedValue({
      data: [jobRow({ last_callback_at: isoAgo(3 * DAY), updated_at: isoAgo(3 * DAY) })],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toContain("Stopped reporting");
    expect(text).toContain("3 days");
    expect(text).toMatch(/may still be running/i);
    expect(text).toMatch(/Nothing here has observed it finish/i);
    // It must not be promoted to a verdict in either direction.
    expect(text).not.toMatch(/\bFinished\b/);
    expect(text).not.toMatch(/60% complete/);
    expect(text).not.toMatch(/\bSucceeded\b/);
  });

  it("counts a job that has never called back from when it was requested", async () => {
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({
          status: "requested",
          progress: null,
          job_reference: null,
          last_callback_id: null,
          last_callback_at: null,
          created_at: isoAgo(5 * DAY),
        }),
      ],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toContain("Stopped reporting");
    expect(text).toMatch(/never called back/i);
    expect(text).toContain("none received");
  });

  it("honours a deployment's own reporting window instead of a baked-in one", async () => {
    // Three days of silence is inside a 100-hour window, so the same row that
    // reads "stopped reporting" above must read as in progress here.
    process.env[SILENCE_ENV] = "6000";
    jobsLimitMock.mockResolvedValue({
      data: [jobRow({ last_callback_at: isoAgo(3 * DAY) })],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toContain("In progress");
    expect(text).not.toContain("Stopped reporting");
  });

  it("says plainly why a dispatch never reached the worker", async () => {
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({
          status: "dispatch_failed",
          progress: null,
          job_reference: null,
          last_callback_at: null,
          dispatch_error: "worker responded 503: node pool is draining",
        }),
      ],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toContain("Never reached the worker");
    expect(text).toContain("worker responded 503: node pool is draining");
    expect(text).toMatch(/no processing was ever performed/i);
  });

  it("says plainly what the worker reported when a job failed", async () => {
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({
          status: "failed",
          progress: 41,
          message: "reconstruction aborted: insufficient overlap in the eastern third",
          last_callback_at: isoAgo(2 * HOUR),
        }),
      ],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toContain("Failed");
    expect(text).toContain("reconstruction aborted: insufficient overlap in the eastern third");
  });

  it("does not invent a reason when a failure was recorded without one", async () => {
    jobsLimitMock.mockResolvedValue({
      data: [jobRow({ status: "failed", message: null, dispatch_error: null })],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toMatch(/failure without a message/i);
  });

  /**
   * ARTIFACTS ARE VENDOR JSON. The list is what the worker said it made,
   * reachable only through links the worker issued and only until they expire.
   * The page may report that; it may not imply OpenPlan holds the file.
   */
  it("reports worker outputs as the worker's, with their expiry and no custody claim", async () => {
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({
          status: "succeeded",
          progress: 100,
          last_callback_at: isoAgo(2 * HOUR),
          artifacts: [
            {
              kind: "orthomosaic",
              downloadUrl: "https://worker.example.com/artifacts/ortho.tif?sig=abc",
              expiresAt: isoAhead(6 * HOUR),
              sizeBytes: 1_200_000,
              contentType: "image/tiff",
            },
            {
              kind: "point_cloud",
              downloadUrl: "https://worker.example.com/artifacts/cloud.laz?sig=def",
              expiresAt: isoAgo(2 * HOUR),
              sizeBytes: 900_000,
            },
            // A kind this build has never heard of must still be shown.
            { kind: "thermal_index", downloadUrl: null, expiresAt: null },
            // And an entry it cannot parse must be disclosed, not dropped.
            { downloadUrl: "https://worker.example.com/artifacts/mystery" },
          ],
        }),
      ],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toContain("Orthomosaic");
    expect(text).toContain("Point cloud");
    expect(text).toContain("thermal_index");
    expect(text).toMatch(/1 further output was recorded in a shape OpenPlan could not read/i);
    expect(text).toMatch(/time-limited links the processing worker issued/i);
    expect(text).toMatch(/OpenPlan records the list, not the files/i);
    expect(text).toMatch(/link expired/i);
    expect(text).toMatch(/link expires/i);

    // The worker's URL is a bearer credential and is never rendered as a link —
    // downloads go through the custody route, and nothing is in custody here.
    expect(screen.queryByRole("link", { name: /download from the processing worker/i })).toBeNull();
    expect(container.innerHTML).not.toContain("sig=abc");
    expect(container.innerHTML).not.toContain("sig=def");
  });

  it("says outputs are unreadable rather than absent when the artifact JSON is not a list", async () => {
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({
          status: "succeeded",
          progress: 100,
          artifacts: { unexpected: "shape" },
          last_callback_at: isoAgo(1 * HOUR),
        }),
      ],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toMatch(/Recorded outputs unavailable/i);
    expect(text).toMatch(/treat this as unknown, not as none/i);
  });

  /**
   * THE OTHER HALF OF THE ASSIGNMENT. A read that failed may not be rendered as
   * an answer — "no jobs" and "we could not look" are different facts and an
   * operator acts differently on each.
   */
  it("distinguishes a failed read of the jobs table from a mission with no jobs", async () => {
    jobsLimitMock.mockResolvedValue({
      data: null,
      error: { message: 'permission denied for table aerial_processing_jobs' },
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toMatch(/Processing jobs unavailable/i);
    expect(text).toContain("permission denied for table aerial_processing_jobs");
    expect(text).toMatch(/not the same as this mission having no processing jobs/i);
    expect(text).not.toMatch(/No imagery processing has been requested/i);
  });

  it("says a mission has no jobs only when the read succeeded and returned none", async () => {
    jobsLimitMock.mockResolvedValue({ data: [], error: null });

    const container = await renderMissionPage();
    // Scoped to the processing section: the page can name an unrelated failed
    // read above the tabs (here, the map preview this test does not set up).
    const text = container.querySelector("#aerial-mission-processing")?.textContent ?? "";

    expect(text).toMatch(/No imagery processing requests/i);
    expect(text).not.toMatch(/could not be read/i);
  });

  /**
   * FRESHNESS COPY MUST MATCH FRESHNESS BEHAVIOUR. The freshness line used to
   * read "This page does not update on its own" unconditionally — while the
   * auto-refresh it ships with is ON BY DEFAULT for any mission with an open
   * job. A page contradicting itself about whether it is live is the one
   * untruth a reader cannot check, so both branches are pinned here.
   */
  it("states when the page was read, and says it re-reads itself while a job is open", async () => {
    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    // To the second: two reads 20 seconds apart must not look like one.
    expect(text).toMatch(/Read from the database at \w+ \d+, \d{4}, \d+:\d\d:\d\d\s[AP]M \w+\./);
    expect(text).toMatch(/re-reads itself every 20 seconds while a job is open/i);
    expect(text).not.toMatch(/does not update on its own/i);
  });

  it("says the page does not update itself once no job can still report", async () => {
    jobsLimitMock.mockResolvedValue({
      data: [jobRow({ status: "succeeded", progress: 100, last_callback_at: isoAgo(2 * HOUR) })],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toMatch(/Read from the database at/i);
    expect(text).toMatch(/does not update on its own/i);
    expect(text).not.toMatch(/re-reads itself/i);
  });

  /**
   * A CAPPED LIST IS NOT A TOTAL. The loader takes the newest
   * MAX_MISSION_PROCESSING_JOBS rows, so a busy mission's page would otherwise
   * report the cap as the mission's job count — a number nobody established,
   * stated in the same words as one that was.
   */
  it("says a capped job list is the most recent, not the total", async () => {
    jobsLimitMock.mockResolvedValue({
      data: Array.from({ length: MAX_MISSION_PROCESSING_JOBS + 1 }, (_unused, index) =>
        jobRow({ id: `job-${index}`, request_id: `req-${index}`, status: "succeeded", progress: 100 })
      ),
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toMatch(new RegExp(`${MAX_MISSION_PROCESSING_JOBS} most recent`, "i"));
    expect(text).toMatch(/nothing below is a complete history/i);
    expect(text).not.toMatch(new RegExp(`${MAX_MISSION_PROCESSING_JOBS} total`, "i"));
    // The extra row exists only to detect the cap; it is never rendered. Each
    // job card carries exactly one "Request id" term.
    expect(screen.getAllByText("Request id")).toHaveLength(MAX_MISSION_PROCESSING_JOBS);
  });

  it("calls an uncapped job list a total", async () => {
    // The job count is summarised in the facts beside the map.
    const container = await renderMissionPage("map");

    expect(container.textContent ?? "").toContain("1 total");
  });

  /**
   * THE HEADER IS A CLAIM TOO. The section's status chip is derived from the
   * jobs read; when that read failed the chip previously said "No processing
   * jobs" — an answer — directly above a panel explaining that OpenPlan cannot
   * say. Same defect the packages section already guards against.
   */
  it("does not head the processing section with a verdict when the read failed", async () => {
    jobsLimitMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table aerial_processing_jobs" },
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toMatch(/Processing jobs unavailable/i);
    // Case-sensitive on purpose: the chip's label is "No processing jobs", while
    // the panel's own honest disclaimer legitimately contains the lowercase
    // phrase "having no processing jobs".
    expect(text).not.toContain("No processing jobs");
    expect(text).toContain("Unavailable");
  });

  it("prints a job status this build does not know instead of calling it Unknown", async () => {
    jobsLimitMock.mockResolvedValue({
      data: [jobRow({ status: "awaiting_gcp_review", last_callback_at: isoAgo(2 * MINUTE) })],
      error: null,
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(text).toContain("awaiting_gcp_review");
    expect(text).not.toMatch(/\bUnknown\b/);
  });

  it("offers a member a way to request processing on a configured deployment", async () => {
    const container = await renderMissionPage();

    const form = within(container).getByRole("form", { name: /request imagery processing/i });
    expect(within(form).getByLabelText(/imagery zip url/i)).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: /request processing/i })).toBeInTheDocument();
  });

  it("offers no request control on a deployment with no worker configured", async () => {
    delete process.env[WORKER_URL_ENV];
    delete process.env[WORKER_TOKEN_ENV];

    const container = await renderMissionPage();

    expect(within(container).queryByRole("form", { name: /request imagery processing/i })).toBeNull();
    // …but the jobs already recorded are still shown.
    expect(container.textContent ?? "").toContain("Running");
  });

  it("shows a viewer the jobs but not the request control", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(within(container).queryByRole("form", { name: /request imagery processing/i })).toBeNull();
    expect(text).toMatch(/viewers cannot request it/i);
    expect(text).toContain("Running");
  });

  /**
   * THE LOUDEST INSTANCE OF THE SAME DEFECT. `missionErr || !mission` was one
   * branch, so a database error rendered the 404 page — "this mission does not
   * exist" — for a mission that does. The operator's next move after that
   * sentence is to re-create work that is still there.
   */
  it("does not answer a failed read of the mission with 'not found'", async () => {
    missionMaybeSingleMock.mockResolvedValue({
      data: null,
      error: { message: "canceling statement due to statement timeout" },
    });

    const container = await renderMissionPage();
    const text = container.textContent ?? "";

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(text).toMatch(/Mission record unavailable/i);
    expect(text).toContain("canceling statement due to statement timeout");
    expect(text).toMatch(/not the same as the mission not existing/i);
  });

  it("still answers a mission that genuinely is not there with 'not found'", async () => {
    missionMaybeSingleMock.mockResolvedValue({ data: null, error: null });

    await expect(renderMissionPage()).rejects.toThrow("notFound");
    expect(notFoundMock).toHaveBeenCalled();
  });

  it("does not report evidence-package counts derived from a read that failed", async () => {
    packagesOrderMock.mockResolvedValue({
      data: null,
      error: { message: "column aerial_evidence_packages.verification_readiness does not exist" },
    });

    // The package counts are summarised in the facts beside the map.
    const container = await renderMissionPage("map");
    const text = container.textContent ?? "";

    expect(text).toMatch(/Evidence packages unavailable/i);
    expect(text).toMatch(/unavailable, not zero/i);
    expect(text).not.toMatch(/0 ready · 0 total/);
    expect(text).not.toMatch(/No evidence packages/i);
  });
});

/**
 * THE REFUSAL A PLANNER ACTUALLY SEES.
 *
 * The dispatch route validates the imagery link with zod and returns the reason
 * in `issues`. The form previously collapsed that to the route's generic
 * `error` string — "Invalid processing request payload" — which names nothing
 * and is the single most likely refusal (an `http://` link the worker will not
 * accept). A control whose failure message cannot be acted on is only half a
 * control.
 */
describe("the processing request control's refusals", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function renderForm() {
    render(<AerialProcessingRequestForm missionId={MISSION_ID} />);
    return screen.getByRole("form", { name: /request imagery processing/i });
  }

  it("shows the server's own validation reason, not its generic error string", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Invalid processing request payload",
          issues: [
            { message: "imageryZipUrl must be an https URL (http allowed for localhost only)" },
          ],
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const form = renderForm();
    fireEvent.change(screen.getByLabelText(/imagery zip url/i), {
      target: { value: "http://imagery.example.org/flight.zip" },
    });
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "imageryZipUrl must be an https URL (http allowed for localhost only)"
    );
    expect(alert.textContent).toMatch(/Nothing was dispatched/i);
    expect(alert.textContent).not.toMatch(/^The request failed/);
  });

  it("names an unparseable image count instead of sending a null the reader never typed", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const form = renderForm();
    fireEvent.change(screen.getByLabelText(/imagery zip url/i), {
      target: { value: "https://imagery.example.org/flight.zip" },
    });
    fireEvent.change(screen.getByLabelText(/image count/i), { target: { value: "about 500" } });
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Image count is not a number/i);
    // The form asks the server for its dispatch capability with a GET on
    // mount (worker contract + stored-photo count), so "nothing was sent"
    // means no POST — the dispatch itself never left the browser.
    expect(
      fetchMock.mock.calls.filter(
        (call) => ((call[1] ?? {}) as RequestInit).method === "POST"
      )
    ).toEqual([]);
  });

  /**
   * CONTRACT v1.1: when the server says the worker takes stored photos and the
   * mission has some, the form offers THEM — not a ZIP-link field whose old
   * help text ("OpenPlan does not upload or store the imagery") the imagery
   * panel has made false. The submit then carries no imageryZipUrl at all: the
   * server reads the photos and mints the links itself.
   */
  it("offers the mission's stored photos when the worker speaks v1.1 and photos exist", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (!init?.method || init.method === "GET") {
        return new Response(
          JSON.stringify({
            workerConfigured: true,
            workerContract: "v1.1",
            storedImagery: { status: "counted", count: 2, total: 2 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          requestId: "r-1",
          jobReference: "job-1",
          status: "accepted",
          imageryType: "photo_manifest",
        }),
        { status: 202, headers: { "content-type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const form = renderForm();

    // The stored-photo offer replaces the pasted-link field.
    await screen.findByTestId("aerial-stored-photos-source");
    expect(screen.getByTestId("aerial-stored-photos-source").textContent).toMatch(
      /2 stored photos on this mission/i
    );
    expect(screen.queryByLabelText(/imagery zip url/i)).toBeNull();

    fireEvent.submit(form);

    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/stored photos/i);

    const postCalls = fetchMock.mock.calls.filter(
      (call) => ((call[1] ?? {}) as RequestInit).method === "POST"
    );
    expect(postCalls).toHaveLength(1);
    const posted = JSON.parse(String((postCalls[0][1] as RequestInit).body));
    expect(posted).not.toHaveProperty("imageryZipUrl");
    expect(posted.presetId).toBe("balanced");
  });

  it("names photos processing cannot use and leaves them out only when the planner says so", async () => {
    const json = (body: unknown, status = 200) => Response.json(body, { status });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ workerConfigured: true, workerContract: "v1.1", storedImagery: { status: "counted", count: 480, total: 960 } }))
      .mockResolvedValueOnce(json({ error: "stored_imagery_unsupported", detail: "Nothing was sent. It cannot use b.dng.", canLeaveOut: true }, 422))
      .mockResolvedValueOnce(json({ requestId: "r-1", status: "accepted", imageryType: "photo_manifest", photosSent: 480, photosLeftOut: 480 }, 202));
    vi.stubGlobal("fetch", fetchMock);
    const form = renderForm();
    expect(await screen.findByTestId("aerial-stored-photos-source")).toHaveTextContent(
      "480 of 960 stored photos on this mission can be processed."
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent("b.dng");
    fireEvent.click(screen.getByRole("checkbox", { name: "Leave out photos that cannot be processed" }));
    fireEvent.submit(form);
    expect(await screen.findByRole("status")).toHaveTextContent("The worker accepted 480 of 960 stored photos.");
    const sent = fetchMock.mock.calls.slice(1).map((call) => JSON.parse(String(call[1].body)));
    expect(sent[0]).not.toHaveProperty("leaveOutUnreadable");
    expect(sent[1].leaveOutUnreadable).toBe(true);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("does not call a mission empty when none of its stored photos can be processed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      Response.json({ workerConfigured: true, workerContract: "v1.1", storedImagery: { status: "counted", count: 0, total: 3 } })));
    renderForm();
    expect(await screen.findByTestId("aerial-stored-photos-source")).toHaveTextContent(
      "0 of 3 stored photos on this mission can be processed. Upload JPEG or TIFF copies first."
    );
  });
});

describe("the silence boundary itself", () => {
  // Its own setup, rather than whatever the previous describe left on the mocks.
  beforeEach(installMissionPageMocks);
  afterEach(restoreEnv);

  it("flips exactly at the configured window", () => {
    const now = new Date("2026-07-30T12:00:00.000Z");
    const inside = summarizeAerialProcessingJob(
      {
        status: "running",
        last_callback_at: new Date(now.getTime() - 59 * MINUTE).toISOString(),
        created_at: new Date(now.getTime() - 5 * HOUR).toISOString(),
      },
      { now, silenceMinutes: 60 }
    );
    const outside = summarizeAerialProcessingJob(
      {
        status: "running",
        last_callback_at: new Date(now.getTime() - 61 * MINUTE).toISOString(),
        created_at: new Date(now.getTime() - 5 * HOUR).toISOString(),
      },
      { now, silenceMinutes: 60 }
    );

    expect(inside.liveness).toBe("reporting");
    expect(outside.liveness).toBe("silent");
    // Silence is never promoted into a terminal verdict.
    expect(outside.isTerminal).toBe(false);
    expect(outside.failureDetail).toBeNull();
  });

  it("treats an unparseable or missing window as unset rather than as zero", () => {
    // A typo that became a cap of 0 would make every live job read as abandoned.
    expect(resolveAerialProcessingSilenceMinutes(undefined)).toBe(
      DEFAULT_AERIAL_PROCESSING_SILENCE_MINUTES
    );
    expect(resolveAerialProcessingSilenceMinutes("  ")).toBe(
      DEFAULT_AERIAL_PROCESSING_SILENCE_MINUTES
    );
    expect(resolveAerialProcessingSilenceMinutes("0")).toBe(
      DEFAULT_AERIAL_PROCESSING_SILENCE_MINUTES
    );
    expect(resolveAerialProcessingSilenceMinutes("-5")).toBe(
      DEFAULT_AERIAL_PROCESSING_SILENCE_MINUTES
    );
    expect(resolveAerialProcessingSilenceMinutes("not a number")).toBe(
      DEFAULT_AERIAL_PROCESSING_SILENCE_MINUTES
    );
    expect(resolveAerialProcessingSilenceMinutes("15")).toBe(15);
  });

  /**
   * CUSTODY REACHES A PERSON — the half that shipped unreachable.
   *
   * The custody engine fetched artifact bytes, hashed them and stored them in a
   * private bucket, and `loadAerialArtifactCustodyForMission` was written to
   * show that on this page. It had NO CALLER. So the bytes were being taken and
   * no planner could see it had happened — or, worse, see that an orthomosaic's
   * vendor link had lapsed with nothing held behind it. Meanwhile the panel
   * carried a standing sentence saying "OpenPlan records the list, not the
   * files", which the custody work had just made false.
   *
   * These drive the REAL page, so they fail if the loader loses its caller
   * again, if the projection drops a column, or if the note stops tracking the
   * ledger.
   */
  it("asks the database what it holds for this mission", async () => {
    await renderMissionPage();

    expect(fromMock).toHaveBeenCalledWith("aerial_artifact_custody");
    const projection = custodySelectSpy.mock.calls[0]?.[0] as string | undefined;
    expect(projection).toBeDefined();
    // The columns the note is built from. A mocked client returns the fixture
    // whatever was projected, so only the string itself can catch a drop.
    for (const column of ["kind", "state", "byte_size", "source_expires_at"]) {
      expect(projection).toContain(column);
    }
    // `id` is what the download control addresses a held row by — dropped from
    // the projection, every download href would carry "undefined" while this
    // suite's fixtures kept passing. `toContain("id")` would be vacuous here
    // (`processing_job_id` contains it), so the bare column is matched exactly.
    expect(projection).toMatch(/(^|,\s*)id\s*(,|$)/);
  });

  it("says the outputs are only vendor links when nothing has been taken", async () => {
    // The note lives with the output list, so the job has to have reported some.
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({
          status: "succeeded",
          progress: 100,
          artifacts: [
            {
              kind: "orthomosaic",
              downloadUrl: "https://worker.example.com/artifacts/ortho.tif?sig=abc",
              expiresAt: isoAhead(6 * HOUR),
              sizeBytes: 1_200_000,
              contentType: "image/tiff",
            },
          ],
        }),
      ],
      error: null,
    });
    custodyOrderMock.mockResolvedValue({ data: [], error: null });

    const container = await renderMissionPage();

    expect(container.textContent).toMatch(/OpenPlan records the list, not the files/i);
  });

  it("stops saying that once OpenPlan actually holds the bytes", async () => {
    // The note lives with the output list, so the job has to have reported some.
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({
          status: "succeeded",
          progress: 100,
          artifacts: [
            {
              kind: "orthomosaic",
              downloadUrl: "https://worker.example.com/artifacts/ortho.tif?sig=abc",
              expiresAt: isoAhead(6 * HOUR),
              sizeBytes: 1_200_000,
              contentType: "image/tiff",
            },
          ],
        }),
      ],
      error: null,
    });
    custodyOrderMock.mockResolvedValue({
      data: [
        {
          id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          processing_job_id: "job-1",
          kind: "orthomosaic",
          ordinal: 0,
          state: "held",
          storage_bucket: "aerial-artifacts",
          storage_path: `${WORKSPACE_ID}/${MISSION_ID}/job-1/orthomosaic-0`,
          byte_size: 5_242_880,
          checksum_sha256: "a".repeat(64),
          source_expires_at: "2099-01-01T00:00:00.000Z",
          failure_code: null,
          attempt_count: 1,
          held_at: "2026-07-30T00:00:00.000Z",
        },
      ],
      error: null,
    });

    const container = await renderMissionPage();

    // The old blanket sentence is now false for this job and must not appear.
    expect(container.textContent).not.toMatch(/OpenPlan records the list, not the files/i);
  });

  it("does not report an unreadable custody ledger as nothing held", async () => {
    // The note lives with the output list, so the job has to have reported some.
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({
          status: "succeeded",
          progress: 100,
          artifacts: [
            {
              kind: "orthomosaic",
              downloadUrl: "https://worker.example.com/artifacts/ortho.tif?sig=abc",
              expiresAt: isoAhead(6 * HOUR),
              sizeBytes: 1_200_000,
              contentType: "image/tiff",
            },
          ],
        }),
      ],
      error: null,
    });
    custodyOrderMock.mockResolvedValue({ data: null, error: { message: "connection reset" } });

    const container = await renderMissionPage();

    // "Nothing is held" and "we could not find out" send an operator to
    // different places, and only one is a statement about this mission.
    expect(container.textContent).toMatch(/could not read its own record/i);
    expect(container.textContent).not.toMatch(/OpenPlan records the list, not the files/i);
  });

  /**
   * CUSTODY STOPS BEING WRITE-ONLY. The bytes have been sha256-verified in the
   * private bucket since custody shipped, and until this control existed NO
   * surface could hand them back — the panel's only download affordance pointed
   * at `entry.downloadUrl`, which `redactArtifactDescriptors` had made
   * permanently null. These assert the read half: a held artifact gets a
   * download control through the authed route, a not-held one never does, and
   * the dead vendor-link branch is gone even when a legacy row still carries a
   * live worker URL.
   */
  it("renders a download control per held artifact, addressed by its own job and custody row", async () => {
    // TWO jobs, each holding one artifact under a DIFFERENT custody id. One
    // fixture cannot tell "threads the binding" from "hardcodes its value"
    // (see a-wiring-test-must-vary-the-binding): with two, a control that
    // hardcodes either id renders a wrong href for the other and fails below.
    const custodyIdA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const custodyIdB = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const vendorArtifacts = [
      {
        kind: "orthomosaic",
        // A legacy row that still carries a live worker URL: the panel must
        // not render it as a link — it is a bearer credential, and the branch
        // that did so was dead for redacted rows anyway.
        downloadUrl: "https://worker.example.com/artifacts/ortho.tif?sig=abc",
        expiresAt: isoAhead(6 * HOUR),
        sizeBytes: 1_200_000,
        contentType: "image/tiff",
      },
    ];
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({ status: "succeeded", progress: 100, artifacts: vendorArtifacts }),
        jobRow({
          id: "job-2",
          request_id: "req-0002",
          status: "succeeded",
          progress: 100,
          artifacts: vendorArtifacts,
        }),
      ],
      error: null,
    });
    const heldRow = (id: string, processingJobId: string) => ({
      id,
      processing_job_id: processingJobId,
      kind: "orthomosaic",
      ordinal: 0,
      state: "held",
      storage_bucket: "aerial-artifacts",
      storage_path: `${WORKSPACE_ID}/${MISSION_ID}/${processingJobId}/orthomosaic.tif`,
      byte_size: 5_242_880,
      checksum_sha256: "a".repeat(64),
      source_expires_at: "2099-01-01T00:00:00.000Z",
      failure_code: null,
      failure_detail: null,
      attempt_count: 1,
      held_at: "2026-07-30T00:00:00.000Z",
    });
    custodyOrderMock.mockResolvedValue({
      data: [heldRow(custodyIdA, "job-1"), heldRow(custodyIdB, "job-2")],
      error: null,
    });

    const container = await renderMissionPage();

    // Each control goes through the authed custody route, bound to ITS job and
    // ITS custody row.
    const linkA = container.querySelector(
      `a[href="/api/aerial/processing-jobs/job-1/artifacts/${custodyIdA}/download"]`
    );
    const linkB = container.querySelector(
      `a[href="/api/aerial/processing-jobs/job-2/artifacts/${custodyIdB}/download"]`
    );
    expect(linkA).not.toBeNull();
    expect(linkB).not.toBeNull();
    expect(linkA?.textContent).toMatch(/download/i);
    // And no cross-wired pairing exists.
    expect(
      container.querySelector(
        `a[href="/api/aerial/processing-jobs/job-1/artifacts/${custodyIdB}/download"]`
      )
    ).toBeNull();
    // What the planner is downloading: kind, stored size, checksum prefix.
    expect(container.textContent).toContain("5.0 MB");
    expect(container.textContent).toContain(`SHA-256 ${"a".repeat(12)}`);
    // The dead vendor-link branch is gone, and the credential is not on screen.
    expect(container.textContent).not.toMatch(/download from the processing worker/i);
    expect(container.innerHTML).not.toContain("sig=abc");
  });

  it("renders no download control for an artifact that is not held", async () => {
    const custodyId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    jobsLimitMock.mockResolvedValue({
      data: [
        jobRow({
          status: "succeeded",
          progress: 100,
          artifacts: [
            {
              kind: "orthomosaic",
              downloadUrl: "https://worker.example.com/artifacts/ortho.tif?sig=abc",
              expiresAt: isoAhead(6 * HOUR),
              sizeBytes: 1_200_000,
              contentType: "image/tiff",
            },
          ],
        }),
      ],
      error: null,
    });
    custodyOrderMock.mockResolvedValue({
      data: [
        {
          id: custodyId,
          processing_job_id: "job-1",
          kind: "orthomosaic",
          ordinal: 0,
          state: "failed",
          storage_bucket: null,
          storage_path: null,
          byte_size: null,
          checksum_sha256: null,
          source_expires_at: isoAhead(6 * HOUR),
          failure_code: "http_error",
          failure_detail:
            "The orthomosaic could not be taken into OpenPlan's custody: worker.example.com answered HTTP 504 instead of the file.",
          attempt_count: 1,
          held_at: null,
        },
      ],
      error: null,
    });

    const container = await renderMissionPage();

    // Nothing offers bytes that are not there — not the custody route, and not
    // the worker's credential.
    expect(container.querySelector('a[href*="/artifacts/"]')).toBeNull();
    expect(container.textContent).not.toMatch(/download from the processing worker/i);
  });

});

/**
 * THE MISSION PAGE IS A RECORD WITH TABS, AND IT OPENS ON THE MAP. The map used
 * to be the fourth of six stacked sections, in a 420px box. A failed read behind
 * a tab is named on the tab, because the panel that would say so may be closed.
 */
describe("the mission page opens on its map", () => {
  beforeEach(installMissionPageMocks);
  afterEach(restoreEnv);

  async function renderDefault() {
    const { container } = render(
      await AerialMissionDetailPage({ params: Promise.resolve({ missionId: MISSION_ID }) })
    );
    return container;
  }

  it("shows the Map tab, with the mission map in it, when no tab is asked for", async () => {
    const container = await renderDefault();

    const mapPanel = container.querySelector('[data-page-tab-panel="map"][data-page-tab-panel-state="open"]');
    expect(mapPanel).not.toBeNull();
    expect(within(mapPanel as HTMLElement).getByTestId("aerial-mission-map")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Flight plan/ })).toHaveAttribute(
      "href",
      expect.stringContaining("tab=plan")
    );
  });

  it("marks the Evidence and Map tabs when the package read fails", async () => {
    packagesOrderMock.mockResolvedValue({ data: null, error: { message: "permission denied" } });

    await renderDefault();

    expect(screen.getByTestId("page-tab-unreadable-evidence")).toBeInTheDocument();
    expect(screen.getByTestId("page-tab-unreadable-map")).toBeInTheDocument();
    expect(screen.queryByTestId("page-tab-unreadable-processing")).toBeNull();
    // The Map tab can be marked for its preview alone (this file does not set
    // up the signing client), so the lane is checked by name under Map.
    expect(screen.getByTestId("page-tabs-unreadable-notice").textContent).toMatch(/Map: [^;]*evidence packages/);
  });

  it("marks the Processing tab when the job read fails", async () => {
    jobsLimitMock.mockResolvedValue({ data: null, error: { message: "permission denied" } });

    await renderDefault();

    expect(screen.getByTestId("page-tab-unreadable-processing")).toBeInTheDocument();
    expect(screen.getByTestId("page-tabs-unreadable-notice")).toHaveTextContent("Processing: processing jobs");
  });
});

describe("working on a mission from its own page", () => {
  beforeEach(installMissionPageMocks);
  afterEach(restoreEnv);

  it("lets a member change the status, fix the details and log a package for this mission", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ packageId: "package-1" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await renderMissionPage("evidence");
      expect(screen.getByLabelText("Update mission status")).toHaveValue("active");
      expect(screen.getByRole("button", { name: "Edit details" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Log a package" }));
      fireEvent.change(screen.getByLabelText("Package name"), { target: { value: "Field photos" } });
      fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
      fireEvent.click(screen.getByRole("button", { name: "Log the package" }));
      expect(await screen.findByText("Evidence package logged.")).toBeInTheDocument();
      const [url, init] = fetchMock.mock.calls.at(-1)!;
      expect(url).toBe("/api/aerial/evidence-packages");
      expect(JSON.parse(String(init?.body))).toMatchObject({ missionId: MISSION_ID, title: "Field photos" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows a viewer the status and none of the controls", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({ membership: { workspace_id: WORKSPACE_ID, role: "viewer" } });
    const container = await renderMissionPage("evidence");
    expect(container.querySelector("header")).toHaveTextContent("Active");
    expect(screen.queryByLabelText("Update mission status")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit details" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Log a package" })).toBeNull();
  });
});

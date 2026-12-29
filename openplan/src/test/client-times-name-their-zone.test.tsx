import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { ProjectPortfolioImporter } from "@/components/projects/project-portfolio-importer";
import { RecordStamp, useRecordDay, WorkspaceTimeZoneProvider } from "@/components/workspaces/workspace-time-zone-context";

/**
 * A client component is drawn twice: by the server, whose clock is UTC, and by
 * the reader's browser. A bare `toLocaleString("en-US")` gives two answers, so
 * React rejects the page (error 418), and neither answer names its zone.
 */
const SRC = path.join(process.cwd(), "src");
const tsxUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? (entry.name === "test" ? [] : tsxUnder(full)) : /\.tsx?$/.test(entry.name) ? [full] : [];
  });
/** A saved time printed straight from `new Date(...)` with no `timeZone`. */
const BARE_CLOCK = /new Date\((?:[^()]|\([^()]*\))+\)\.toLocale(?:Date|Time)?String\((?:[^()]|\([^()]*\))*\)/g;
const bareClocks = (source: string) => (source.match(BARE_CLOCK) ?? []).filter((call) => !call.includes("timeZone"));

afterEach(cleanup);

describe("times in client components", () => {
  it("prints a recent import in the workspace's zone, the same on the server and in the browser", () => {
    const page = (
      <WorkspaceTimeZoneProvider timeZone="America/Los_Angeles">
        <ProjectPortfolioImporter
          workspaceId="11111111-1111-4111-8111-111111111111"
          historyReadFailed={false}
          recentImports={[{
            id: "import-1", sourceTitle: "Project list", sourceFilename: "projects.csv",
            rowCount: 3, createdCount: 3, skippedCount: 0, conflictedCount: 0, invalidCount: 0, previouslyCreatedCount: 0,
            importedAt: "2026-12-29T08:21:00.000+00:00",
          }]}
        />
      </WorkspaceTimeZoneProvider>
    );
    expect(renderToString(page).replace(/<!-- -->/g, "")).toMatch(/Dec 29, 2026, 12:21\sAM PST/);
    render(page);
    // Nothing follows the row count: a file checksum is not for a planner to read.
    expect(screen.getByText(/Dec 29, 2026, 12:21\sAM PST/).textContent).toMatch(/ 3 rows$/);
  });

  it("says UTC when no workspace zone is known, and places a day on the workspace's calendar", () => {
    const Day = () => <span>{useRecordDay()("2026-12-29T03:00:00Z")}</span>;
    render(<><p><RecordStamp value="2026-12-29T08:21:00Z" /></p>
      <WorkspaceTimeZoneProvider timeZone="America/Los_Angeles"><Day /></WorkspaceTimeZoneProvider></>);
    expect(screen.getByText(/Dec 29, 2026, 8:21\sAM UTC/)).toBeInTheDocument();
    expect(screen.getByText("Dec 28, 2026")).toBeInTheDocument();
  });

  it("leaves no client component printing a saved time by the clock of whatever drew it", () => {
    expect(bareClocks('new Date(row.created_at).toLocaleString("en-US")')).toHaveLength(1);
    expect(bareClocks('new Date(row.created_at).toLocaleString("en-US", { timeZone })')).toHaveLength(0);
    const offenders = ["app", "components"].flatMap((root) => tsxUnder(path.join(SRC, root)))
      .filter((file) => /^\s*["']use client["']/.test(readFileSync(file, "utf8")))
      .flatMap((file) => bareClocks(readFileSync(file, "utf8")).map((call) => `${path.relative(SRC, file).replaceAll("\\", "/")}: ${call}`));
    // The assistant's own clock: a time the browser took a moment ago, never drawn by the server.
    expect(offenders).toEqual(['components/assistant/app-copilot-panel.tsx: new Date(timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })']);
  });
});

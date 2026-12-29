import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RecordedAt } from "@/components/invoicing/contracts/fields";

/**
 * Walk defects 260 and 263 in the contract screens: seven lists printed a
 * record's stored `created_at` as it came from the database
 * ("2026-12-24T22:53:53.123+00:00"), on no clock a planner uses and beside
 * dates that are on the workspace's.
 *
 * Blind category: the source check sees a timestamp printed as JSX text. A
 * time formatted another way without a zone is not caught here.
 */
describe("a retained contract timestamp", () => {
  it("reads on the workspace clock with the zone named, and on UTC without one", () => {
    const { rerender } = render(<RecordedAt value="2026-12-25T03:30:00+00:00" timeZone="America/Chicago" />);
    expect(screen.getByText("December 24, 2026 at 21:30 (America/Chicago)")).toHaveAttribute("datetime", "2026-12-25T03:30:00+00:00");
    rerender(<RecordedAt value="2026-12-25T03:30:00+00:00" />);
    expect(screen.getByText("December 25, 2026 at 03:30 (UTC)")).toBeInTheDocument();
    // A value that cannot be read is shown as stored, not replaced by a guess.
    rerender(<RecordedAt value="not a time" timeZone="America/Chicago" />);
    expect(screen.getByText("not a time")).toBeInTheDocument();
  });

  it("is never printed as stored on a contract screen", () => {
    const folder = join(process.cwd(), "src/components/invoicing/contracts");
    const raw = readdirSync(folder)
      .filter((file) => file.endsWith(".tsx"))
      .flatMap((file) => (readFileSync(join(folder, file), "utf8").match(/[>,.;:]\s*\{\w+\.(?:created|updated)_at\}/g) ?? []).map((found) => `${file}: ${found}`));
    expect(raw).toEqual([]);
  });
});

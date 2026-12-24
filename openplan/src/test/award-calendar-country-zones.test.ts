import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { singleTimeZoneForCountry } from "@/lib/time/workspace-calendar";
import { validTimeZone } from "@/lib/work/deadlines";

// PostgreSQL has IANA zone names but no CLDR region list. If the runtime's
// calendar changes, compare its new data and add a forward migration. Keep the
// old migration intact. The live suite checks actual zone selection and dates.
it("matches the award calendar fallback to the application for every two-letter region", () => {
  const sql = readFileSync("supabase/migrations/20261215000300_award_workspace_payment_dates.sql", "utf8");
  const map = sql.match(/country_zones constant jsonb := '([^']+)'/);
  expect(map).toBeTruthy();
  const zones = JSON.parse(map![1]) as Record<string, string>;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const expected: Record<string, string> = {};
  for (const first of alphabet) {
    for (const second of alphabet) {
      const code = first + second;
      const name = singleTimeZoneForCountry(code);
      if (name) expected[code] = name;
    }
  }
  expect(expected.JP).toBe("Asia/Tokyo");
  expect(expected.US).toBeUndefined();
  const normalized = Object.fromEntries(Object.entries(zones).map(([code, zone]) => [code, validTimeZone(zone)]));
  expect(Object.keys(normalized).sort()).toEqual(Object.keys(expected).sort());
  for (const [code, zone] of Object.entries(expected)) {
    expect(normalized[code], `Calendar mismatch for ${code}. Expected ${zone}.`).toBe(zone);
  }
});

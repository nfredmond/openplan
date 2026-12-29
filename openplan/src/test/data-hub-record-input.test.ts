import { describe, expect, it } from "vitest";
import {
  isHttpAddress,
  isRecordedMoment,
  isWebAddress,
  mapLayerProblem,
  runOrderProblem,
  webAddressProblem,
  wholeCountProblem,
  RUN_ORDER_PROBLEM,
  WEB_ADDRESS_PROBLEM,
} from "@/lib/data-sources/record-input";

describe("Data hub record input rules", () => {
  it("accepts a full web address and refuses free text", () => {
    expect(isWebAddress("https://api.census.gov/data/2023/acs/acs5")).toBe(true);
    expect(isWebAddress("  http://example.org  ")).toBe(true);
    expect(isWebAddress("ftp://ftp.example.org/gtfs.zip")).toBe(true);
    expect(isWebAddress("not a link")).toBe(false);
    expect(isWebAddress("example.org/data")).toBe(false);
    expect(isWebAddress("javascript:alert(1)")).toBe(false);
    expect(isWebAddress("https://")).toBe(false);
  });

  it("lets a feed be downloaded from http or https only", () => {
    expect(isHttpAddress("https://example.org/gtfs.zip")).toBe(true);
    expect(isHttpAddress("ftp://example.org/gtfs.zip")).toBe(false);
    expect(isHttpAddress("not a link")).toBe(false);
  });

  it("leaves a blank address alone, because the field is optional", () => {
    expect(webAddressProblem("")).toBeNull();
    expect(webAddressProblem("   ")).toBeNull();
    expect(webAddressProblem(undefined)).toBeNull();
    expect(webAddressProblem("not a link")).toBe(WEB_ADDRESS_PROBLEM);
  });

  it("names the count that is not a whole number of zero or more", () => {
    expect(wholeCountProblem("", "Row count")).toBeNull();
    expect(wholeCountProblem("0", "Row count")).toBeNull();
    expect(wholeCountProblem("1842", "Row count")).toBeNull();
    expect(wholeCountProblem("-5", "Row count")).toBe("Row count must be a whole number, zero or more.");
    expect(wholeCountProblem("1.5", "Rows written")).toBe("Rows written must be a whole number, zero or more.");
    expect(wholeCountProblem("1e3", "Row count")).not.toBeNull();
  });

  it("refuses a count the database column cannot hold, and says it is too large", () => {
    expect(wholeCountProblem("2147483647", "Row count")).toBeNull();
    expect(wholeCountProblem("2147483648", "Row count")).toBe("Row count is too large. Use 2,147,483,647 or less.");
    expect(wholeCountProblem("9".repeat(30), "Rows written")).toBe(
      "Rows written is too large. Use 2,147,483,647 or less."
    );
  });

  it("refuses a run that finished before it started, and nothing else", () => {
    expect(runOrderProblem("2026-12-20T16:00:00.000Z", "2026-12-10T16:00:00.000Z")).toBe(RUN_ORDER_PROBLEM);
    expect(runOrderProblem("2026-12-10T16:00:00.000Z", "2026-12-20T16:00:00.000Z")).toBeNull();
    // The same moment is a run too short to time, not a mistake.
    expect(runOrderProblem("2026-12-10T16:00:00.000Z", "2026-12-10T16:00:00.000Z")).toBeNull();
    // The same moment written with two offsets is compared as a moment.
    expect(runOrderProblem("2026-12-10T10:00:00-06:00", "2026-12-10T16:00:00Z")).toBeNull();
    expect(runOrderProblem("2026-12-10T16:00:00.000Z", null)).toBeNull();
    expect(runOrderProblem(undefined, "2026-12-10T16:00:00.000Z")).toBeNull();
  });

  it("reads a day or a time with its offset, and refuses a time with none", () => {
    expect(isRecordedMoment("2026-12-10")).toBe(true);
    expect(isRecordedMoment("2026-12-10T16:00:00.000Z")).toBe(true);
    expect(isRecordedMoment("2026-12-10T10:00:00-06:00")).toBe(true);
    expect(isRecordedMoment("2026-12-10T10:00")).toBe(false);
    expect(isRecordedMoment("last Tuesday")).toBe(false);
    expect(isRecordedMoment("2026-13-45")).toBe(false);
  });

  it("matches a map layer to its geographic level and asks for a color variable", () => {
    expect(mapLayerProblem({ geometryAttachment: "none", geographyScope: "corridor", thematicMetricKey: "" })).toBeNull();
    expect(
      mapLayerProblem({ geometryAttachment: "analysis_tracts", geographyScope: "corridor", thematicMetricKey: "pctMinority" })
    ).toEqual({ field: "geometryAttachment", message: "Census tracts need the geographic level Tract." });
    expect(
      mapLayerProblem({ geometryAttachment: "analysis_corridor", geographyScope: "route", thematicMetricKey: "" })
    ).toEqual({ field: "thematicMetricKey", message: "Choose a map color variable for this map layer." });
    expect(
      mapLayerProblem({ geometryAttachment: "analysis_crash_points", geographyScope: "point", thematicMetricKey: "fatalCount" })
    ).toBeNull();
    expect(
      mapLayerProblem({ geometryAttachment: "analysis_crash_points", geographyScope: "tract", thematicMetricKey: "fatalCount" })
    ).toMatchObject({ field: "geometryAttachment" });
  });
});

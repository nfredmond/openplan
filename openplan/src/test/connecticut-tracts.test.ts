import { describe, expect, it } from "vitest";

import crosswalk from "@/lib/geographies/connecticut-tract-crosswalk.json";
import { tractIdIn2020, tractIdInAcs } from "@/lib/geographies/connecticut-tracts";

describe("Connecticut tracts under their planning region and 2020 county ids", () => {
  it("pairs a Hartford tract both ways, as TIGERweb's 2020 and ACS 2023 layers name it", () => {
    // Read from both layers at 41.7658, -72.6734 on 2026-12-28.
    expect(tractIdIn2020("09110502100")).toBe("09003502100");
    expect(tractIdInAcs("09003502100")).toBe("09110502100");
    expect(tractIdIn2020("091105021001")).toBe("090035021001");
    expect(tractIdInAcs("090035021001036")).toBe("091105021001036");
  });

  it("leaves every other place alone, and the offshore water the regions redrew", () => {
    for (const id of ["39049004002", "72127000600", "09120990000", "09001990000", "09"]) {
      expect(tractIdIn2020(id)).toBe(id);
      expect(tractIdInAcs(id)).toBe(id);
    }
  });

  it("holds every land tract once and names the Census files it came from", () => {
    const tracts = Object.values(crosswalk.tracts2020ByRegion).flat();
    expect(tracts).toHaveLength(881);
    expect(new Set(tracts).size).toBe(881);
    expect(Object.keys(crosswalk.tracts2020ByRegion)).toEqual(["110", "120", "130", "140", "150", "160", "170", "180", "190"]);
    expect(crosswalk.source).toContain("acs22_cousub22_blkgrp20_st09.txt");
    expect(crosswalk.sourceUrl).toBe("https://www2.census.gov/geo/docs/maps-data/data/rel2022/");
  });
});

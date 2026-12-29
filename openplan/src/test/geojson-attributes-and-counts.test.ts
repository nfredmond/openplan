import { describe, expect, it } from "vitest";
import { importSpatialFile } from "@/lib/geo/spatial-file-import";
import { counted } from "@/lib/text/words";

const shape = { type: "Feature", geometry: { type: "Point", coordinates: [10, 45] }, properties: { name: "SYNTHETIC site", lanes: 2, open: null } };
const read = (root: unknown) => {
  const result = importSpatialFile({ filename: "site.geojson", bytes: new TextEncoder().encode(JSON.stringify(root)), featureCap: null },
    () => { throw new Error("a GeoJSON file is not compressed"); });
  if (!result.ok) throw new Error(result.message);
  return result;
};

describe("attributes a GeoJSON file carries on its shapes", () => {
  it("reads one Feature the same way as a collection of one", () => {
    const one = read(shape);
    expect(one).toEqual(read({ type: "FeatureCollection", features: [shape] }));
    expect(one.attributeFields).toEqual([{ name: "name", type: "text" }, { name: "lanes", type: "number" }, { name: "open", type: "text" }]);
    expect(counted(one.featureCount, "shape")).toBe("1 shape");
  });

  it("lists every column in any shape, and calls a mixed column text", () => {
    const second = { ...shape, properties: { lanes: "two", open: true, owner: "SYNTHETIC owner" } };
    expect(read({ type: "FeatureCollection", features: [shape, second] }).attributeFields).toEqual([
      { name: "name", type: "text" }, { name: "lanes", type: "text" }, { name: "open", type: "boolean" }, { name: "owner", type: "text" }]);
  });

  it("still reports none when the shapes carry none", () => {
    expect(read(shape.geometry).attributeFields).toEqual([]);
  });
});

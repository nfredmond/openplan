/** A file reader that does not arrive is not reported as a bad file. */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectEstimatedCostEditor } from "@/components/projects/project-estimated-cost-editor";
import { ProjectShapeFileInput } from "@/components/projects/project-shape-file-input";
import { readCorridorBoundaryFile } from "@/components/corridor/CorridorUpload";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/geo/spatial-file-import", () => {
  throw new Error("Failed to load chunk 42");
});
vi.mock("csv-parse/browser/esm/sync", () => {
  throw new Error("Failed to load chunk 42");
});

const NEXT_STEP = "Check your connection, reload the page and try again.";

describe("a file reader that does not load", () => {
  it("says so where a project line is uploaded", async () => {
    const onShape = vi.fn();
    render(<ProjectShapeFileInput wants="line" label="Upload a line" hint="GeoJSON" onShape={onShape} />);
    fireEvent.change(screen.getByLabelText(/upload a line/i), { target: { files: [new File(["{}"], "line.geojson")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(`The file reader did not load. ${NEXT_STEP}`);
    expect(onShape).not.toHaveBeenCalled();
  });

  it("says so where a study boundary is uploaded", async () => {
    expect(await readCorridorBoundaryFile("area.geojson", new Uint8Array([123, 125]))).toEqual({
      ok: false,
      message: `The file reader did not load. ${NEXT_STEP}`,
    });
  });

  it("says so where a cost CSV is uploaded, and stores nothing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(
      <ProjectEstimatedCostEditor
        project={{ id: "p", workspace_id: "w", estimated_cost_amount: null, estimated_cost_currency: null, estimated_cost_basis_year: null, estimated_cost_source_document_id: null }}
        canWrite
        documents={[]}
        estimateSource={{ status: "unlinked", entry: null }}
      />
    );
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(["name,cost\nA,1"], "costs.csv")] } });
    expect(await screen.findByText(`The CSV reader did not load. ${NEXT_STEP}`)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

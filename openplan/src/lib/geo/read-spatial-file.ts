import type { SpatialFileImportInput, SpatialFileImportResult } from "@/lib/geo/spatial-file-import";
import { CODE_DID_NOT_LOAD_NEXT_STEP } from "@/lib/ui/code-did-not-load";

/**
 * Reads a map file a planner chose. The reader is fetched on that first use, so
 * a page with an upload button does not download it to open. A reader that does
 * not arrive says so, and does not blame the file.
 */
export async function readSpatialFile(input: SpatialFileImportInput): Promise<SpatialFileImportResult | { ok: false; message: string }> {
  const reader = await import("@/lib/geo/spatial-file-import").catch(() => null);
  if (!reader) return { ok: false, message: `The file reader did not load. ${CODE_DID_NOT_LOAD_NEXT_STEP}` };
  return reader.importSpatialFileAsync(input);
}

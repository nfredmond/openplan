import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AerialImageryPanel } from "@/components/aerial/aerial-imagery-panel";
import { AERIAL_PHOTO_EXTENSIONS, AERIAL_PHOTO_FILES, isProcessablePhotoName } from "@/lib/aerial/imagery";

/** The processing worker chooses photos by name, so the app must offer, name and accept the same list. */

const row = (id: string, original_filename: string) => ({
  id, original_filename, byte_size: 1000, gps_lat: null, gps_lon: null, captured_at: null, camera_make: null, camera_model: null,
});

async function show(names: string[], canWrite = true) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ imagery: names.map((name, index) => row(String(index), name)) })));
  const view = render(<AerialImageryPanel missionId="m" canWrite={canWrite} />);
  await screen.findByText(names[0] ?? "No mission photos");
  return view;
}

afterEach(() => vi.unstubAllGlobals());

describe("photo files the worker reads", () => {
  it("keeps the app's list equal to the worker's", () => {
    const source = readFileSync(path.join(process.cwd(), "..", "workers", "odm_worker", "intake.py"), "utf8");
    const set = source.match(/^IMAGE_EXTENSIONS = \{(.*)\}$/m)?.[1] ?? "";
    expect([...set.matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort()).toEqual([...AERIAL_PHOTO_EXTENSIONS].sort());
    expect(AERIAL_PHOTO_FILES).toBe(".jpg, .jpeg, .png, .tif or .tiff");
  });

  it("reads the last extension of the base name, in any case", () => {
    for (const name of ["DJI_0001.JPG", "a.b.Tiff", "folder\\x.png"]) expect(isProcessablePhotoName(name)).toBe(true);
    for (const name of ["a.jpg.dng", "a.DNG", ".jpg", ".hidden.jpg", " .hidden.jpg", "..jpg", "jpg", "a.jpg/b", ""]) expect(isProcessablePhotoName(name)).toBe(false);
  });

  it("offers only those files, and says which they are", async () => {
    const { container } = await show([]);
    expect(container.querySelector("input[type=file]")).toHaveAttribute("accept", ".jpg,.jpeg,.png,.tif,.tiff");
    expect(screen.getByText(`Upload the mission's ${AERIAL_PHOTO_FILES} photos.`)).toBeInTheDocument();
    expect(screen.queryByText(/cannot be processed/i)).toBeNull();
  });

  it("marks stored photos processing cannot use and says what to do", async () => {
    const view = await show(["a.jpg", "b.dng"]);
    expect(screen.getByText("1 photo cannot be processed")).toBeInTheDocument();
    expect(screen.getByText(/Upload a JPEG or TIFF copy/)).toBeInTheDocument();
    expect(screen.getByText("b.dng").closest("li")).toHaveTextContent("Cannot be processed");
    expect(screen.getByText("a.jpg").closest("li")).not.toHaveTextContent("Cannot be processed");
    view.unmount();
    await show(["b.dng"], false);
    expect(screen.queryByText(/Upload a JPEG or TIFF copy/)).toBeNull();
  });
});

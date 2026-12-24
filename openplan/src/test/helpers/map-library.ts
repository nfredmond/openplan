import { act } from "@testing-library/react";
import { vi } from "vitest";

/**
 * Wait for the map library a component asked for. `startMap` fetches it when
 * the first map starts, so a map exists one import after the render. Call this
 * before reading the map, and before asserting that no map was built.
 */
export async function mapLibraryLoaded(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

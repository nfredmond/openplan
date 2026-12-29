"use client";

import { useState, useSyncExternalStore } from "react";
import { useCartographicMapReading } from "./cartographic-context";

const narrowDock = () => window.matchMedia?.("(max-width: 1100px)");

function subscribe(onChange: () => void) {
  const query = narrowDock();
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

/** Narrow panels start closed on each visit. Desktop keeps its own legend preference. */
export function useNarrowMapPanel() {
  const narrow = useSyncExternalStore(subscribe, () => narrowDock()?.matches ?? false, () => false);
  const { mapReading } = useCartographicMapReading();
  const [open, setOpen] = useState(false);
  const available = narrow && mapReading;
  if (!available && open) setOpen(false);
  return { narrow, available, open, toggle: () => setOpen((value) => !value) };
}

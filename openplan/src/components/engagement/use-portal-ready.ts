"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

// The server and first hydration pass must agree. A client-only render can respond immediately.
export function usePortalReady() {
  return useSyncExternalStore(subscribe, () => true, () => false);
}

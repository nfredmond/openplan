"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Aerial imagery",
  backHref: "/aerial",
  backLabel: "Back to Aerial imagery",
  logTag: "aerial-error",
});

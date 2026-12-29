"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Maps",
  backHref: "/maps",
  backLabel: "Back to Maps",
  logTag: "maps-error",
});

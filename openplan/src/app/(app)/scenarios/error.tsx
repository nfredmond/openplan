"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Scenarios",
  backHref: "/scenarios",
  backLabel: "Back to Scenarios",
  logTag: "scenarios-error",
});

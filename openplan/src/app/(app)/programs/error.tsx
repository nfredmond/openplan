"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Programming cycles",
  backHref: "/programs",
  backLabel: "Back to Programming cycles",
  logTag: "programs-error",
});

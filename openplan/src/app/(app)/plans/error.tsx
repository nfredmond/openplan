"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Plans",
  backHref: "/plans",
  backLabel: "Back to Plans",
  logTag: "plans-error",
});

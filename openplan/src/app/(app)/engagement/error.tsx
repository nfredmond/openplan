"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Engagement",
  backHref: "/engagement",
  backLabel: "Back to Engagement",
  logTag: "engagement-error",
});

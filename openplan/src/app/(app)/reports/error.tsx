"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Reports",
  backHref: "/reports",
  backLabel: "Back to Reports",
  logTag: "reports-error",
});

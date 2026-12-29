"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Grants",
  backHref: "/grants",
  backLabel: "Back to Grants",
  logTag: "grants-error",
});

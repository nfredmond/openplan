"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Models",
  backHref: "/models",
  backLabel: "Back to Models",
  logTag: "models-error",
});

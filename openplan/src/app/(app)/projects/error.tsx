"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Projects",
  backHref: "/projects",
  backLabel: "Back to Projects",
  logTag: "projects-error",
});

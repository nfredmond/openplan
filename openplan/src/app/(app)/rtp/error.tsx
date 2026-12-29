"use client";

import { moduleErrorBoundary } from "@/components/ui/module-error";

export default moduleErrorBoundary({
  moduleName: "Regional plan (RTP)",
  backHref: "/rtp",
  backLabel: "Back to Regional plan (RTP)",
  logTag: "rtp-error",
});

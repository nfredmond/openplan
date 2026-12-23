"use client";

import { ModuleError } from "@/components/ui/module-error";

export default function AerialError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ModuleError
      error={error}
      reset={reset}
      moduleName="Aerial imagery"
      backHref="/aerial"
      backLabel="Back to Aerial imagery"
      logTag="aerial-error"
    />
  );
}

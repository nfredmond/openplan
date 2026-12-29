"use client";

import { useEffect, useState, type ComponentType } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/state-block";

/**
 * A component whose code is fetched the first time it shows, for a large part
 * of a page that most visits never open.
 *
 * The fetch starts in an effect, so a part inside a closed `PageTabPanel` waits
 * until its tab opens. Code that does not arrive (a lost connection, or a new
 * release that replaced the file) says so here and leaves the rest of the page
 * standing, where `next/dynamic` would hand the whole page to its error screen.
 */
export function loadOnUse<Props extends object>(
  /** What the reader calls this part, in sentence case. */
  name: string,
  load: () => Promise<ComponentType<Props>>,
): ComponentType<Props> {
  let loaded: ComponentType<Props> | null = null;

  return function LoadOnUse(props: Props) {
    const [Part, setPart] = useState<ComponentType<Props> | null>(() => loaded);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
      let current = true;
      load().then(
        (component) => {
          loaded = component;
          if (current) setPart(() => component);
        },
        () => {
          if (current) setFailed(true);
        },
      );
      return () => {
        current = false;
      };
    }, [attempt]);

    if (Part) return <Part {...props} />;
    if (!failed) return <LoadingState compact label="Loading" />;
    return (
      <ErrorState
        compact
        title={`${name} did not load`}
        description="Check your connection and try again. If it still does not load, reload the page."
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setFailed(false);
              setAttempt((count) => count + 1);
            }}
          >
            Try again
          </Button>
        }
      />
    );
  };
}

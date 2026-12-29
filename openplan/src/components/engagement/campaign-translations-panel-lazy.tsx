"use client";

import { useCallback, useEffect, useRef, useState, type ComponentProps, type ComponentType } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/state-block";
import type { CampaignTranslationsPanel } from "./campaign-translations-panel";

type PanelProps = ComponentProps<typeof CampaignTranslationsPanel>;

/*
  THE PAGE SHIPS WITHOUT THE TRANSLATIONS PANEL'S CODE.

  The panel measures each language against the public page's own wording, so it
  carries that wording in every language: about a third of the campaign page's
  code, for a panel inside a closed group on one tab. Its code is fetched when
  that group is first opened (or at once where no closed group holds it). Once
  shown it stays mounted, so closing the group or changing tabs keeps what the
  planner typed.

  Until then this stands in under the panel's own anchor, so a link to
  `#translation-language-choice` still finds something in the closed group,
  which opens for it and so fetches the panel.
*/
export function CampaignTranslationsPanelLazy(props: PanelProps) {
  const holder = useRef<HTMLDivElement>(null);
  const [Panel, setPanel] = useState<ComponentType<PanelProps> | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    import("./campaign-translations-panel").then(
      (module) => setPanel(() => module.CampaignTranslationsPanel),
      () => setFailed(true)
    );
  }, []);

  useEffect(() => {
    const group = holder.current?.closest("details");
    if (!group || group.open) {
      load();
      return;
    }
    const loadWhenOpened = () => {
      if (group.open) load();
    };
    group.addEventListener("toggle", loadWhenOpened);
    return () => group.removeEventListener("toggle", loadWhenOpened);
  }, [load]);

  if (Panel) return <Panel {...props} />;

  return (
    <div ref={holder} id="translation-language-choice" className="scroll-mt-24">
      {failed ? (
        <ErrorState
          title="Translations did not load"
          description="Check your connection."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setFailed(false);
                load();
              }}
            >
              Try again
            </Button>
          }
          compact
        />
      ) : (
        <LoadingState label="Loading translations" compact />
      )}
    </div>
  );
}

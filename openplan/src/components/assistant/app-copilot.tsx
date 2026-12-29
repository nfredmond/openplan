"use client";

import { useState, type ComponentType } from "react";
import { Loader2, RotateCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AppCopilotPanelProps } from "./app-copilot-panel";

/*
  THE BUTTON SHIPS WITH EVERY PAGE. THE DRAWER DOES NOT.

  The shell mounts this on every signed-in page. It used to be the whole
  drawer: its code, a markdown library and a validation library came down with
  each page, and a request for the page's summary went out on every page
  change, for a drawer most visits never open. Now the page carries only this
  button. The drawer's code is fetched on the first press (and warmed on hover
  or focus), and the drawer asks for its summary only while open.
*/
let loadedPanel: ComponentType<AppCopilotPanelProps> | null = null;
let panelLoad: Promise<void> | null = null;

/** Fetch the drawer's code once. A failed fetch is forgotten so the next call tries again. */
export function preloadAppCopilotPanel(): Promise<void> {
  panelLoad ??= import("./app-copilot-panel").then(
    (module) => {
      loadedPanel = module.AppCopilotPanel;
    },
    (error: unknown) => {
      panelLoad = null;
      throw error;
    }
  );
  return panelLoad;
}

function warmPanel() {
  void preloadAppCopilotPanel().catch(() => undefined);
}

type AppCopilotProps = Pick<AppCopilotPanelProps, "userId" | "workspaceId" | "workspaceName">;

export function AppCopilot({ userId, workspaceId, workspaceName }: AppCopilotProps) {
  const [open, setOpen] = useState(false);
  // The drawer mounts on first open and stays mounted, so closing it keeps the conversation.
  const [mounted, setMounted] = useState(false);
  const [loadState, setLoadState] = useState<"idle" | "loading" | "failed">("idle");
  const Panel = mounted ? loadedPanel : null;

  function openPanel() {
    setOpen(true);
    if (loadedPanel) {
      setMounted(true);
      setLoadState("idle");
      return;
    }
    setLoadState("loading");
    preloadAppCopilotPanel().then(
      () => {
        setMounted(true);
        setLoadState("idle");
      },
      () => {
        setOpen(false);
        setLoadState("failed");
      }
    );
  }

  const failed = loadState === "failed";
  // The button keeps its name when the drawer's code did not arrive, so it still says what it opens.
  const label = failed ? "Planner Agent: try again" : "Planner Agent";

  return (
    <>
      {/*
        POSITIONED BY THE SHELL, NOT BY THIS BUTTON.

        It used to carry `fixed bottom-5 right-5 … sm:bottom-6 sm:right-6`.
        Nothing else could read those numbers, so the page surface reserved a
        different amount of room than the button actually occupied, and the
        difference was live page content the browser handed to this button
        instead: a real click on the dashboard's "Show all" was swallowed here,
        and so were Safety's filter chips. `.op-cart-copilot-launch`
        (cartographic.css) is the same fact the surface measures from.
      */}
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={label}
        aria-busy={loadState === "loading" || undefined}
        className="op-cart-copilot-launch rounded-full border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-background px-4 text-foreground backdrop-blur-xl hover:border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] hover:bg-background hover:text-foreground"
        onClick={openPanel}
        onPointerEnter={warmPanel}
        onFocus={warmPanel}
      >
        {loadState === "loading" ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : failed ? (
          <RotateCw className="h-4 w-4" />
        ) : (
          <Sparkles className="h-4 w-4" />
        )}
        <span>{label}</span>
      </Button>
      {failed ? (
        <p role="alert" className="sr-only">
          Planner Agent did not load. Try again.
        </p>
      ) : null}

      {Panel ? (
        <Panel key={userId} userId={userId} workspaceId={workspaceId} workspaceName={workspaceName} open={open} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

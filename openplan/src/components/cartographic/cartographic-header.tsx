"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Search } from "lucide-react";
import type { WorkspaceOption } from "@/lib/workspaces/current";
import { WorkspaceSwitcher } from "@/components/workspaces/workspace-switcher";
import { CommandPalette } from "./command-palette";
import { LocalClock } from "./local-clock";
import { ThemeControls } from "@/components/theme-controls";

type CartographicHeaderProps = {
  workspaceName: string;
  accountControl?: ReactNode;
  workspaces?: WorkspaceOption[];
  currentWorkspaceId?: string | null;
};

const subscribeToNothing = () => () => {};

/**
 * The shortcut as this keyboard prints it. The server cannot know the device,
 * so it sends the Windows and Linux form and an Apple device corrects it.
 */
function useSearchShortcutLabel() {
  return useSyncExternalStore(
    subscribeToNothing,
    () => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K"),
    () => "Ctrl K"
  );
}

export function CartographicHeader({
  workspaceName,
  accountControl,
  workspaces = [],
  currentWorkspaceId = null,
}: CartographicHeaderProps) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const shortcutLabel = useSearchShortcutLabel();

  return (
    <>
      <header className="op-cart-hdr">
        <div className="op-cart-pill">
          <div className="op-cart-ws-mark" aria-hidden />
          <div className="op-cart-ws-body">
            <div className="op-cart-ws-name">
              <WorkspaceSwitcher
                workspaces={workspaces}
                currentWorkspaceId={currentWorkspaceId}
                currentWorkspaceName={workspaceName}
              />
            </div>
            {/*
              No plan chip: OpenPlan is free with no tiers. This line is the
              reader's own clock — see LocalClock for what it replaced and why.
            */}
            <LocalClock className="op-cart-ws-meta" />
          </div>
        </div>

        <div className="op-cart-hdr__spacer" aria-hidden />

        <button
          type="button"
          className="op-cart-pill op-cart-search"
          onClick={() => setPaletteOpen(true)}
          aria-label="Find a project, plan or page"
          aria-keyshortcuts="Control+K Meta+K"
        >
          <Search size={14} strokeWidth={1.8} aria-hidden="true" />
          <span className="op-cart-search__placeholder">Find a project, plan or page…</span>
          <span className="op-cart-kbd" aria-hidden="true">
            {shortcutLabel}
          </span>
        </button>

        {/* Appearance stays in the header because it affects every page. Work
            creation belongs to the page that owns the record, where its one
            primary action can name what will be created. */}
        <div className="op-cart-hdr__actions">
          <ThemeControls className="op-cart-appearance" />
          <div className="op-cart-mobile-account">{accountControl}</div>
        </div>
      </header>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </>
  );
}

"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { WorkspaceOption } from "@/lib/workspaces/current";
import { moveTabTo } from "@/lib/workspaces/page-workspace";
import { WorkspaceSwitchButton } from "./workspace-switcher";

type ReaderWorkspaces = { currentWorkspaceId: string | null; workspaces: WorkspaceOption[] };

const ReaderWorkspacesContext = createContext<ReaderWorkspaces>({ currentWorkspaceId: null, workspaces: [] });

/** The workspaces the app frame already loaded for its header, for the record pages inside it. */
export function ReaderWorkspacesProvider({ children, ...value }: ReaderWorkspaces & { children: ReactNode }) {
  return <ReaderWorkspacesContext.Provider value={value}>{children}</ReaderWorkspacesContext.Provider>;
}

/** Switching refreshes the same address, so the section and query are kept. */
export function RecordWorkspaceSwitch({ workspace }: { workspace: WorkspaceOption }) {
  return (
    <section className="space-y-3 p-6">
      <h1 className="text-xl font-semibold">Switch to open this link</h1>
      <WorkspaceSwitchButton workspaceId={workspace.id} workspaceName={workspace.name} className="max-w-full [overflow-wrap:anywhere]" />
    </section>
  );
}

/**
 * Around a record page that reads by the reader's access rather than by the
 * workspace in the header. When the record is in another of the reader's
 * workspaces, the page waits behind the switch, so the menus, pickers and links
 * around it belong to the same agency.
 *
 * It compares with the workspace the header shows and reads nothing. A record
 * whose workspace is unknown, or one the reader opens without being a member
 * (a consultant on a contract), renders as before.
 */
export function RecordWorkspaceGate({ workspaceId, children }: { workspaceId: string | null | undefined; children: ReactNode }) {
  const { currentWorkspaceId, workspaces } = useContext(ReaderWorkspacesContext);
  const other = workspaceId === currentWorkspaceId ? undefined : workspaces.find((option) => option.id === workspaceId);
  return other ? <RecordWorkspaceSwitch workspace={other} /> : children;
}

/** Reads the whole frame again without naming a workspace, so the server picks one the person still belongs to. */
export function LeftWorkspaceRefresh() {
  const router = useRouter();
  useEffect(() => {
    moveTabTo("another");
    router.refresh();
  }, [router]);
  return null;
}

/** Around a page that found no workspace. If the header still names one, the person left it while the tab was open. */
export function LeftWorkspaceNotice({ children }: { children: ReactNode }) {
  const { currentWorkspaceId } = useContext(ReaderWorkspacesContext);
  return (
    <>
      {currentWorkspaceId ? <LeftWorkspaceRefresh /> : null}
      {children}
    </>
  );
}

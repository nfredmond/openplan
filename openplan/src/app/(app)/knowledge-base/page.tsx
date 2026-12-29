import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import { isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import {
  KB_DOCUMENT_COLUMNS,
  resolveKbDocumentMaxBytes,
  type KbDocumentRow,
} from "@/lib/knowledge-base/documents";
import { KB_DOCUMENT_LIST_LIMIT } from "@/lib/knowledge-base/document-list-filters";
import { isKbOcrWorkerConfigured } from "@/lib/knowledge-base/ocr-availability";
import { loadDocumentLibrary } from "@/lib/document-library/query";
import { DOCUMENT_LIBRARY_SOURCES } from "@/lib/document-library/sources";
import type { DocumentLibrarySourceId } from "@/lib/document-library/types";
import {
  KnowledgeBaseWorkspace,
  type KnowledgeBaseProjectOption,
} from "@/components/knowledge-base/knowledge-base-workspace";
import { PlanningContextStrip } from "@/components/projects/planning-context-strip";
import { resolvePlanningContext } from "@/lib/projects/planning-context";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";

import { moduleMetadata } from "@/lib/ui/page-title";

export const metadata = moduleMetadata("Documents");

export default async function KnowledgeBasePage({
  searchParams,
}: {
  searchParams?: Promise<{ projectId?: string | string[] }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/sign-in");
  }

  const { membership } = await loadCurrentWorkspaceMembership(supabase, user.id);
  if (!membership) {
    return (
      <section className="module-page">
        <div className="module-intro-card">
          <h1 className="module-section-title">Workspace access required</h1>
          <p className="module-note">
            You need to belong to a workspace to manage its Knowledge Base, the place to upload your
            agency&apos;s plans, comment letters, prior studies, and grant notices so the Planner Agent
            and Grant Writer can ground and cite from them.
          </p>
          <div className="module-inline-list">
            <Link className="module-inline-item" href="/projects">
              Projects
            </Link>
            <Link className="module-inline-item" href="/dashboard">
              Dashboard
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const workspaceId = membership.workspace_id;

  // The workspace's projects power the attach-on-upload selector and the
  // per-project filter. Documents stay readable even if this read fails —
  // the component simply renders without a selector.
  const projectsResult = await supabase
    .from("projects")
    .select("id, name, status")
    .eq("workspace_id", workspaceId)
    .order("updated_at", { ascending: false })
    .limit(200);
  const projects = (projectsResult.data ?? []) as KnowledgeBaseProjectOption[];

  // ?projectId= is the deep-link entry from a project's control room. It is
  // honored only when it names one of this workspace's projects. Rejected
  // context stays visible instead of turning into an unexplained empty list.
  const rawParams = (await searchParams) ?? {};
  const requestedProjectId = Array.isArray(rawParams.projectId)
    ? rawParams.projectId[0]
    : rawParams.projectId;
  const planningContext = resolvePlanningContext(
    requestedProjectId?.trim() || null,
    requestedProjectId
      ? projects.find((project) => project.id === requestedProjectId.trim()) ?? null
      : null,
    requestedProjectId && projectsResult.error
      ? projectsResult.error
      : null
  );
  const initialProjectId =
    planningContext.status === "active" ? planningContext.project.id : null;

  // Same cap as the list route, from the same constant: the screen tells the
  // planner when the cap binds, and two numbers would eventually disagree.
  let documentsQuery = supabase
    .from("kb_documents")
    .select(KB_DOCUMENT_COLUMNS)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(KB_DOCUMENT_LIST_LIMIT);
  if (initialProjectId) {
    documentsQuery = documentsQuery.eq("project_id", initialProjectId);
  }
  // "No documents yet" is a claim about this workspace's corpus. A failed read
  // cannot make it — and here it invites a planner to re-upload a plan the
  // workspace already holds.
  //
  // The Document Library lane reads in parallel: a live union over every
  // module that holds files, with the CALLER'S RLS client (two of its sources
  // have no workspace_id column of their own — a service-role read of them
  // would be a cross-tenant leak). Its per-source failures are its own; they
  // do not gate the Knowledge Base list, and vice versa.
  // Dates print on the workspace's calendar, the one the date filter reads.
  const [documentsResult, library, calendar] = await Promise.all([
    documentsQuery,
    loadDocumentLibrary(supabase, { workspaceId, projectId: initialProjectId }),
    loadWorkspaceCalendar(supabase, workspaceId),
  ]);

  // `ReadFailureLog` is a class; the client component gets its sentence and
  // the serializable outcomes, never the instance.
  const sourceLabels = Object.fromEntries(
    DOCUMENT_LIBRARY_SOURCES.map((source) => [source.id, source.label])
  ) as Partial<Record<DocumentLibrarySourceId, string>>;

  return (
    <>
      <PlanningContextStrip context={planningContext} className="mb-4" />
      <KnowledgeBaseWorkspace
      workspaceId={workspaceId}
      initialDocuments={(documentsResult.data ?? []) as KbDocumentRow[]}
      projects={projects}
      initialProjectId={initialProjectId}
      readFailures={{
        documents: Boolean(documentsResult.error),
        projects: Boolean(projectsResult.error),
      }}
      maxUploadBytes={resolveKbDocumentMaxBytes()}
      // Server-only env vars: resolved here and passed down, never read in the
      // client component, where they would land in a browser bundle.
      ocrConfigured={isKbOcrWorkerConfigured()}
      timeZone={calendar.timeZone}
      // The upload, paste, OCR and delete routes refuse a read-only member by this check.
      canWrite={!isReadOnlyWorkspaceRole(membership.role)}
      library={{
        entries: library.entries,
        perSource: library.perSource,
        limitPerSource: library.limitPerSource,
        sourceLabels,
        readFailureSummary: library.reads.describe(),
      }}
      />
    </>
  );
}

import { publicOperator } from "@/lib/public-operator";
import Link from "next/link";
import { buildOpenPlanPublicMetadata } from "@/lib/public-page-metadata";
import { PolicyList, ReadingPage, TopicList } from "../reading-page";

export const metadata = buildOpenPlanPublicMetadata({
  path: "/privacy",
  title: "Privacy practices",
  description:
    "How OpenPlan handles workspace data, client information, and AI-assisted content.",
});

const dataHandling = [
  {
    title: "Workspace permissions",
    description:
      "Planning records, engagement inputs, modeling runs, and grant artifacts are isolated to the workspace they belong to. Row-level access controls enforce this at the database layer, not just in the UI.",
  },
  {
    title: "Client data separation",
    description:
      "Data uploaded by one agency or consulting team is not used to train shared models, seed other workspaces, or inform deliverables for another client. Workspace data stays within the workspace.",
  },
  {
    title: "Data collection",
    description:
      "We ask for the data the planning work requires and nothing more. Sensitive engagement inputs, respondent identifiers, and confidential planning context are treated as confidential by default.",
  },
];

const aiContent = [
  "AI-assisted drafting is used inside OpenPlan for analysis, summarization, report outlines, and data cleanup. The platform labels AI-drafted content where it appears so reviewers can tell it apart from hand-authored work.",
  "Results labeled screening-grade or prototype only are never presented as planning-grade conclusions. Final client-critical analysis must be reviewed by qualified staff.",
  "We do not sell or share workspace data with third-party model providers beyond what is strictly required to deliver the requested analysis. Where third-party inference is used, the integration is disclosed on the surface that invokes it.",
];

const storagePosture = [
  "Workspaces are backed by Supabase (Postgres + PostGIS). Authentication, storage, and row-level security are enforced by the database. Access is scoped to workspace members invited by the owner.",
  "Planning deliverables, aerial imagery, model inputs, and generated packets are stored inside the workspace's own storage buckets. Some modules export their records, including projects, engagement campaigns and work programs. There is no single export of a whole workspace.",
  "Production deployments run on Vercel. Runtime logs, error telemetry, and access records are retained for operational support and are not shared externally.",
];

const userRights = [
  "Workspace owners may request export of their data, deletion of specific records, or deletion of an entire workspace through the operator.",
  "Engagement participants and survey respondents retain the rights granted by the agency or consulting team administering the engagement. OpenPlan does not independently monetize respondent data.",
  "Where a planning deliverable must be preserved for regulatory or audit purposes, records may be retained in line with the agency's own retention rules, not OpenPlan's default lifecycle.",
];

export default function PrivacyPage() {
  const operator = publicOperator();
  return (
    <ReadingPage
      title="Privacy practices"
      intro={`${operator.name ?? "Nat Ford Planning"} operates this installation of OpenPlan. Workspace membership and permissions determine who can view planning records, public comments and model results. These records belong to the workspace that produced them.`}
      sections={[
        { id: "access", title: "Workspace data protection", content: <TopicList topics={dataHandling} /> },
        { id: "ai", title: "AI use and disclosure", content: <PolicyList items={aiContent} /> },
        { id: "storage", title: "Storage and access controls", content: <PolicyList items={storagePosture} /> },
        { id: "rights", title: "Export, deletion and retention", content: <PolicyList items={userRights} /> },
        {
          id: "operator",
          title: "Site operator",
          content: <p>Direct privacy questions and requests to export or delete records to the operator{operator.customized ? "" : ", Nat Ford Planning"}.{operator.contact} Do not post private account or project information in public issues.</p>,
        },
      ]}
    >
      <nav className="flex flex-wrap gap-x-6 gap-y-3" aria-label="Related policies">
        <Link href="/terms" className="public-text-link">Terms of use</Link>
        <Link href="/legal" className="public-text-link">Legal notice</Link>
      </nav>
    </ReadingPage>
  );
}

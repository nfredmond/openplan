import { publicOperator } from "@/lib/public-operator";
import Link from "next/link";
import { buildOpenPlanPublicMetadata } from "@/lib/public-page-metadata";
import { PolicyList, ReadingPage, TopicList } from "../reading-page";

export const metadata = buildOpenPlanPublicMetadata({
  path: "/terms",
  title: "Terms of use",
  description:
    "Terms of use for OpenPlan, free and open-source Apache-2.0 civic-planning software.",
});

const accessBoundaries = [
  {
    title: "Apache-2.0 license",
    description:
      "OpenPlan source code is provided under the Apache License, Version 2.0, unless a file says otherwise. These terms cover use of a workspace on this deployment; they do not replace or narrow the Apache-2.0 license, which governs the code itself and your right to run your own copy.",
  },
  {
    title: "Free workspace access",
    description:
      "OpenPlan has no paid tier. There are no seat charges, paid usage quotas or payment steps. No feature requires a paid upgrade.",
  },
  {
    title: "Prototype results",
    description:
      "Several modules (including behavioral modeling) are labeled internal prototype only. Outputs are shared with caveats rather than as planning-grade conclusions.",
  },
  {
    title: "Intended users",
    description:
      "OpenPlan is designed for agencies and consulting teams that need traceable planning work. It is not a consumer analytics product and is not sold as one.",
  },
];

const permittedUses = [
  "Accessing your own workspace, running analyses, generating reports, and managing engagement, project, and RTP work you are authorized to perform.",
  "Exporting your own workspace data for planning deliverables, board packets, or archival purposes.",
  "Collaborating with invited workspace members under row-level access controls enforced by the platform.",
];

const prohibitedUses = [
  "Using OpenPlan to generate or publish decisions as planning-grade when the underlying data is still flagged screening-grade or internal prototype only.",
  "Extracting workspace data belonging to other organizations, circumventing access controls, or using the platform to bypass agency-level data-sharing rules.",
  "Misrepresenting AI-drafted content as independently verified analysis. Final analysis, conclusions, and client-critical decisions must be reviewed by qualified staff.",
];

const changeExpectations = [
  "These terms may change as OpenPlan develops. Material changes are announced to workspace owners.",
  "Because the software is Apache-2.0, you are never dependent on these terms to keep using OpenPlan: you can run your own deployment from the public source at any time, with your own data.",
];

export default function TermsPage() {
  const operator = publicOperator();
  return (
    <ReadingPage
      title="Terms of use"
      intro="OpenPlan is free to use and to self-host under the Apache-2.0 license. These terms apply to workspaces on this installation. The license governs your rights to the source code."
      sections={[
        { id: "access", title: "Software and workspace access", content: <TopicList topics={accessBoundaries} /> },
        { id: "permitted", title: "Permitted uses", content: <PolicyList items={permittedUses} /> },
        { id: "prohibited", title: "Prohibited uses", content: <PolicyList items={prohibitedUses} /> },
        { id: "changes", title: "Changes to these terms", content: <PolicyList items={changeExpectations} /> },
        {
          id: "operator",
          title: "Site operator",
          content: operator.customized ? (
            <p>{operator.name} operates this installation of OpenPlan.{operator.contact || " Direct questions about these terms to the operator."}</p>
          ) : (
            <p>Nat Ford Planning operates this installation of OpenPlan. Direct questions about these terms to the operator.</p>
          ),
        },
      ]}
    >
      <nav className="flex flex-wrap gap-x-6 gap-y-3" aria-label="Related policies">
        <Link href="/legal" className="public-text-link">Legal notice</Link>
        <Link href="/privacy" className="public-text-link">Privacy practices</Link>
      </nav>
    </ReadingPage>
  );
}

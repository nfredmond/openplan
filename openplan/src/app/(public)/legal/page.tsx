import { publicOperator } from "@/lib/public-operator";
import Link from "next/link";
import { buildOpenPlanPublicMetadata } from "@/lib/public-page-metadata";
import { PolicyList, ReadingPage, TopicList } from "../reading-page";
import { describePublishedComparison } from "@/lib/examples/published-ceiling";

export const metadata = buildOpenPlanPublicMetadata({
  path: "/legal",
  title: "Legal notice",
  description:
    "What the OpenPlan license covers, how AI assists staff and what a screening result can support.",
});

const operatingPosture = [
  {
    title: "Internal prototype results",
    description:
      "Keep results marked “internal prototype only” within the development team. They cannot support a planning decision.",
  },
  {
    title: "Open-source license",
    description:
      "OpenPlan source code is made available under the Apache License, Version 2.0, unless a file says otherwise. That source license does not grant rights to Nat Ford trademarks, private credentials, client confidential information, third-party datasets, third-party media, or client-specific deliverables.",
  },
  {
    title: "Software costs",
    description:
      "OpenPlan is free to use and free to self-host. There is no paid tier or payment step in the software, and no feature is withheld pending an upgrade. Because the code is Apache-2.0, you can always run your own deployment with your own data.",
  },
  {
    title: "Screening results",
    description:
      "Check each result's stated use, coverage and limits. Before relying on a model for a planning decision, staff must check independent validation for the intended use and place. Professional review alone cannot establish accuracy.",
  },
];

const aiDisclosure = [
  "AI-assisted drafting is used throughout OpenPlan for analysis, summarization, report outlines, and data cleanup. AI output is labeled where it appears so reviewers can distinguish it from hand-authored work.",
  "Final analysis, conclusions, and client-critical decisions must be reviewed by qualified staff before being published, shared externally, or relied upon for regulatory or funding purposes.",
  "AI-drafted content must not be misrepresented as independently verified analysis. The platform is built to surface this distinction, and users of the platform agree to honor it.",
];

const modelLimits = [
  describePublishedComparison(),
  "OpenPlan has not established nationwide accuracy for AequilibraE or ActivitySim. Each model needs separate validation for the proposed use. Agreement between the two models does not establish accuracy.",
  "Aerial imagery outputs (orthos, models, surfaces) produced through the aerial imagery tools are measurable but prototype-grade until the QA bundle for that mission is signed off.",
  "Grants and RTP decision records are authoritative once a packet is adopted by the responsible agency, not before. Drafts, preset packets, and preview surfaces are not substitutes for adopted records.",
];

const covenant = [
  "Identify assumptions, limitations and uncertainty. Cite regulatory and technical claims.",
  "Keep the software free under Apache-2.0. Give every agency access to the same software features regardless of budget.",
  "Do not shift burdens onto disadvantaged or tribal communities for convenience or appearances.",
  "Report problems promptly, explain them plainly and correct them.",
  "Require qualified review of AI-assisted work before relying on it for client decisions.",
  "Check final deliverables for accuracy, citations, equity impacts, confidentiality and clarity.",
];

export default function LegalPage() {
  const operator = publicOperator();
  return (
    <ReadingPage
      title="Legal notice"
      intro="Check the license before reusing software or data. Before citing a result, check which places, years and uses the evidence covers. Keep internal prototype results within the development team."
      sections={[
        { id: "license", title: "Licensing and permitted uses", content: <TopicList topics={operatingPosture} /> },
        { id: "ai", title: "AI disclosure and review", content: <PolicyList items={aiDisclosure} /> },
        { id: "limitations", title: "Model and data limitations", content: <PolicyList items={modelLimits} /> },
        { id: "commitments", title: "Operating commitments", content: <PolicyList items={covenant} /> },
        {
          id: "operator",
          title: "Site operator",
          content: <p>{operator.customized
            ? `${operator.name} operates this installation of OpenPlan.${operator.contact}`
            : "Nat Ford Planning builds and operates OpenPlan. Its operating covenant governs the commitments summarized here."}</p>,
        },
      ]}
    >
      <nav className="flex flex-wrap gap-x-6 gap-y-3" aria-label="Related policies">
        <Link href="/terms" className="public-text-link">Terms of use</Link>
        <Link href="/privacy" className="public-text-link">Privacy practices</Link>
      </nav>
    </ReadingPage>
  );
}

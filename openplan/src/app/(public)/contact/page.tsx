import Link from "next/link";
import { buildOpenPlanPublicMetadata } from "@/lib/public-page-metadata";
import { ReadingPage } from "../reading-page";

export const metadata = buildOpenPlanPublicMetadata({
  title: "Contact",
  description: "Questions, bug reports, security concerns and feedback about OpenPlan.",
  path: "/contact",
});

const repository = "https://github.com/nfredmond/openplan";

export default function ContactPage() {
  return (
    <ReadingPage
      title="Contact"
      intro={
        <p>
          OpenPlan uses GitHub for questions and issue reports. The repository is public.
          Keep private records, account details and security concerns out of public posts.
        </p>
      }
      sections={[
        {
          id: "issues",
          title: "Bugs and feature requests",
          content: (
            <>
              <p>
                For a bug, include the steps you took, what you expected and what happened.
                Say whether you used the hosted site or your own installation.
                For a feature request, describe the planning task and the information you need.
              </p>
              <a href={`${repository}/issues`} className="public-text-link">File an issue on GitHub</a>
            </>
          ),
        },
        {
          id: "security",
          title: "Security reports",
          content: (
            <p>
              Follow the <a href={`${repository}/blob/main/SECURITY.md`}>security policy</a>.
              Use GitHub private vulnerability reporting if available. Otherwise, post only a
              request for private contact and a safe way to reach you. Share details privately.
            </p>
          ),
        },
        {
          id: "contributing",
          title: "Installation and contributions",
          content: (
            <p>
              The <a href={repository}>project overview</a> covers installation and self-hosting.
              The <a href={`${repository}/blob/main/CONTRIBUTING.md`}>contribution guide</a> explains
              how to propose changes.
            </p>
          ),
        },
        {
          id: "accounts",
          title: "Account setup and sign-in",
          content: (
            <p>
              <Link href="/sign-up">Create your free workspace</Link> and confirm your email address.
              You can <Link href="/sign-in">sign in</Link> without contacting the project.
            </p>
          ),
        },
      ]}
    />
  );
}

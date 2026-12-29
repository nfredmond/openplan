import Link from "next/link";
import { ArrowRight, FileText, Map, MessageSquareText } from "lucide-react";
import { buildOpenPlanPublicMetadata } from "@/lib/public-page-metadata";
import { CountMap } from "./examples/count-map";

export const metadata = buildOpenPlanPublicMetadata({
  title: "Free, open-source planning software",
  description:
    "Free, open-source transportation planning software for corridor studies, public engagement, grants and reports. Apache-2.0 license with no paid tier.",
  path: "/",
});

export default function PublicLandingPage() {
  return (
    <div className="landing">
      <div className="landing-intro">
        <div className="landing-copy">
          <p className="landing-subject">Free, open-source planning software</p>
          <h1>Your maps, public comments and reports in one place</h1>
          <p className="landing-lead">
            Study a corridor, collect feedback on a map and prepare a report with the sources
            behind each finding. OpenPlan keeps that work with the project.
          </p>
          <div className="public-actions">
            <Link href="/sign-up?source=landing" className="public-primary-link">
              Create your free workspace <ArrowRight size={17} aria-hidden="true" />
            </Link>
            <Link href="/sign-in" className="public-secondary-link">Sign in</Link>
          </div>
        </div>
        <CountMap />
      </div>

      <section className="landing-start" aria-labelledby="getting-started">
        <h2 id="getting-started">Getting started</h2>
        <div className="landing-tasks">
          <article>
            <h3><Map aria-hidden="true" />Corridor studies</h3>
            <Link href="/sign-up?source=landing&intent=modeling" className="landing-task-link">
              <p>
                Check census, transit and safety data for a corridor. Gaps in coverage may rule out a screening score.
              </p>
              <span className="public-text-link">Run your first corridor study <ArrowRight size={16} aria-hidden="true" /></span>
            </Link>
          </article>
          <article>
            <h3><MessageSquareText aria-hidden="true" />Public engagement</h3>
            <Link href="/sign-up?source=landing&intent=engagement" className="landing-task-link">
              <p>
                Invite residents to mark locations on a map. Review their comments and decide which to approve or withhold.
              </p>
              <span className="public-text-link">Collect public comments on a map <ArrowRight size={16} aria-hidden="true" /></span>
            </Link>
          </article>
          <article>
            <h3><FileText aria-hidden="true" />Reports and grants</h3>
            <Link href="/examples" className="landing-task-link">
              <p>
                Cite sources in a staff report or grant application. Explore a traffic study that compares modeled and observed counts.
              </p>
              <span className="public-text-link">Review the evidence catalog <ArrowRight size={16} aria-hidden="true" /></span>
            </Link>
          </article>
        </div>
      </section>

      <div className="landing-details">
        <section>
          <h2>Access and licensing</h2>
          <p>
            OpenPlan is free for city and county planners, MPOs and regional planning agencies, tribes, non-profits and consultants.
            Host your own copy or sign up online. Registration requires email confirmation and has no waiting list. There is no paid tier, per-seat charge or payment step.
          </p>
          <p>
            AI drafting is optional. Any usage charges depend on your agreement with your AI provider.
          </p>
          <nav aria-label="Source code and license" className="flex flex-wrap gap-x-6 gap-y-3">
            <a href="https://github.com/nfredmond/openplan" className="public-text-link">Source repository</a>
            <a href="https://github.com/nfredmond/openplan/blob/main/LICENSE" className="public-text-link">Apache-2.0 license text</a>
          </nav>
        </section>
        <section>
          <h2>Data coverage and limits</h2>
          <p>
            Coverage varies by source and place. Missing data do not mean that no crashes, trips or other events occurred.
          </p>
          <p>
            A screening result can identify a need for further study. It cannot establish a forecast, an engineering design or an environmental review finding.
          </p>
          <Link href="/legal" className="public-text-link">Review the legal notice <ArrowRight size={16} aria-hidden="true" /></Link>
        </section>
      </div>
    </div>
  );
}

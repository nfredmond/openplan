import "./landing.css";
import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUpRight, MapPin, Sparkles } from "lucide-react";
import { buildOpenPlanPublicMetadata } from "@/lib/public-page-metadata";
import { ModuleGuide } from "./module-guide";
import { ProjectTour } from "./project-tour";

export const metadata = buildOpenPlanPublicMetadata({
  title: "Free, open-source planning software",
  description:
    "Connect public input, maps, projects, grants and reports in one planning workspace. Optional AI helps with drafts. Free and open-source under Apache-2.0, with no paid tier.",
  path: "/",
});

export default function PublicLandingPage() {
  return (
    <div className="landing">
      <div className="landing-intro">
        <div className="landing-copy">
          <p className="landing-label">Free, open-source planning software</p>
          <h1>Plan a project.<br /><span>See it through.</span></h1>
          <p className="landing-lead">
            Bring public comments, maps, funding and reports together in OpenPlan.
            Work on your own or share a project with your team, from the first
            comment to the next council meeting.
          </p>
          <div className="public-actions">
            <Link href="/sign-up?source=landing" className="public-primary-link">
              Create your free workspace <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <a href="#modules" className="public-text-link">
              Explore modules <ArrowDown size={17} aria-hidden="true" />
            </a>
          </div>
        </div>
        <a className="landing-scene" href="#project">
          <Image
            src="/neighborhood.webp" width={1504} height={964} unoptimized preload
            alt="A neighborhood with a school, crosswalks, bike lanes, shops, homes and a park."
          />
          <span><MapPin size={17} aria-hidden="true" /> Follow a school crossing project <ArrowDown size={16} aria-hidden="true" /></span>
        </a>
      </div>

      <ProjectTour />
      <ModuleGuide />

      <section id="planner-agent" className="landing-agent" aria-labelledby="agent-title">
        <div>
          <p className="landing-label"><Sparkles size={19} aria-hidden="true" /> Planner Agent</p>
          <h2 id="agent-title">A head start on the first draft</h2>
          <p>
            Ask AI to find a passage in a plan, summarize approved comments or draft
            a grant section. Check the sources, edit the wording and approve any
            proposed changes yourself.
          </p>
          <p>
            AI is optional. You can do the work without it. If you connect an AI
            provider, its usage charges may apply.
          </p>
        </div>
        <figure className="landing-draft">
          <figcaption>Example request</figcaption>
          <blockquote>“What did families tell us about the school crossing?”</blockquote>
          <p className="landing-draft-label">Draft for your review</p>
          <p>
            Parents said parked cars block their view of turning traffic at drop-off.
            One family asked for a crossing guard.
          </p>
          <p className="landing-draft-source">Source to check · School walk map, approved comments</p>
        </figure>
      </section>

      <section className="landing-access" aria-labelledby="access-title">
        <div>
          <h2 id="access-title">Access and licensing</h2>
          <p>
            OpenPlan is free for city and county planners, MPOs and regional planning agencies,
            tribes, non-profits and consultants. Sign up and confirm your email. There’s no waiting list.
            You can also host your own copy.
            There is no paid tier, per-seat charge or payment step.
          </p>
          <nav aria-label="Source code and license">
            <a href="https://github.com/nfredmond/openplan" className="public-text-link">
              Source repository <ArrowUpRight size={16} aria-hidden="true" />
            </a>
            <a href="https://github.com/nfredmond/openplan/blob/main/LICENSE" className="public-text-link">
              Apache-2.0 license text <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </nav>
        </div>
        <div className="public-actions">
          <Link className="public-primary-link" href="/sign-up?source=landing">
            Get started free <ArrowRight size={18} aria-hidden="true" />
          </Link>
          <Link className="public-text-link" href="/sign-in">Sign in</Link>
        </div>
      </section>
    </div>
  );
}

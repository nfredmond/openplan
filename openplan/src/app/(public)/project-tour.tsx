import Link from "next/link";
import { ArrowRight, ClipboardCheck, FileText, MessagesSquare, NotebookPen } from "lucide-react";

const stages = [
  {
    id: "listen",
    label: "Collect comments",
    tools: "Engagement + Projects",
    icon: MessagesSquare,
    title: "A parent marks the crossing",
    example: "“At drop-off, the parked cars hide kids waiting to cross. Can we get a crossing guard?”",
    source: "School walk map · Public comment",
    action: "Invite families to mark trouble spots on a map. Decide which comments to approve or withhold. Link the campaign to the school crossing project.",
  },
  {
    id: "investigate",
    label: "Check the site",
    tools: "Safety + My work",
    icon: ClipboardCheck,
    title: "A planner schedules a site visit",
    example: "Check sight lines from a child’s height at 8 a.m. Note where drivers park and turn.",
    source: "Project milestone · Assigned to the field team",
    action: "Compare approved pins with nearby reported crashes. Assign a site visit in Projects and set a date. The assignee can find it in My work.",
  },
  {
    id: "fund",
    label: "Look for funding",
    tools: "Projects + Grants",
    icon: NotebookPen,
    title: "Staff check what a grant could cover",
    example: "Would a curb extension qualify? Check design costs, the local match and the application deadline.",
    source: "Funding notes · Eligibility to confirm",
    action: "Record the project’s funding need and link a grant opportunity. Check the current notice and reuse the project’s safety findings in a draft application.",
  },
  {
    id: "respond",
    label: "Report back",
    tools: "Engagement + Reports",
    icon: FileText,
    title: "Families hear what happened next",
    example: "“We visited during drop-off. Staff will review parking near the crossing and discuss the request for a guard with the school.”",
    source: "Public response · Draft for staff review",
    action: "Link the project decision to a response. Choose what to publish and create a report from the campaign so colleagues can trace the decision back to the comments.",
  },
];

export function ProjectTour() {
  return (
    <section id="project" className="landing-project" aria-labelledby="project-title">
      <fieldset id="getting-started" className="project-stages">
        <legend className="sr-only">Explore the steps in the school crossing project</legend>
        <div className="project-heading">
          <p className="landing-label">How it works · Example project</p>
          <h2 id="project-title">A safer walk to school</h2>
        </div>
        {stages.map(({ id, label, icon: Icon, tools, title, example, source, action }, index) => (
          <div className="project-step" key={id}>
            <label>
              <input className="sr-only" type="radio" name="project-step" value={id}
                defaultChecked={index === 0} aria-controls={`step-${id}`} />
              <span aria-hidden="true">0{index + 1}</span> {label} <ArrowRight size={18} aria-hidden="true" />
            </label>
            <article id={`step-${id}`} aria-labelledby={`step-title-${id}`}>
              <p className="project-tools"><Icon size={20} aria-hidden="true" /> {tools}</p>
              <h3 id={`step-title-${id}`}>{title}</h3>
              <p>{action}</p>
              <figure>
                <blockquote>{example}</blockquote>
                <figcaption>{source}</figcaption>
              </figure>
            </article>
          </div>
        ))}
        <Link href="/sign-up?source=landing&intent=engagement" className="public-text-link">
          Start with public engagement <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </fieldset>
    </section>
  );
}

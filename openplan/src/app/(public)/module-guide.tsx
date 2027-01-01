import { BookOpenText, ChevronDown, ClipboardList, HandCoins, Map as MapIcon, MessagesSquare } from "lucide-react";
import { buildPaletteCommands } from "@/components/nav/nav-registry";

const names = new Map(buildPaletteCommands().map(({ href, label }) => [href, label]));

const groups = [
  {
    title: "Organize the work",
    icon: ClipboardList,
    tasks: [
      ["/dashboard", "See what needs attention across your workspace."],
      ["/projects", "Keep milestones, costs, meetings and decisions with each project."],
      ["/my-work", "Check your deadlines and see which tasks still need an owner."],
      ["/workspace", "Invite colleagues, set review steps and check connected services."],
      ["/help", "Look up a workflow or find out what needs setup."],
    ],
  },
  {
    title: "Listen and report back",
    icon: MessagesSquare,
    tasks: [
      ["/engagement", "Collect map comments and survey responses, moderate feedback and publish a response."],
      ["/reports", "Bring selected findings and sources into a report and check what changed before you share it."],
      ["/knowledge-base", "Gather source documents and find supporting passages for your work."],
      ["/assistant-activity", "Review what the optional AI proposed, what staff approved and which actions ran."],
    ],
  },
  {
    title: "Study a place",
    icon: MapIcon,
    tasks: [
      ["/maps", "Keep map packages and exhibits with the project they illustrate."],
      ["/safety", "Check reported crashes near a site and save the records behind a safety report."],
      ["/data-hub", "Register datasets, load transit schedules and examine service coverage."],
      ["/aerial", "Track imagery flights and select an available aerial photo for a report."],
      ["/explore", "Check census, safety and transit data along a corridor. Gaps in coverage can prevent a screening score."],
      ["/scenarios", "Compare alternatives with a baseline and link the comparison to a report."],
      ["/models", "Manage travel model runs and inspect their assumptions and limits."],
      ["/county-runs", "Compare model results with observed counts. Screening alone cannot establish forecast accuracy."],
    ],
  },
  {
    title: "Prepare plans and programs",
    icon: BookOpenText,
    tasks: [
      ["/plans", "Connect a plan to the projects and reports that support it."],
      ["/rtp", "Develop regional transportation plan chapters and track responses to comments."],
      ["/land-use-plans", "Manage public review of land use policies and report on implementation."],
      ["/programs", "Group projects, funding options and outreach by programming cycle."],
      ["/programs#work-programs", "Budget staff work, enter time and costs, and prepare period reports."],
    ],
  },
  {
    title: "Find and track funding",
    icon: HandCoins,
    tasks: [
      ["/grants", "Find opportunities, compare benefits and costs, prepare applications and track awards."],
      ["/programs?programType=local_measure", "Check local allocations and claims and prepare annual oversight statements."],
      ["/invoicing", "Track invoices to clients separately from reimbursement claims to funders."],
    ],
  },
];

export function ModuleGuide() {
  return (
    <section id="modules" className="landing-modules" aria-labelledby="modules-title">
      <div className="guide-heading">
        <div>
          <p className="landing-label">Modules</p>
          <h2 id="modules-title">What do you need to do?</h2>
        </div>
        <p>
          Keep a deadline in view when you work alone. When a colleague takes over,
          they can see the project’s decisions, sources and next steps.
        </p>
      </div>
      {groups.map(({ title, icon: Icon, tasks }) => (
        <details key={title}>
          <summary>
            <span className="guide-title"><Icon size={23} aria-hidden="true" />{title}</span>
            <span className="guide-index" aria-hidden="true">{tasks.map(([path]) => names.get(path)).join(" · ")}</span>
            <ChevronDown className="guide-toggle" size={21} aria-hidden="true" />
          </summary>
          <dl>
            {tasks.map(([path, task]) => (
              <div key={path}>
                <dt>{names.get(path)}</dt>
                <dd>{task}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
      <p className="guide-note">
        Tools depend on your role and setup. Coverage varies by source and place. Missing data do not mean that no crashes or trips occurred.
        Use screening to compare options. It cannot establish a forecast, an engineering design or an environmental review finding.
      </p>
    </section>
  );
}

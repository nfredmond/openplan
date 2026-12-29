/**
 * The first things to do in a new workspace, each with the page it is done on.
 *
 * ONE LIST, TWO READERS. The workspace bootstrap API returns this list in its
 * response, and the in-app Help page renders it where a person can actually
 * read it. It lives here — not inline in the API route — because the route's
 * copy was unreachable on the real sign-up path (the `handle_new_user` trigger
 * provisions the workspace, so almost nobody calls the bootstrap endpoint), and
 * a checklist only an API response carries is a checklist nobody sees.
 *
 * REWRITTEN (2026-07) because the original was written for a supervised
 * single-county pilot that no longer exists: it told every new workspace in the
 * country to "set pilot success metrics", "schedule pilot readout", and hold a
 * "weekly KPI review cadence" — steps that belong to one agency's engagement,
 * not to the product. OpenPlan is self-serve now (non-negotiable #4), so the
 * first thing a planner reads cannot assume a founder, a pilot period, a
 * readout meeting, or a reporting cadence somebody else set.
 *
 * These are jurisdiction-neutral on purpose: no place, agency, or program is
 * named, because the same list is the first thing a city planner in Ohio, a
 * tribal transportation department, and a two-person consultancy will read.
 *
 * THE ORDER IS THE DASHBOARD CHECKLIST'S (`first-run-checklist.tsx`): project,
 * place, corridor analysis, then the two optional steps. Help used to open with
 * "Confirm the workspace owner" and never mentioned a project, so the two lists
 * a new planner reads first disagreed about step one.
 *
 * THE OPTIONAL STEPS NAME WHO CAN DO THEM. Every signed-in person reads this
 * list, and for a member or viewer the key panel and the team panel render
 * nothing, so "add a key" alone sent them to an empty part of the page.
 */
export type GettingStartedStep = { text: string; href: string };

export const NEW_WORKSPACE_GETTING_STARTED_STEPS: readonly GettingStartedStep[] = [
  { text: "Create your first project.", href: "/projects#create-project" },
  { text: "Set the place you plan for, so maps and analyses start there.", href: "/workspace#workspace-geography" },
  { text: "Draw or upload a corridor, then run a corridor analysis.", href: "/explore" },
  { text: "Check what the run measured, then export a report.", href: "/reports" },
  { text: "Optional: an owner or admin can add an AI key.", href: "/workspace#workspace-integrations" },
  { text: "Optional: an owner or admin can invite reviewers and approvers.", href: "/workspace#workspace-team" },
];

/** The same steps as plain sentences, for readers that cannot show a link. */
export const NEW_WORKSPACE_GETTING_STARTED_TEXT: readonly string[] =
  NEW_WORKSPACE_GETTING_STARTED_STEPS.map((step) => step.text);

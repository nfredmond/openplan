"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { selectInitialPlanningProjectId } from "@/lib/projects/planning-context";
import {
  GuidedFlow,
  GuidedFlowRow,
  useGuidedFlow,
  type GuidedFlowStep,
} from "@/components/ui/guided-flow";

type ProjectOption = {
  id: string;
  workspace_id: string;
  name: string;
};

type CreateResponse = {
  scenarioSetId: string;
  error?: string;
};

const selectClassName = "module-select";

type ScenarioSetValues = {
  projectId: string;
  title: string;
  summary: string;
  planningQuestion: string;
};

/**
 * A scenario set used to open as a four-field form on the scenarios page. It is
 * two short questions behind a button now — starting with the one the planner
 * actually has in their head, which is what they are trying to find out.
 *
 * WHAT DID NOT CHANGE, INCLUDING SOMETHING THAT LOOKS LIKE A BUG.
 * `summary` and `planningQuestion` are still sent RAW, so a blank one arrives
 * as `""` rather than absent. The plan creator beside this one sends
 * `|| undefined`; this one never did, and "tidying" it here would be an
 * unrequested change to what lands in the database, made under cover of a
 * layout conversion. A conversion changes the shape of the asking and nothing
 * else. If the difference is wrong it is worth fixing deliberately, in a change
 * that says so.
 *
 * THE TWO DISCLOSURES SURVIVE, AND THEY GATE THE BUTTON RATHER THAN A FORM.
 * `projectsUnreadable` means the project list is empty because the read FAILED,
 * not because the workspace has none — answering that with "create a project
 * first" both states something about the workspace and sends a planner to make
 * a duplicate of a project they already have.
 */
export function ScenarioSetCreator({
  projects,
  projectsUnreadable = false,
  initialProjectId = null,
}: {
  projects: ProjectOption[];
  projectsUnreadable?: boolean;
  initialProjectId?: string | null;
}) {
  const router = useRouter();
  const validInitialProjectId = selectInitialPlanningProjectId(projects, initialProjectId, "first");

  const steps = useMemo<GuidedFlowStep<ScenarioSetValues>[]>(
    () => [
      {
        id: "question",
        title: "Comparison purpose",
        hint: "The question this set of scenarios should answer. You can change it later.",
        fields: [
          {
            name: "title",
            label: "a name",
            maxLength: 160,
            required: true,
            requiredMessage: "Give the scenario set a name before you create it.",
          },
          { name: "planningQuestion", label: "the question", maxLength: 4000 },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow flow={flow} name="title" label="Name">
              <Input {...flow.text("title")} placeholder="2026 safety package alternatives" />
            </GuidedFlowRow>

            <GuidedFlowRow
              flow={flow}
              name="planningQuestion"
              label="Planning decision"
              hint="Optional. In plain words: what would you like to be able to say at the end?"
            >
              <Textarea
                {...flow.text("planningQuestion")}
                placeholder="Which trade-off, decision, or policy question should this set answer?"
              />
            </GuidedFlowRow>
          </>
        ),
      },
      {
        id: "anchor",
        title: "Project association",
        hint: "A scenario set stays attached to one project.",
        fields: [
          {
            name: "projectId",
            label: "a project",
            required: true,
            requiredMessage: "Choose the project this scenario set belongs to.",
          },
          { name: "summary", label: "a summary", maxLength: 2000 },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow flow={flow} name="projectId" label="Project">
              <select className={selectClassName} {...flow.text("projectId")}>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </GuidedFlowRow>

            <GuidedFlowRow
              flow={flow}
              name="summary"
              label="Scenario set summary"
              hint="Optional."
            >
              <Textarea
                {...flow.text("summary")}
                placeholder="What is this scenario set comparing?"
              />
            </GuidedFlowRow>
          </>
        ),
      },
    ],
    [projects]
  );

  const flow = useGuidedFlow<ScenarioSetValues>({
    id: "create-scenario-set",
    title: "New scenario set",
    submitLabel: "Create the scenario set",
    initialValues: {
      projectId: validInitialProjectId,
      title: "",
      summary: "",
      planningQuestion: "",
    },
    steps,
    onSubmit: async (values) => {
      // Unchanged from the inline form, deliberately: same route, same keys,
      // and `summary`/`planningQuestion` still sent raw — see the note above.
      const response = await fetch("/api/scenarios", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId: values.projectId,
          title: values.title,
          summary: values.summary,
          planningQuestion: values.planningQuestion,
        }),
      });

      const payload = (await response.json()) as CreateResponse;
      if (!response.ok) {
        throw new Error(payload.error || "Failed to create scenario set");
      }

      router.refresh();
      router.push(`/scenarios/${payload.scenarioSetId}`);
    },
  });

  // Only the trigger and the flow. The scenarios page mounts this in its page
  // header, so "New scenario set" opens the questions directly instead of
  // scrolling to a card that held a second button. The two disclosures stand
  // where the button would, because they are the reason there is no button.
  if (projectsUnreadable) {
    return (
      <div className="max-w-sm text-sm leading-6" role="status">
        <p className="font-semibold text-foreground">Projects could not be read</p>
        <p className="text-muted-foreground">
          This workspace&apos;s project list could not be loaded, so no project can be offered here. That is a failed
          read, not a workspace without projects. Do not create a duplicate project on the strength of it.
        </p>
      </div>
    );
  }

  if (projects.length === 0) {
    return (
      <div className="max-w-sm text-sm leading-6" role="status">
        <p className="font-semibold text-foreground">No projects available</p>
        <p className="text-muted-foreground">
          Create a project before opening a scenario set. Scenario sets stay anchored to a real project container.
        </p>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        className="module-intro-action"
        onClick={flow.open}
        data-testid="scenario-set-creator-open"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        New scenario set
      </button>
      <GuidedFlow flow={flow} />
    </>
  );
}

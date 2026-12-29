"use client";

import { useEffect, useEffectEvent, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_PLAN_TYPE_OPTIONS,
  PROJECT_SUMMARY_MAX_LENGTH,
} from "@/lib/projects/project-record-fields";
import {
  GuidedFlow,
  GuidedFlowRow,
  useGuidedFlow,
  type GuidedFlowStep,
} from "@/components/ui/guided-flow";

type CreateResponse = {
  projectRecordId?: string;
  workspaceId?: string;
};

const projectTypeOptions = PROJECT_PLAN_TYPE_OPTIONS;

const deliveryPhaseOptions = [
  { value: "scoping", label: "Scoping" },
  { value: "analysis", label: "Analysis" },
  { value: "engagement", label: "Engagement" },
  { value: "programming", label: "Programming" },
  { value: "delivery", label: "Delivery" },
  { value: "complete", label: "Complete" },
];

const statusOptions = [
  { value: "draft", label: "Draft" },
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On hold" },
  { value: "complete", label: "Complete" },
];

const selectClassName = "module-select";

type ProjectValues = {
  projectName: string;
  summary: string;
  planType: string;
  deliveryPhase: string;
  status: string;
};

const INITIAL_VALUES: ProjectValues = {
  projectName: "",
  summary: "",
  planType: "corridor_plan",
  deliveryPhase: "scoping",
  status: "active",
};

/**
 * Starting a project is two questions behind a button now, rather than five
 * fields open on the projects page.
 *
 * WHAT DID NOT CHANGE. Same POST to `/api/projects` with the same five keys,
 * all still sent RAW — a blank summary arrives as `""` here, as it always did.
 *
 * THE ERROR STILL PREFERS `details` OVER `error`. The projects route answers
 * with a specific `details` string beside a generic `error`, and showing the
 * generic one when the specific one exists tells a planner less than the server
 * was willing to say.
 *
 * IT STILL NAVIGATES ONLY WHEN THERE IS SOMEWHERE TO GO. `projectRecordId` is
 * optional in the response; without it the flow closes and the page refreshes
 * where it stands, rather than pushing to `/projects/undefined`.
 *
 * THE DISAMBIGUATION SURVIVES, and it is the reason this panel has a paragraph
 * at all: "workspace" means an OpenPlan tenant everywhere else in the product,
 * and this button does not make one. A planner who thinks it does creates a
 * project expecting an empty world and gets a record in the world they are in.
 */
export function ProjectWorkspaceCreator() {
  const router = useRouter();

  const steps = useMemo<GuidedFlowStep<ProjectValues>[]>(
    () => [
      {
        id: "identity",
        title: "Project name and description",
        // The last two sentences sat under the old "Start a project" card. They
        // are asked-for knowledge at the moment of creating, so they live on
        // the first question now. "Workspace" means a tenant everywhere else.
        hint:
          "Choose a name your colleagues will recognize. This adds a project to the current workspace. It does not create a new workspace.",
        // The server holds the same limits. One check per field, so a long
        // name is one problem and reads the way every other form says it.
        fields: [
          {
            name: "projectName",
            label: "a project name",
            required: true,
            requiredMessage: "Give the project a name before you start it.",
            maxLength: PROJECT_NAME_MAX_LENGTH,
          },
          { name: "summary", label: "a project description", maxLength: PROJECT_SUMMARY_MAX_LENGTH },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow
              flow={flow}
              name="projectName"
              label="Project name"
              hint={`Up to ${PROJECT_NAME_MAX_LENGTH} characters.`}
            >
              <Input
                {...flow.text("projectName")}
                maxLength={PROJECT_NAME_MAX_LENGTH}
                placeholder="Ridge Road safety improvements"
              />
            </GuidedFlowRow>

            <GuidedFlowRow
              flow={flow}
              name="summary"
              label="Project description"
              hint="Optional. Summarize the project in one or two sentences."
            >
              <Textarea
                {...flow.text("summary")}
                maxLength={PROJECT_SUMMARY_MAX_LENGTH}
                placeholder="What this project is doing, where, and what it should change."
              />
            </GuidedFlowRow>
          </>
        ),
      },
      {
        id: "shape",
        title: "Project type, phase and status",
        hint: "All three can change at any time.",
        fields: [
          { name: "planType", label: "a project type" },
          { name: "deliveryPhase", label: "a phase" },
          { name: "status", label: "a status" },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow flow={flow} name="planType" label="Project type">
              <select className={selectClassName} {...flow.text("planType")}>
                {projectTypeOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="deliveryPhase" label="Delivery phase">
              <select className={selectClassName} {...flow.text("deliveryPhase")}>
                {deliveryPhaseOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="status" label="Project status">
              <select className={selectClassName} {...flow.text("status")}>
                {statusOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </GuidedFlowRow>
          </>
        ),
      },
    ],
    []
  );

  const flow = useGuidedFlow<ProjectValues>({
    id: "create-project",
    title: "Start a project",
    submitLabel: "Start the project",
    initialValues: INITIAL_VALUES,
    steps,
    onSubmit: async (values) => {
      // Unchanged from the inline form, deliberately: same route, same five
      // keys, all still raw.
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          projectName: values.projectName,
          summary: values.summary,
          planType: values.planType,
          deliveryPhase: values.deliveryPhase,
          status: values.status,
        }),
      });

      const payload = (await response.json()) as CreateResponse & {
        error?: string;
        details?: string;
      };

      if (!response.ok) {
        // `details` first: the route says something specific beside its generic
        // `error`, and showing the generic one tells a planner less than the
        // server was willing to say.
        throw new Error(payload.details || payload.error || "Failed to create project");
      }

      router.refresh();
      if (payload.projectRecordId) {
        router.push(`/projects/${payload.projectRecordId}`);
      }
    },
  });

  const openFromLink = useEffectEvent(() => {
    if (!flow.isOpen) flow.open();
  });

  useEffect(() => {
    let clearing: number | undefined;
    function openForHash() {
      if (window.location.hash !== "#create-project") return;
      openFromLink();
      // Take the fragment off so a reload or Back does not open a blank form.
      // Next watches replaceState only after its own mount effect, and it keeps
      // its history entry when it is given no state.
      clearing = window.setTimeout(() => {
        if (window.location.hash === "#create-project") {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        }
      });
    }
    // A link on this page opens the form without changing the address.
    function openForClick(event: MouseEvent) {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link instanceof HTMLAnchorElement && link.hash === "#create-project" &&
          link.origin === location.origin && link.pathname === location.pathname &&
          !link.target && !link.hasAttribute("download")) {
        event.preventDefault();
        openFromLink();
      }
    }
    openForHash();
    window.addEventListener("hashchange", openForHash);
    // Capture runs before a Next link's own handler, which then leaves it alone.
    window.addEventListener("click", openForClick, true);
    return () => {
      window.clearTimeout(clearing);
      window.removeEventListener("hashchange", openForHash);
      window.removeEventListener("click", openForClick, true);
    };
  }, []);

  // Only the trigger and the flow. The projects page mounts this in its page
  // header, so "New project" opens the questions directly.
  return (
    <>
      <button
        type="button"
        className="module-intro-action"
        onClick={flow.open}
        data-testid="project-workspace-creator-open"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        New project
      </button>

      <GuidedFlow flow={flow} />
    </>
  );
}

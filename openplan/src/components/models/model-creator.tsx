"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  GuidedFlow,
  GuidedFlowRow,
  useGuidedFlow,
  type GuidedFlowStep,
} from "@/components/ui/guided-flow";
import { MODEL_FAMILY_OPTIONS, MODEL_STATUS_OPTIONS } from "@/lib/models/catalog";
import { selectInitialPlanningProjectId } from "@/lib/projects/planning-context";

type ProjectOption = {
  id: string;
  name: string;
};

type ScenarioSetOption = {
  id: string;
  title: string;
};

type CreateResponse = {
  modelId: string;
  error?: string;
};

const selectClassName = "module-select";

type ModelCreatorValues = {
  title: string;
  summary: string;
  projectId: string;
  scenarioSetId: string;
  modelFamily: (typeof MODEL_FAMILY_OPTIONS)[number]["value"];
  status: (typeof MODEL_STATUS_OPTIONS)[number]["value"];
  configVersion: string;
  ownerLabel: string;
  horizonLabel: string;
  assumptionsSummary: string;
  inputSummary: string;
  outputSummary: string;
};

const INITIAL_VALUES: ModelCreatorValues = {
  title: "",
  summary: "",
  projectId: "",
  scenarioSetId: "",
  modelFamily: "travel_demand",
  status: "draft",
  configVersion: "",
  ownerLabel: "",
  horizonLabel: "",
  assumptionsSummary: "",
  inputSummary: "",
  outputSummary: "",
};

/**
 * Making a model record used to mean reading ten fields and an "advanced"
 * drawer before you could get to the list of models you came for. It is four
 * short questions behind a button now.
 *
 * WHAT DID NOT CHANGE. Every field, the same POST to `/api/models` with the
 * same body — `""` still becomes `undefined`, so a blank optional field is
 * still absent rather than empty — and the same two disclosures below.
 *
 * WHY THE DISCLOSURES MOVED WITH THE PICKERS. An option list that could not be
 * read arrives here as `[]`, exactly like a workspace that genuinely has no
 * projects, and a `<select>` renders both as the same empty dropdown under "No
 * primary project". That is a false absence on a DECISION surface: the planner
 * concludes there is nothing to link to and creates a model with no project
 * basis, which the catalog then reports as a readiness gap they cannot explain.
 * The sentence has to be beside the picker, so it lives on the picker's step.
 * The picker is never disabled for it — disclosure, not restriction.
 */
export function ModelCreator({
  projects,
  scenarioSets,
  initialProjectId = null,
  projectsReadFailed = false,
  scenarioSetsReadFailed = false,
}: {
  projects: ProjectOption[];
  scenarioSets: ScenarioSetOption[];
  initialProjectId?: string | null;
  projectsReadFailed?: boolean;
  scenarioSetsReadFailed?: boolean;
}) {
  const router = useRouter();
  const validInitialProjectId = selectInitialPlanningProjectId(projects, initialProjectId, "none");

  const steps = useMemo<GuidedFlowStep<ModelCreatorValues>[]>(
    () => [
      {
        id: "purpose",
        title: "Model purpose",
        hint: "Give it a name your colleagues would recognize, and say what decision it should help with.",
        fields: [
          { name: "title", label: "a name", maxLength: 160, required: true, requiredMessage: "Give the model a name before you create it." },
          { name: "summary", label: "what it is for", maxLength: 4000 },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow flow={flow} name="title" label="Name">
              <Input {...flow.text("title")} placeholder="Countywide 2045 travel demand model" />
            </GuidedFlowRow>
            <GuidedFlowRow
              flow={flow}
              name="summary"
              label="Purpose"
              hint="Optional. Describe the decision this model will inform."
            >
              <Textarea
                {...flow.text("summary")}
                placeholder="What this model is for, and what planning decision it should support."
              />
            </GuidedFlowRow>
          </>
        ),
      },
      {
        id: "anchor",
        title: "Planning context",
        hint: "Choose a primary project, a scenario set, or both so this model stays connected to its planning work.",
        check: (values) =>
          values.projectId || values.scenarioSetId
            ? null
            : { field: "projectId", message: "Choose a primary project or scenario set before continuing." },
        fields: [
          { name: "projectId", label: "a project" },
          { name: "scenarioSetId", label: "a scenario set" },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow flow={flow} name="projectId" label="Primary project">
              <select className={selectClassName} {...flow.text("projectId")}>
                <option value="">No primary project</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              {projectsReadFailed ? (
                <p
                  className="text-label text-amber-700 dark:text-amber-300"
                  data-testid="model-creator-projects-unreadable"
                >
                  This workspace&apos;s project list could not be read, so this picker may be
                  missing projects. An empty list here does not mean there are none.
                </p>
              ) : null}
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="scenarioSetId" label="Primary scenario set">
              <select className={selectClassName} {...flow.text("scenarioSetId")}>
                <option value="">No primary scenario set</option>
                {scenarioSets.map((scenarioSet) => (
                  <option key={scenarioSet.id} value={scenarioSet.id}>
                    {scenarioSet.title}
                  </option>
                ))}
              </select>
              {scenarioSetsReadFailed ? (
                <p
                  className="text-label text-amber-700 dark:text-amber-300"
                  data-testid="model-creator-scenario-sets-unreadable"
                >
                  This workspace&apos;s scenario sets could not be read, so this picker may be
                  missing sets. An empty list here does not mean there are none.
                </p>
              ) : null}
            </GuidedFlowRow>
          </>
        ),
      },
      {
        id: "kind",
        title: "Model type",
        hint: "You can change both of these later.",
        fields: [
          { name: "modelFamily", label: "a model family" },
          { name: "status", label: "a status" },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow flow={flow} name="modelFamily" label="Model family">
              <select className={selectClassName} {...flow.text("modelFamily")}>
                {MODEL_FAMILY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </GuidedFlowRow>
            <GuidedFlowRow
              flow={flow}
              name="status"
              label="Status"
              hint="Select the current stage of development. Status alone does not establish model accuracy."
            >
              <select className={selectClassName} {...flow.text("status")}>
                {MODEL_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </GuidedFlowRow>
          </>
        ),
      },
      {
        id: "provenance",
        title: "Model notes",
        hint: "All optional. It is the sort of thing you will wish somebody had written down in two years.",
        fields: [
          { name: "configVersion", label: "a config version", maxLength: 120 },
          { name: "ownerLabel", label: "who runs it", maxLength: 160 },
          { name: "horizonLabel", label: "a horizon year", maxLength: 160 },
          { name: "assumptionsSummary", label: "assumptions", maxLength: 4000 },
          { name: "inputSummary", label: "inputs", maxLength: 4000 },
          { name: "outputSummary", label: "outputs", maxLength: 4000 },
        ],
        render: (flow) => (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <GuidedFlowRow flow={flow} name="configVersion" label="Config version">
                <Input {...flow.text("configVersion")} placeholder="abm-v1.3 / demand-2045-r02" />
              </GuidedFlowRow>
              <GuidedFlowRow flow={flow} name="ownerLabel" label="Model manager">
                <Input {...flow.text("ownerLabel")} placeholder="Modeling team / operator" />
              </GuidedFlowRow>
            </div>
            <GuidedFlowRow flow={flow} name="horizonLabel" label="Horizon year or analysis window">
              <Input {...flow.text("horizonLabel")} placeholder="2045 adopted RTP horizon" />
            </GuidedFlowRow>
            <GuidedFlowRow
              flow={flow}
              name="assumptionsSummary"
              label="Assumptions"
              hint="Note the calibration method, policy assumptions and any limits on using the results."
            >
              <Textarea
                {...flow.text("assumptionsSummary")}
                placeholder="Calibration basis, scenario knobs, policy assumptions, or configuration caveats."
              />
            </GuidedFlowRow>
            <div className="grid gap-4 sm:grid-cols-2">
              <GuidedFlowRow flow={flow} name="inputSummary" label="Model inputs">
                <Textarea
                  {...flow.text("inputSummary")}
                  placeholder="Networks, land use, demand inputs, policy knobs, or linked dataset basis."
                />
              </GuidedFlowRow>
              <GuidedFlowRow flow={flow} name="outputSummary" label="Expected outputs">
                <Textarea
                  {...flow.text("outputSummary")}
                  placeholder="What outputs should exist, where they are cited, and what is still pending."
                />
              </GuidedFlowRow>
            </div>
          </>
        ),
      },
    ],
    [projects, projectsReadFailed, scenarioSets, scenarioSetsReadFailed]
  );

  const flow = useGuidedFlow<ModelCreatorValues>({
    id: "create-model",
    title: "New model record",
    submitLabel: "Create the model record",
    initialValues: { ...INITIAL_VALUES, projectId: validInitialProjectId },
    steps,
    onSubmit: async (values) => {
      // Unchanged from the inline form, deliberately: same route, same keys,
      // same "" → undefined so a blank optional field stays absent.
      const response = await fetch("/api/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: values.title,
          projectId: values.projectId || undefined,
          scenarioSetId: values.scenarioSetId || undefined,
          modelFamily: values.modelFamily,
          status: values.status,
          configVersion: values.configVersion || undefined,
          ownerLabel: values.ownerLabel || undefined,
          horizonLabel: values.horizonLabel || undefined,
          summary: values.summary || undefined,
          assumptionsSummary: values.assumptionsSummary || undefined,
          inputSummary: values.inputSummary || undefined,
          outputSummary: values.outputSummary || undefined,
        }),
      });

      const payload = (await response.json()) as CreateResponse;
      if (!response.ok) {
        throw new Error(payload.error || "Failed to create model");
      }

      router.refresh();
      router.push(`/models/${payload.modelId}`);
    },
  });

  // Only the trigger and the flow. The models page mounts this in its page
  // header, so "New model record" opens the questions directly instead of
  // scrolling to a card that held a second button.
  return (
    <>
      {/* The secondary action on its page. Starting a project comparison is the
          primary one: that is the guided path, and it creates the model record
          a planner needs along the way. */}
      <Button type="button" variant="outline" onClick={flow.open} data-testid="model-creator-open">
        <Plus className="h-4 w-4" aria-hidden="true" />
        New model record
      </Button>
      <GuidedFlow flow={flow} />
    </>
  );
}

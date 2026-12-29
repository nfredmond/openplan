"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus2, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  GuidedFlow,
  GuidedFlowRow,
  useGuidedFlow,
  type GuidedFlowStep,
} from "@/components/ui/guided-flow";
import { CLOSES_BEFORE_OPENS_MESSAGE, closesBeforeOpens } from "@/lib/grants/deadline-edit";
import { readTypedAmount } from "@/lib/money/typed-amount";
import { FUNDING_OPPORTUNITY_STATUS_OPTIONS } from "@/lib/programs/catalog";
import { UTC_TIME_ZONE, workspaceZoneLabel, typedInstant, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

type ProgramOption = {
  id: string;
  title: string;
};

type ProjectOption = {
  id: string;
  name: string;
};

const selectClassName = "module-select";

type OpportunityValues = {
  opportunityTitle: string;
  pursuitKind: "grant" | "proposal";
  solicitationNumber: string;
  submissionFormatNote: string;
  questionsDueAt: string;
  status: (typeof FUNDING_OPPORTUNITY_STATUS_OPTIONS)[number]["value"];
  programId: string;
  projectId: string;
  agencyName: string;
  ownerLabel: string;
  cadenceLabel: string;
  expectedAwardAmount: string;
  opensAt: string;
  closesAt: string;
  decisionDueAt: string;
  summary: string;
};

/**
 * Thirteen fields, on three different surfaces — the programs index, a program
 * cycle, and the grants board — each of them opening with the form already
 * expanded. Three steps behind a button now.
 *
 * WHAT DID NOT CHANGE. Same POST to `/api/funding-opportunities`, same keys,
 * same `"" → undefined`, and what the solicitation sets still only travels for a
 * PROPOSAL and still arrives trimmed: a grant has no solicitation number, and
 * sending one would put a value in a column the pursuit kind says nothing
 * belongs in.
 *
 * THE TWO SYNC EFFECTS ARE GONE, AND NOTHING WAS LOST. They existed to push
 * `defaultProgramId`/`defaultProjectId` into state when the props changed —
 * navigating between programs, for instance. `flow.open()` starts from
 * `initialValues`, which is built from the CURRENT props on every render, so
 * opening the flow already picks up today's defaults. An effect that copies a
 * prop into state is exactly what a flow that seeds at open time does not need.
 *
 * AN AMOUNT THAT IS NOT A NUMBER SAYS SO. The step reads the box with
 * `readTypedAmount` and refuses a wrong entry before submitting. Read loosely,
 * "1,000,000" was once saved with no expected award and later as 1, with
 * nothing telling the planner. The payload carries the same reading.
 *
 * THE DATES ARE ON THE WORKSPACE'S CLOCK, AND SAY SO. They were read on the
 * browser's, so a 5 p.m. deadline typed two zones west of the workspace was
 * saved, and then shown, as 7 p.m.
 */
export function FundingOpportunityCreator({
  programs,
  projects,
  defaultProgramId,
  defaultProjectId,
  calendar,
  compact = false,
  title = "New funding opportunity",
  description = "Record active and upcoming grant or formula opportunities and their linked projects and programs.",
}: {
  programs: ProgramOption[];
  projects: ProjectOption[];
  /** The workspace's calendar. The three dates are entered on its clock, or on UTC without one. */
  calendar: WorkspaceCalendar | null;
  defaultProgramId?: string | null;
  defaultProjectId?: string | null;
  title?: string;
  compact?: boolean;
  description?: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const timeZone = calendar?.timeZone ?? UTC_TIME_ZONE;
  const zoneLabel = workspaceZoneLabel(calendar);

  const steps = useMemo<GuidedFlowStep<OpportunityValues>[]>(
    () => [
      {
        id: "what",
        title: "Opportunity details",
        hint: "What it is called, whether you are chasing a grant or answering a solicitation.",
        fields: [
          {
            name: "opportunityTitle",
            label: "a name",
            maxLength: 160,
            required: true,
            requiredMessage: "Give the opportunity a name before you log it.",
          },
          { name: "pursuitKind", label: "a pursuit kind" },
          { name: "status", label: "a status" },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow flow={flow} name="opportunityTitle" label="Opportunity name">
              <Input
                {...flow.text("opportunityTitle")}
                placeholder="Safe Streets and Roads for All: planning grant"
              />
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="pursuitKind" label="Opportunity type">
              <select className={selectClassName} {...flow.text("pursuitKind")}>
                <option value="grant">A grant we are going for</option>
                <option value="proposal">A proposal answering a solicitation</option>
              </select>
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="status" label="Opportunity status">
              <select className={selectClassName} {...flow.text("status")}>
                {FUNDING_OPPORTUNITY_STATUS_OPTIONS.map((option) => (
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
        // ONLY A PROPOSAL HAS A SOLICITATION NUMBER, so this step appears only
        // for one. It is a step rather than a conditional row because the flow
        // checks that every field a step DECLARES renders a control — a guard
        // that caught this exact mistake when the row was hidden inside the
        // first step while still being declared by it.
        id: "solicitation",
        title: "Solicitation reference",
        hint: "Optional, from the solicitation document itself.",
        when: (values) => values.pursuitKind === "proposal",
        fields: [
          { name: "solicitationNumber", label: "a solicitation number", maxLength: 160 },
          { name: "submissionFormatNote", label: "format rules", maxLength: 4000 },
          { name: "questionsDueAt", label: "a questions deadline" },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow flow={flow} name="solicitationNumber" label="Solicitation number">
              <Input {...flow.text("solicitationNumber")} placeholder="RFP-2026-014" />
            </GuidedFlowRow>
            <GuidedFlowRow flow={flow} name="submissionFormatNote" label="Format rules">
              <Textarea {...flow.text("submissionFormatNote")} placeholder="Portal upload, 20-page limit" />
            </GuidedFlowRow>
            <GuidedFlowRow flow={flow} name="questionsDueAt" label={`Questions due (${zoneLabel})`}>
              <Input {...flow.text("questionsDueAt")} type="datetime-local" />
            </GuidedFlowRow>
          </>
        ),
      },
      {
        id: "whose",
        title: "Program, project and responsibility",
        hint: "All optional. Linking it now means the program and project pages can find it later.",
        fields: [
          { name: "programId", label: "a program" },
          { name: "projectId", label: "a project" },
          { name: "agencyName", label: "an agency", maxLength: 160 },
          { name: "ownerLabel", label: "an owner", maxLength: 160 },
        ],
        render: (flow) => (
          <>
            <GuidedFlowRow flow={flow} name="programId" label="Program">
              <select className={selectClassName} {...flow.text("programId")}>
                <option value="">No linked program</option>
                {programs.map((program) => (
                  <option key={program.id} value={program.id}>
                    {program.title}
                  </option>
                ))}
              </select>
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="projectId" label="Project">
              <select className={selectClassName} {...flow.text("projectId")}>
                <option value="">No linked project</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="agencyName" label="Issuing agency">
              <Input {...flow.text("agencyName")} placeholder="US Department of Transportation" />
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="ownerLabel" label="Lead contact">
              <Input {...flow.text("ownerLabel")} placeholder="Grants lead" />
            </GuidedFlowRow>
          </>
        ),
      },
      {
        id: "money",
        title: "Expected award and dates",
        hint: "All optional, and easy to fill in from the opportunity's own page later.",
        fields: [
          { name: "expectedAwardAmount", label: "an expected award" },
          { name: "cadenceLabel", label: "a cadence", maxLength: 160 },
          { name: "opensAt", label: "an opening date" },
          { name: "closesAt", label: "a closing date" },
          { name: "decisionDueAt", label: "a decision date" },
          { name: "summary", label: "a summary", maxLength: 4000 },
        ],
        check: (values) => {
          // Read strictly: `parseFloat` took "1,000,000" as 1 and saved it.
          const amount = readTypedAmount(values.expectedAwardAmount, "expected award");
          if (!amount.ok) return { field: "expectedAwardAmount", message: amount.message };
          return closesBeforeOpens(values) ? { field: "closesAt", message: CLOSES_BEFORE_OPENS_MESSAGE } : null;
        },
        render: (flow) => (
          <>
            <GuidedFlowRow
              flow={flow}
              name="expectedAwardAmount"
              label="Expected award"
              hint="For example, $250,000."
            >
              <Input {...flow.text("expectedAwardAmount")} placeholder="250000" />
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="cadenceLabel" label="Application frequency">
              <Input {...flow.text("cadenceLabel")} placeholder="Annual notice of funding" />
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="opensAt" label={`Opens (${zoneLabel})`}>
              <Input {...flow.text("opensAt")} type="datetime-local" />
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="closesAt" label={`Closes (${zoneLabel})`}>
              <Input {...flow.text("closesAt")} type="datetime-local" />
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="decisionDueAt" label={`Decision expected (${zoneLabel})`}>
              <Input {...flow.text("decisionDueAt")} type="datetime-local" />
            </GuidedFlowRow>

            <GuidedFlowRow flow={flow} name="summary" label="Opportunity summary">
              <Textarea
                {...flow.text("summary")}
                placeholder="What this opportunity would fund, and what makes it a fit."
              />
            </GuidedFlowRow>
          </>
        ),
      },
    ],
    [programs, projects, zoneLabel]
  );

  const flow = useGuidedFlow<OpportunityValues>({
    id: "create-funding-opportunity",
    title,
    submitLabel: "Log the opportunity",
    // Built from the CURRENT props, so opening the flow picks up today's
    // defaults without an effect copying props into state.
    initialValues: {
      opportunityTitle: "",
      pursuitKind: "grant",
      solicitationNumber: "",
      submissionFormatNote: "",
      questionsDueAt: "",
      status: "upcoming",
      programId: defaultProgramId ?? "",
      projectId: defaultProjectId ?? "",
      agencyName: "",
      ownerLabel: "",
      cadenceLabel: "",
      expectedAwardAmount: "",
      opensAt: "",
      closesAt: "",
      decisionDueAt: "",
      summary: "",
    },
    steps,
    onSubmit: async (values) => {
      // Unchanged from the inline form, deliberately: same route, same keys,
      // and what the solicitation sets still travels only for a proposal, trimmed.
      // The step's check has already refused a wrong amount. This keeps one from leaving as blank.
      const expectedAward = readTypedAmount(values.expectedAwardAmount, "expected award");
      if (!expectedAward.ok) throw new Error(expectedAward.message);
      const response = await fetch("/api/funding-opportunities", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          programId: values.programId || undefined,
          projectId: values.projectId || undefined,
          title: values.opportunityTitle,
          pursuitKind: values.pursuitKind,
          ...(values.pursuitKind === "proposal"
            ? {
                solicitationNumber: values.solicitationNumber.trim() || undefined,
                submissionFormatNote: values.submissionFormatNote.trim() || undefined,
                questionsDueAt: typedInstant(values.questionsDueAt, timeZone, "when questions are due") ?? undefined,
              }
            : {}),
          status: values.status,
          agencyName: values.agencyName || undefined,
          ownerLabel: values.ownerLabel || undefined,
          cadenceLabel: values.cadenceLabel || undefined,
          expectedAwardAmount: expectedAward.value ?? undefined,
          opensAt: typedInstant(values.opensAt, timeZone, "when it opens") ?? undefined,
          closesAt: typedInstant(values.closesAt, timeZone, "when it closes") ?? undefined,
          decisionDueAt: typedInstant(values.decisionDueAt, timeZone, "the expected decision") ?? undefined,
          summary: values.summary || undefined,
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to create funding opportunity");
      }

      setMessage("Funding opportunity saved.");
      router.refresh();
    },
  });

  const controls = (
    <>
        <Button
          type="button"
          onClick={() => {
            setMessage(null);
            flow.open();
          }}
          data-testid="funding-opportunity-creator-open"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {title}
        </Button>
        {message ? (
          <p
            className="text-sm text-emerald-700 dark:text-emerald-300"
            data-testid="funding-opportunity-saved"
          >
            {message}
          </p>
        ) : null}
      <GuidedFlow flow={flow} />
    </>
  );
  if (compact) return <div className="flex flex-wrap items-center gap-3">{controls}</div>;

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">{title}</h2>
          <p className="module-section-description">{description}</p>
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
          <CalendarPlus2 className="h-5 w-5" />
        </span>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">{controls}</div>
    </article>
  );
}

import { AlertTriangle, Info } from "lucide-react";
import { OperatorDetail } from "@/components/ui/read-failure-notice";
import type { DeploymentHealth } from "@/lib/config/deployment-health";
import { integrationProvider } from "@/lib/integrations/providers";
import { getManagedRunModeDefinition, WORKER_EXECUTED_RUN_MODE_KEYS } from "@/lib/models/run-modes";
import {
  evaluateWorkerHealthLaunchGate,
  type ModelingWorkerHealth,
  type WorkerHealthLaunchGate,
} from "@/lib/models/worker-health";

type OffLine = { key: string; label: string; text: string; ownKey?: boolean };

/**
 * Tells a workspace owner what is off on this server and what that means for
 * their work, so an empty map or an empty equity layer is never mistaken for
 * "there is no data for my area".
 *
 * ONE SHORT LINE EACH, THEN ONE CONTROL. The reader may be a planner on a server
 * somebody else runs. Every setting name, worker report and fix is folded into
 * the single disclosure at the end, for whoever does run it. The exception is
 * what the owner can fix alone: a service that takes a workspace's own key links
 * to the Integration keys panel on this page.
 */
export function DeploymentHealthPanel({
  health,
  workerHealth,
  canSaveWorkspaceKeys,
}: {
  health: DeploymentHealth;
  workerHealth: ModelingWorkerHealth;
  /** Whether this server can store a key a workspace adds for itself. */
  canSaveWorkspaceKeys: boolean;
}) {
  const gates = WORKER_EXECUTED_RUN_MODE_KEYS.map((key) => ({
    label: getManagedRunModeDefinition(key).label,
    gate: evaluateWorkerHealthLaunchGate(key, workerHealth),
  }));
  const off: OffLine[] = [
    ...health.problems.flatMap(({ key, label, detail }) =>
      detail
        ? [{ key, label, text: detail, ownKey: canSaveWorkspaceKeys && integrationProvider(key)?.workspaceConfigurable }]
        : []
    ),
    ...newRunLines(gates),
  ];
  const attention = health.status === "blocked" || gates.some(({ gate }) => gate.blocked);
  const Icon = attention ? AlertTriangle : Info;

  return (
    <section
      className={
        attention
          ? "rounded-xl border border-amber-400/60 bg-amber-50/60 p-5 dark:border-amber-900/60 dark:bg-amber-950/20"
          : "rounded-xl border border-border/70 p-5"
      }
      aria-label="Server checks"
    >
      <div className="flex items-start gap-2">
        <Icon
          aria-hidden="true"
          className={`mt-0.5 h-4 w-4 flex-shrink-0 ${attention ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}
        />
        <h2 className="text-sm font-semibold text-foreground">
          {off.length > 0
            ? "Off or limited on this server"
            : health.problems.length > 0
              ? "Nothing is off for your work, but a server setting needs attention"
              : "Server checks found nothing off"}
        </h2>
      </div>

      {off.length > 0 ? (
        <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
          {off.map((line) => (
            <li key={line.key}>
              <span className="font-medium text-foreground">{line.label}:</span> {line.text}
              {line.ownKey ? (
                <>
                  {" "}
                  <a href="#workspace-integrations" className="underline underline-offset-2 hover:text-foreground">
                    Add your own key
                  </a>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <OperatorDetail className="mt-3 text-muted-foreground [overflow-wrap:anywhere]">
        {health.problems.map((check) =>
          check.remedy ? (
            <p key={check.key}>
              <span className="font-medium text-foreground">{check.label}:</span> {check.remedy}
            </p>
          ) : null
        )}
        {[workerHealth.aequilibrae, workerHealth.activitysim].map((worker) => (
          <p key={worker.kind} data-worker-state={worker.state}>
            <span className="font-medium text-foreground">
              {worker.kind === "aequilibrae" ? "AequilibraE" : "ActivitySim"} worker:
            </span>{" "}
            {worker.reason}
          </p>
        ))}
      </OperatorDetail>
    </section>
  );
}

/**
 * What happens to a new run of each type that needs a modeling worker, read from
 * the gate the launch button uses. One line when both types get the same answer.
 */
function newRunLines(gates: { label: string; gate: WorkerHealthLaunchGate }[]): OffLine[] {
  const lines: OffLine[] = [];
  for (const { label, gate } of gates) {
    const text = newRunText(gate);
    if (!text) continue;
    const same = lines.find((line) => line.text === text);
    if (same) same.label = `${same.label} and ${label}`;
    else lines.push({ key: label, label, text });
  }
  return lines;
}

function newRunText(gate: WorkerHealthLaunchGate): string | null {
  if (gate.acknowledgementKey) return "New runs ask you to confirm first, because the modeling service is not reporting.";
  if (gate.blocked) return "New runs are refused.";
  if (gate.states.every((worker) => worker.state === "fresh")) return null;
  return "New runs may wait and then fail, because the modeling service they need is not confirmed ready.";
}

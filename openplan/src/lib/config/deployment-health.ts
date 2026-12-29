/**
 * DEPLOYMENT HEALTH — what this installation of OpenPlan cannot currently do,
 * and why.
 *
 * WHY THIS EXISTS
 *   OpenPlan's posture is that any agency can run it unaided. The failure mode
 *   that quietly breaks that promise is not a crash — it is a feature that
 *   returns NOTHING because a key was never set, and says nothing about it. A
 *   planner sees an empty equity layer and concludes their county has no data;
 *   the truth is that `CENSUS_API_KEY` is absent. "Empty" and "not configured"
 *   look identical from the outside, and only one of them is honest.
 *
 *   The codebase already refuses this elsewhere — Safety states plainly that
 *   CCRS is California-only rather than returning an empty result; the county
 *   onramp reports `deliveryMode: "prepared"` when no worker URL is set. This
 *   module generalizes that: every capability that can be switched off by
 *   configuration says so, in terms of what a planner loses.
 *
 * TWO RULES
 *   1. NO SECRETS IN, NO SECRETS OUT. This module takes BOOLEANS, never token
 *      strings. The caller resolves presence and validity (via
 *      `resolvePublicMapboxToken` / `hasInvalidPublicMapboxToken`) and passes
 *      the verdict. The module therefore cannot echo a key even by accident —
 *      it has never seen one. This is a structural guarantee, not a discipline.
 *
 *   2. TWO READERS, KEPT APART. `detail` is for the planner: one short line on
 *      what is off and what that means for their work, with no setting named.
 *      `remedy` is for whoever runs the server: the diagnosis, the variable
 *      names and the fix. The panel folds every `remedy` behind one control.
 *
 * PURE — no I/O, no `process.env`, no clock. Facts come in, verdicts come out,
 * so every branch is unit-testable without stubbing an environment.
 */

export type DeploymentCheckStatus = "pass" | "warn" | "fail";

export type DeploymentCheck = {
  key: string;
  label: string;
  status: DeploymentCheckStatus;
  /** What a planner loses, or null when only the operator has something to do. */
  detail: string | null;
  /** What an operator would do about it, or null when nothing is required. */
  remedy: string | null;
};

/**
 * `blocked` — a core surface cannot function at all.
 * `degraded` — the app works, but a named capability returns nothing.
 * `ready`    — nothing configuration-dependent is currently switched off.
 */
export type DeploymentHealthStatus = "ready" | "degraded" | "blocked";

export type DeploymentHealth = {
  status: DeploymentHealthStatus;
  checks: DeploymentCheck[];
  /** Checks that are not passing, most severe first — what a surface renders. */
  problems: DeploymentCheck[];
};

/**
 * The variable an operator sets to declare whether this deployment runs the
 * AequilibraE modeling worker. Lives here, beside the check that reports it, so
 * the name exists in exactly one place; `deployment-health-facts.ts` reads it.
 */
export const MODELING_WORKER_DECLARATION_ENV = "OPENPLAN_MODELING_WORKER";

/**
 * The OTHER way to give this deployment modeling compute: a worker OpenPlan
 * PUSHES to, rather than one that polls. These names live here for the same
 * reason the declaration's does — the remedies below have to print them, and a
 * variable name spelt two ways is an operator sent looking for something that
 * does not exist. `run-dispatch.ts` imports them and does the pushing.
 *
 * Unlike the declaration, a push endpoint is not merely a statement: OpenPlan
 * calls it at launch and gets an answer or a failure, which is the first thing
 * in this lane that is genuinely OBSERVED rather than declared or inferred. It
 * still says nothing about whether the worker can finish what it accepted.
 */
export const MODELING_WORKER_URL_ENV = "OPENPLAN_MODELING_WORKER_URL";
export const MODELING_WORKER_TOKEN_ENV = "OPENPLAN_MODELING_WORKER_TOKEN";

/**
 * What this deployment SAYS about the modeling worker — never what OpenPlan has
 * checked. Durable worker heartbeats are reduced separately because they are
 * observations, while this remains the declaration and run-history fallback
 * used across a deploy/migrate or older-worker window.
 *
 * The AequilibraE worker CAN be a poller: it reads queued runs out of Postgres
 * and has no URL to probe. Current workers write durable heartbeats; older
 * workers do not, so this declaration still covers a worker configured with no
 * URL during the compatibility window.
 *
 * A deployment may now ALSO give the modeling worker a URL and token
 * (`MODELING_WORKER_URL_ENV`), in which case OpenPlan pushes each run to it and
 * gets a real answer at launch. That does not make this declaration obsolete —
 * a polling worker is still a supported, and simpler, configuration, and a
 * deployment that runs one has nothing to point a URL at.
 *
 * `undeclared` is the default and is deliberately NOT the same as `absent`.
 * Every deployment that already runs a worker has never set this variable, so
 * reading silence as "there is no worker" would refuse launches that work today
 * — and it would be a confident claim drawn from no evidence at all, which is
 * the failure this module exists to prevent. Silence means "nobody has said",
 * and callers fall back to inferring from run history, claiming nothing more.
 *
 * `unrecognized` exists so a typo cannot become a silent `undeclared`. A value
 * OpenPlan does not understand is reported to the operator rather than guessed
 * at in either direction.
 */
export type ModelingWorkerDeclaration = "deployed" | "absent" | "undeclared" | "unrecognized";

export type DeploymentHealthFacts = {
  mapbox: {
    /** A usable public token (`pk.`) was found under either accepted name. */
    hasValidToken: boolean;
    /** A token was set but is not a public token — e.g. a secret `sk.` key. */
    hasInvalidToken: boolean;
    /**
     * `NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL` names a loadable MapLibre style, so
     * maps draw without a Mapbox key.
     * Optional so older fact builders read as "no open style".
     */
    hasOpenStyle?: boolean;
  };
  censusApiKeyPresent: boolean;
  anthropicApiKeyPresent: boolean;
  pdfRendering: {
    /** A browser rendering engine can be reached from this deployment. */
    browserEngineAvailable: boolean;
  };
  modelingWorker: {
    /** What the operator has declared, if anything. Never an observation. */
    declaration: ModelingWorkerDeclaration;
    /** Runs currently queued or running for this workspace. */
    nonTerminalRunCount: number;
    /** Of those, how many have stopped making progress (see run-liveness). */
    stalledRunCount: number;
    /**
     * Whether this deployment can PUSH a run at a worker instead of waiting for
     * one to poll. Configuration, resolved from env by the facts loader — the
     * booleans-only rule holds, so no URL and no token reaches this module.
     */
    pushDispatch: {
      /** A usable endpoint AND token are configured. */
      configured: boolean;
      /**
       * Set when a push endpoint was evidently INTENDED and will not be used —
       * a URL with no token, a token with no URL, an unparseable URL. Reporting
       * "no push endpoint is configured" in that state would be true to the
       * letter and false to the operator, who believes they configured one.
       */
      configurationProblem: string | null;
    };
  };
};

const SEVERITY: Record<DeploymentCheckStatus, number> = { fail: 0, warn: 1, pass: 2 };

/** Census and AI keys can also be saved by one workspace, for itself. */
const WORKSPACE_KEY_ROUTE =
  "each workspace can add its own key under Integration keys on this page, which needs OPENPLAN_INTEGRATION_KEY_SECRET set";

/** Nothing is off, so there is nothing to say to either reader. */
function passed(key: string, label: string): DeploymentCheck {
  return { key, label, status: "pass", detail: null, remedy: null };
}

/**
 * Maps are the substrate of nearly every OpenPlan surface, so having none at
 * all is a `fail` rather than a `warn`. An open style is a partial answer: every
 * map picks its library through `lib/maps/map-engine.ts` and draws, but the
 * satellite background is a Mapbox style and the public map's place search is
 * Mapbox's.
 */
function mapboxCheck(facts: DeploymentHealthFacts): DeploymentCheck {
  const base = { key: "mapbox", label: "Maps" } as const;
  const { hasValidToken, hasInvalidToken, hasOpenStyle } = facts.mapbox;
  if (hasValidToken) return passed(base.key, base.label);

  // Distinguishing these two matters: a present-but-wrong token is a paste
  // mistake with a specific fix, and reporting it as "missing" sends the
  // operator looking for something they believe they already did.
  const setToken = hasInvalidToken
    ? "The Mapbox token that is set is not a public token. Public tokens begin with 'pk.'. A secret token ('sk.') will not work in a browser and must not be published. Set NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN to the public token from your Mapbox account."
    : "No Mapbox token is set. Set NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN to a public Mapbox token.";
  const rebuild = "Rebuild afterwards: public settings are read when the app is built.";

  if (hasOpenStyle) {
    return {
      ...base,
      status: "warn",
      detail: "Maps draw on one street background: no satellite view, no place search on public maps.",
      remedy: `Maps use the open map style named in NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL. ${setToken} ${rebuild}`,
    };
  }

  return {
    ...base,
    status: "fail",
    detail: "No page can draw its map. Your saved work is not affected.",
    remedy: `${setToken} Or, with no account, set NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL to a public MapLibre style such as https://tiles.openfreemap.org/styles/liberty. ${rebuild}`,
  };
}

/**
 * `warn`, not `fail`: the app is fully usable without it, but these figures
 * come back empty rather than failing, which is exactly the silent emptiness
 * this module exists to name.
 */
function censusCheck(facts: DeploymentHealthFacts): DeploymentCheck {
  const base = { key: "census", label: "Census and equity data" } as const;
  if (facts.censusApiKeyPresent) return passed(base.key, base.label);

  return {
    ...base,
    status: "warn",
    detail: "Demographics and equity layers stay empty, even where the Census has data.",
    remedy:
      `Set CENSUS_API_KEY. The key is free from the U.S. Census Bureau (api.census.gov/data/key_signup.html). Or ${WORKSPACE_KEY_ROUTE}.`,
  };
}

function anthropicCheck(facts: DeploymentHealthFacts): DeploymentCheck {
  const base = { key: "anthropic", label: "AI assistance" } as const;
  if (facts.anthropicApiKeyPresent) return passed(base.key, base.label);

  return {
    ...base,
    status: "warn",
    detail: "AI drafting, comment summaries, translation and the assistant are off.",
    remedy:
      `Set ANTHROPIC_API_KEY to an Anthropic API key, and in a production build also set OPENPLAN_SHARED_AI_KEY=allow. Leave that unset on a deployment with public signup: ${WORKSPACE_KEY_ROUTE}.`,
  };
}

/**
 * This check describes the worker as DECLARED, INFERRED, or, where the
 * deployment configures a push endpoint, ANSWERED AT LAUNCH. Durable heartbeat
 * observations are loaded separately; they do not belong in this
 * configuration-only function.
 *
 * WHAT A PLANNER IS TOLD. Only that runs have stopped, which is all this check
 * can see that touches their work. Whether a NEW run would start is the launch
 * gate's answer (`evaluateWorkerHealthLaunchGate`), and the panel says that
 * from the gate itself, so this check never answers it a second way.
 * Every other finding here is a setting only the operator can correct, so its
 * `detail` is null and `remedy` carries the diagnosis.
 *
 * Observed run history outranks the declaration, in both directions, because a
 * declaration is a statement made once and evidence is what is happening now: a
 * worker that was declared and then retired must not keep vouching for itself.
 * A configured endpoint is not a heartbeat either, so nothing here claims the
 * worker behind it is up.
 */
function modelingWorkerCheck(facts: DeploymentHealthFacts): DeploymentCheck {
  const { declaration, nonTerminalRunCount, stalledRunCount, pushDispatch } = facts.modelingWorker;
  const base = { key: "modeling-worker", label: "Model runs" } as const;
  const operatorOnly = (remedy: string): DeploymentCheck => ({ ...base, status: "warn", detail: null, remedy });

  /**
   * Both free ways to give this deployment modeling compute. A remedy that names
   * only the long-lived poller is no answer for a platform that scales to zero.
   */
  const executionOptions = pushDispatch.configured
    ? `OpenPlan pushes each worker-backed run to ${MODELING_WORKER_URL_ENV} and records at launch whether it was accepted.`
    : `To run models, either run the worker as a long-lived poller (workers/aequilibrae_worker/DEPLOY.md), or run it behind its HTTP trigger and set ${MODELING_WORKER_URL_ENV} and ${MODELING_WORKER_TOKEN_ENV} so OpenPlan pushes each run to it.`;

  // Runs that have stopped moving are the strongest signal available, so they
  // are read first whatever the declaration says.
  if (stalledRunCount > 0) {
    const diagnosis =
      declaration === "deployed"
        ? `This deployment declares that an AequilibraE worker runs against it, and this run history disagrees. Check that the worker process is running and pointed at this deployment's own Supabase project, and read its logs (workers/aequilibrae_worker/DEPLOY.md). If the worker was retired, set ${MODELING_WORKER_DECLARATION_ENV} to "absent".`
        : declaration === "absent"
          ? `This deployment declares that it runs no AequilibraE worker, so the run reaper will fail these runs. Once a worker runs, set ${MODELING_WORKER_DECLARATION_ENV} to "deployed" so launches stop being refused.`
          : `A worker-backed run executes only where a worker claims it. Check that the worker is pointed at this deployment's own Supabase project and read its logs. Set ${MODELING_WORKER_DECLARATION_ENV} to "deployed" or "absent" so the launch controls can answer before a run is queued.`;
    return {
      ...base,
      status: "fail",
      detail: `${stalledRunCount} model run${stalledRunCount === 1 ? " has" : "s have"} stopped making progress and may never finish.`,
      remedy: `${diagnosis} ${executionOptions}`,
    };
  }

  // A push endpoint that was evidently meant and cannot be used. Reported ahead
  // of the declaration branches because it is the one thing here an operator can
  // fix with certainty.
  if (pushDispatch.configurationProblem) {
    return operatorOnly(`${pushDispatch.configurationProblem} ${executionOptions}`);
  }

  if (declaration === "absent") {
    // The deployment says one thing and its configuration does another. Neither
    // is observed, so neither may be silently preferred. A push-only operator
    // must not be told to answer `deployed`: the variable states whether
    // anything POLLS the queue, so UNSET is the only answer that is both true
    // and lets the pool work.
    if (pushDispatch.configured) {
      return operatorOnly(
        `${MODELING_WORKER_DECLARATION_ENV} says no AequilibraE worker runs here, and ${MODELING_WORKER_URL_ENV} names one to push runs to. They disagree, and worker-backed launches are refused meanwhile. If runs are only ever pushed, unset ${MODELING_WORKER_DECLARATION_ENV}. If a worker also polls this deployment, set it to "deployed". If neither, remove ${MODELING_WORKER_URL_ENV}.`
      );
    }

    // Runs that are queued and not yet stale look the same whether a worker is
    // serving them or nothing is, so this may not be reported as proof that a
    // worker exists.
    const inFlight =
      nonTerminalRunCount > 0
        ? ` ${nonTerminalRunCount} model run${nonTerminalRunCount === 1 ? " is" : "s are"} queued or running here, which is not evidence that a worker exists, only a sign that the declaration may be out of date.`
        : "";
    return operatorOnly(
      `This deployment declares that it runs no AequilibraE worker, so worker-backed launches are refused at the launch button.${inFlight} ${executionOptions} Then set ${MODELING_WORKER_DECLARATION_ENV} to "deployed" if the worker polls, or unset it if runs are only pushed.`
    );
  }

  if (declaration === "unrecognized") {
    return operatorOnly(
      `${MODELING_WORKER_DECLARATION_ENV} holds a value OpenPlan does not understand, so it is being ignored. Set it to "deployed" if an AequilibraE worker polls this deployment, or "absent" if none does. ${executionOptions}`
    );
  }

  // A push endpoint answers at launch, before a planner waits, so an undeclared
  // deployment that has one leaves no gap to report.
  if (declaration === "deployed" || pushDispatch.configured) return passed(base.key, base.label);

  return operatorOnly(
    `Nothing declares whether this deployment runs an AequilibraE worker, so a first run can queue, wait and fail before OpenPlan can warn anyone. Set ${MODELING_WORKER_DECLARATION_ENV} to "deployed" or "absent". ${executionOptions}`
  );
}

/**
 * `warn`, not `fail`: a complete PDF still comes out either way. What changes
 * is how it is typeset.
 */
function pdfRenderingCheck(facts: DeploymentHealthFacts): DeploymentCheck {
  const base = { key: "pdf-rendering", label: "PDF exports" } as const;
  if (facts.pdfRendering.browserEngineAvailable) return passed(base.key, base.label);

  return {
    ...base,
    status: "warn",
    detail: "PDFs keep every section but lose colors, charts, table lines and non-Latin text.",
    remedy:
      "Install Chrome or Chromium on the host and set CHROME_EXECUTABLE_PATH to its binary. " +
      "Deployments on Vercel or AWS Lambda get a bundled engine automatically and need no setup.",
  };
}

export function evaluateDeploymentHealth(facts: DeploymentHealthFacts): DeploymentHealth {
  const checks = [
    mapboxCheck(facts),
    censusCheck(facts),
    modelingWorkerCheck(facts),
    anthropicCheck(facts),
    pdfRenderingCheck(facts),
  ];

  const problems = checks
    .filter((check) => check.status !== "pass")
    .sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status]);

  const status: DeploymentHealthStatus = problems.some((check) => check.status === "fail")
    ? "blocked"
    : problems.length > 0
      ? "degraded"
      : "ready";

  return { status, checks, problems };
}

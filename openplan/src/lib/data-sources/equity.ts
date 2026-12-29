/**
 * ACS income + burden equity PROXY screening.
 *
 * This module applies transparent proxy thresholds to the tract-level ACS inputs
 * we already fetch (low income + burden indicators: poverty, minority
 * concentration, low vehicle access, transit dependency). It is a SCREENING
 * PROXY that runs anywhere ACS exists — it is deliberately NOT a federal
 * Justice40 / CEJST or California SB 535 designation.
 *
 * The real, official disadvantaged-community determination is a separate,
 * looked-up value: `federalJustice40` is injected by the caller from
 * `@/lib/data-sources/equity-designation`, and defaults to `not_determined` so
 * this module can never fabricate a designation from the income proxy. Keeping
 * the two apart is the whole point — the field name used to be `justice40Eligible`
 * and asserted a federal designation the code never actually computed.
 */

import { notDeterminedJustice40, type Justice40Determination } from "./equity-designation/types";

export type { Justice40Determination, Justice40Status } from "./equity-designation/types";

export interface EquityScreening {
  totalTracts: number;
  disadvantagedTracts: number;
  /**
   * Tracts whose proxy flag is unknown: no median income, or a low one beside
   * a burden count the ACS withheld. They are not in `disadvantagedTracts`, and
   * nothing says they would not be. A tract with nobody in it is not one.
   */
  unjudgedTracts: number;
  /**
   * Tracts where a count the ACS withheld could change the equity score. A
   * missing median is not one: the printed rule says that tract is not counted.
   */
  scoreUnjudgedTracts: number;
  /** Null when a count the ACS withheld could change it. */
  pctDisadvantaged: number | null;
  lowIncomeTracts: number;
  tractsWithoutReportedMedian: number;
  highPovertyTracts: number;
  highMinorityTracts: number;
  lowVehicleAccessTracts: number;
  highTransitDependencyTracts: number;
  burdenedLowIncomeTracts: number;
  /**
   * `linguisticallyIsolated` USED TO LIVE HERE, hardcoded `false`, with no
   * consumer anywhere in the app. It is deleted rather than left dormant.
   *
   * Limited English Proficiency is a real and legally load-bearing Title VI
   * factor — it is one of the four factors in the DOT LEP guidance — so a field
   * asserting `false` for every study area in the United States is not a
   * harmless stub. The moment anything rendered it, OpenPlan would publish "not
   * linguistically isolated" about places that are, under a Title VI heading.
   *
   * Measuring it needs ACS B16004 / C16002 (household language and English
   * proficiency), which this module does not fetch. When that lands it comes
   * back as a measured value with its own universe in `CensusMeasuredUniverses`,
   * never as a default.
   */
  ejIndicators: {
    lowIncome: boolean;
    highMinority: boolean;
    highPoverty: boolean;
    lowVehicleAccess: boolean;
    transitDependent: boolean;
  };
  title6Flags: string[];
  /**
   * Did ANY study-area tract trip the ACS income + burden proxy? This is the
   * honestly-named successor to the old `justice40Eligible` boolean: a proxy
   * signal, NOT a federal Justice40 designation. Null when none did and a
   * tract's flag is unknown.
   */
  proxyDisadvantagedFlag: boolean | null;
  /**
   * The real, looked-up federal Justice40 / CEJST determination (or an honest
   * `not_determined`). Never derived from the proxy above.
   */
  federalJustice40: Justice40Determination;
  equityScore: number;
  source: "proxy-census";
}

/**
 * The ACS income + burden proxy thresholds.
 *
 * EXPORTED, and the only copy. `census-geometry.ts` paints the same
 * `isDisadvantaged` flag onto the tract choropleth and used to carry its own
 * inline literals (`< 50000 && (>= 30 || >= 50 || >= 10 || >= 15)`) held in sync
 * with this table by nothing but a comment saying "same thresholds as
 * screenEquity". Two copies of one rule, in two files, is the divergence
 * CLAUDE.md names as a seam defect — and here it would have meant the map
 * shading a tract disadvantaged while the scorecard did not, with no way to see
 * which was wrong. `evaluateProxyDisadvantage` below is now the single
 * evaluator; changing a number here changes both surfaces or neither.
 */
export const EQUITY_PROXY_THRESHOLDS = {
  lowIncomeMedian: 50000,
  highPovertyPct: 30,
  highMinorityPct: 50,
  lowVehicleAccessPct: 10,
  transitDependencyPct: 15,
} as const;

const THRESHOLDS = EQUITY_PROXY_THRESHOLDS;

/**
 * How the equity screening score weighs four shares of a run's tracts: the
 * share the proxy flags, and the shares at or above the poverty, zero-vehicle
 * and transit commute lines. `screenEquity` multiplies by these and
 * `equityScoreMeaning` prints them, so the score and its explanation cannot
 * state different weights.
 */
export const EQUITY_SCORE_WEIGHTS = {
  proxyFlagged: 0.4,
  highPoverty: 0.2,
  lowVehicleAccess: 0.2,
  highTransitDependency: 0.2,
} as const;

/** "1 tract", "2 tracts", "1,204 tracts". */
export function tractCountPhrase(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "tract" : "tracts"}`;
}

/** The proxy's income line in dollars, read from the constant the calculation compares against. */
export function proxyLowIncomeLine(): string {
  return `$${THRESHOLDS.lowIncomeMedian.toLocaleString("en-US")}`;
}

/**
 * THE WORDS FOR WHAT THE PROXY COUNTS (KI-2026-11-16-111).
 *
 * An export printed "Low-income tracts (ACS proxy): 0" and an equity score of
 * 0.0 beside the name of a real tribal area, with nothing saying that the
 * count rests on a fixed income line or what the score adds up. A reader could
 * take the zero as a finding about the people who live there. The functions
 * below say what each number counts. They read the thresholds and weights
 * when they are called, from the same objects `evaluateProxyDisadvantage` and
 * `screenEquity` read, so a printed line cannot name a rule the code does not
 * apply. They state the rule only: nothing here describes a place or the
 * people in it.
 */

/** What makes a tract count as low-income here, and what a tract with no published median does. */
export function proxyLowIncomeRule(): string {
  return `A tract counts as low-income here when the ACS reports a median household income for it below ${proxyLowIncomeLine()}. A tract with no reported median is not counted.`;
}

/** The three burden lines the score also counts on their own, each with its threshold. */
function scoredBurdenLines(): { highPoverty: string; lowVehicleAccess: string; highTransitDependency: string } {
  return {
    highPoverty: `a poverty rate of ${THRESHOLDS.highPovertyPct} percent or more`,
    lowVehicleAccess: `${THRESHOLDS.lowVehicleAccessPct} percent or more of households without a vehicle`,
    highTransitDependency: `${THRESHOLDS.transitDependencyPct} percent or more of commuters using transit`,
  };
}

/** What makes the proxy flag a tract: the income line and at least one of the four burden lines. */
export function proxyFlagRule(): string {
  const burden = scoredBurdenLines();
  return `The proxy flags a tract when its median household income is below ${proxyLowIncomeLine()} and at least one of these holds: ${burden.highPoverty}, a minority population share of ${THRESHOLDS.highMinorityPct} percent or more, ${burden.lowVehicleAccess}, or ${burden.highTransitDependency}.`;
}

/**
 * What the equity screening score adds up, and what a low value does and does
 * not mean. The score is a weighted sum of shares of tracts, so a low score
 * says few tracts met the proxy's fixed lines. It says nothing else.
 */
export function equityScoreMeaning(): string {
  const burden = scoredBurdenLines();
  const weight = (value: number) => `${Math.round(value * 100)} percent`;
  return (
    `The equity screening score adds four shares of the run's tracts: ${weight(EQUITY_SCORE_WEIGHTS.proxyFlagged)} of the share the ACS proxy flags, ` +
    `${weight(EQUITY_SCORE_WEIGHTS.highPoverty)} of the share with ${burden.highPoverty}, ` +
    `${weight(EQUITY_SCORE_WEIGHTS.lowVehicleAccess)} of the share with ${burden.lowVehicleAccess}, and ` +
    `${weight(EQUITY_SCORE_WEIGHTS.highTransitDependency)} of the share with ${burden.highTransitDependency}. ` +
    "A low score means few tracts met those fixed lines. It is not a finding that no disadvantaged community is present."
  );
}

function pct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

/** The per-tract inputs the proxy needs. Both call sites already have these. */
export interface ProxyDisadvantageInput {
  pctMinority: number;
  pctBelowPoverty: number;
  medianIncome: number | null;
  zeroVehicleHouseholds: number;
  totalHouseholds: number;
  transitCommuters?: number;
  totalCommuters?: number;
  /** Which shares the ACS gave a count for. Absent on inputs read before this was kept. */
  overlayAvailability?: Partial<Record<keyof ProxyBurdenShares, boolean>>;
  /** Shares with people to count and no count. See `CensusTractData.withheldShares`. */
  withheldShares?: readonly string[];
}

/** The four burden shares, null where the ACS gave no count to compute one from. */
export interface ProxyBurdenShares {
  pctMinority: number | null;
  pctBelowPoverty: number | null;
  zeroVehiclePct: number | null;
  transitCommutePct: number | null;
}

/** Null on a burden line or on the flag is unknown: the count it rests on is missing. */
export interface ProxyDisadvantageResult extends ProxyBurdenShares {
  lowIncome: boolean;
  highPoverty: boolean | null;
  highMinority: boolean | null;
  lowVehicleAccess: boolean | null;
  transitDependency: boolean | null;
  /**
   * Low income AND at least one burden. Both call sites must agree on this.
   * False only when the figures that could flag the tract were all read.
   */
  disadvantaged: boolean | null;
}

/**
 * Does one tract trip the ACS income + burden PROXY?
 *
 * A screening heuristic, NOT the federal CEJST / Justice40 designation and NOT
 * California SB 535 — those are looked up, never derived (see `federalJustice40`).
 */
export function evaluateProxyDisadvantage(tract: ProxyDisadvantageInput): ProxyDisadvantageResult {
  // A share whose count the ACS withheld is unknown, never the 0 or the 100 the
  // arithmetic gives, so no burden line is drawn through it either way.
  const read = (share: keyof ProxyBurdenShares, value: number) =>
    tract.overlayAvailability?.[share] === false ? null : value;
  const shares: ProxyBurdenShares = {
    pctMinority: read("pctMinority", tract.pctMinority),
    pctBelowPoverty: read("pctBelowPoverty", tract.pctBelowPoverty),
    zeroVehiclePct: read("zeroVehiclePct", pct(tract.zeroVehicleHouseholds, tract.totalHouseholds)),
    transitCommutePct: read("transitCommutePct", pct(tract.transitCommuters ?? 0, tract.totalCommuters ?? 0)),
  };
  const atOrAbove = (value: number | null, line: number) => (value === null ? null : value >= line);

  const lowIncome =
    tract.medianIncome !== null && tract.medianIncome < THRESHOLDS.lowIncomeMedian;
  const highPoverty = atOrAbove(shares.pctBelowPoverty, THRESHOLDS.highPovertyPct);
  const highMinority = atOrAbove(shares.pctMinority, THRESHOLDS.highMinorityPct);
  const lowVehicleAccess = atOrAbove(shares.zeroVehiclePct, THRESHOLDS.lowVehicleAccessPct);
  const transitDependency = atOrAbove(shares.transitCommutePct, THRESHOLDS.transitDependencyPct);
  // One burden that was read is enough to flag. Not flagged needs all of them.
  const burdened = [highPoverty, highMinority, lowVehicleAccess, transitDependency].includes(true);

  return {
    lowIncome,
    highPoverty,
    highMinority,
    lowVehicleAccess,
    transitDependency,
    disadvantaged:
      lowIncome && burdened ? true : proxyFlagIsKnown(tract.medianIncome, Object.values(shares)) ? false : null,
    ...shares,
  };
}

/**
 * Whether an unflagged tract is really not flagged. A missing median income
 * leaves the flag unknown, and so does a low one beside a missing burden share.
 */
export function proxyFlagIsKnown(medianIncome: number | null, burdenShares: Array<number | null>): boolean {
  if (medianIncome === null) return false;
  return medianIncome >= THRESHOLDS.lowIncomeMedian || !burdenShares.includes(null);
}

/** The shares whose own lines the equity score counts, beside the flag. */
const SCORED_SHARES = ["pctBelowPoverty", "zeroVehiclePct", "transitCommutePct"];

export function screenEquity(
  censusData: {
    pctMinority: number;
    pctBelowPoverty: number;
    pctZeroVehicle: number;
    pctTransit: number;
    medianIncomeWeighted: number | null;
    tracts: Array<ProxyDisadvantageInput & { geoid: string }>;
  },
  // The real federal determination is INJECTED — resolved from the
  // equity-designation registry by the caller. Defaults to not_determined so a
  // caller that forgets it can never accidentally publish the proxy as Justice40.
  federalJustice40: Justice40Determination = notDeterminedJustice40(censusData.tracts.length)
): EquityScreening {
  const tracts = censusData.tracts;

  const tractFlags = tracts.map((tract) => {
    const flags = evaluateProxyDisadvantage(tract);
    const withheld = tract.withheldShares ?? [];
    const { pctMinority, pctBelowPoverty, zeroVehiclePct, transitCommutePct } = flags;
    const empty =
      withheld.length === 0 &&
      [pctMinority, pctBelowPoverty, zeroVehiclePct, transitCommutePct].every((share) => share === null);
    // Only a low-income tract that no other burden flags turns on a withheld count.
    const flagWithheld =
      flags.lowIncome &&
      !flags.disadvantaged &&
      withheld.some((share) => ["pctMinority", ...SCORED_SHARES].includes(share));
    return {
      ...flags,
      flagWithheld,
      unjudged: flagWithheld || (tract.medianIncome === null && !empty),
      scoreUnjudged: flagWithheld || withheld.some((share) => SCORED_SHARES.includes(share)),
    };
  });

  const disadvantagedTracts = tractFlags.filter((t) => t.disadvantaged).length;
  const unjudgedTracts = tractFlags.filter((t) => t.unjudged).length;
  const scoreUnjudgedTracts = tractFlags.filter((t) => t.scoreUnjudged).length;
  const lowIncomeTracts = tractFlags.filter((t) => t.lowIncome).length;
  const highPovertyTracts = tractFlags.filter((t) => t.highPoverty).length;
  const highMinorityTracts = tractFlags.filter((t) => t.highMinority).length;
  const lowVehicleAccessTracts = tractFlags.filter((t) => t.lowVehicleAccess).length;
  const highTransitDependencyTracts = tractFlags.filter((t) => t.transitDependency).length;
  // The report also lists this same count under its original name.
  const burdenedLowIncomeTracts = disadvantagedTracts;

  const pctDisadvantaged = pct(disadvantagedTracts, tracts.length);

  const ejIndicators = {
    lowIncome:
      censusData.medianIncomeWeighted !== null &&
      censusData.medianIncomeWeighted < THRESHOLDS.lowIncomeMedian,
    highMinority: censusData.pctMinority >= 40,
    highPoverty: censusData.pctBelowPoverty >= 20,
    lowVehicleAccess: censusData.pctZeroVehicle >= 10,
    transitDependent: censusData.pctTransit >= 12,
  };

  const title6Flags: string[] = [];
  if (ejIndicators.highMinority) {
    title6Flags.push("Corridor serves a high proportion of minority residents");
  }
  if (ejIndicators.lowIncome) {
    title6Flags.push("Corridor median household income is below CEJST-proxy low-income threshold");
  }
  if (ejIndicators.highPoverty) {
    title6Flags.push("Corridor poverty rate indicates concentrated economic burden");
  }
  if (ejIndicators.lowVehicleAccess) {
    title6Flags.push("A significant share of households lacks vehicle access");
  }
  if (ejIndicators.transitDependent) {
    title6Flags.push("Transit-dependent households indicate strong multimodal investment need");
  }

  // Honest name: "did any tract trip the income+burden proxy", NOT a Justice40
  // designation. The real determination lives in `federalJustice40`.
  // "No tract tripped it" is a finding only when every tract's flag is known.
  const proxyDisadvantagedFlag = disadvantagedTracts > 0 ? true : unjudgedTracts > 0 ? null : false;

  const equityScore = Math.min(
    100,
    Math.round(
      pctDisadvantaged * EQUITY_SCORE_WEIGHTS.proxyFlagged +
        pct(highPovertyTracts, tracts.length) * EQUITY_SCORE_WEIGHTS.highPoverty +
        pct(lowVehicleAccessTracts, tracts.length) * EQUITY_SCORE_WEIGHTS.lowVehicleAccess +
        pct(highTransitDependencyTracts, tracts.length) * EQUITY_SCORE_WEIGHTS.highTransitDependency
    )
  );

  return {
    totalTracts: tracts.length,
    disadvantagedTracts,
    unjudgedTracts,
    scoreUnjudgedTracts,
    pctDisadvantaged: tractFlags.some((t) => t.flagWithheld) ? null : pctDisadvantaged,
    lowIncomeTracts,
    tractsWithoutReportedMedian: tracts.filter((tract) => tract.medianIncome === null).length,
    highPovertyTracts,
    highMinorityTracts,
    lowVehicleAccessTracts,
    highTransitDependencyTracts,
    burdenedLowIncomeTracts,
    ejIndicators,
    title6Flags,
    proxyDisadvantagedFlag,
    federalJustice40,
    equityScore,
    source: "proxy-census",
  };
}

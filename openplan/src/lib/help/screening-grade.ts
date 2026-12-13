/**
 * Where the explanation lives. Every badge, popover, and caveat that says
 * "screening-grade" points at this, so moving the section means changing one
 * constant.
 */
export const SCREENING_GRADE_HELP_HREF = "/help#screening-grade";

/** The heading the anchor lands on, reused by the link's accessible name. */
export const SCREENING_GRADE_TITLE = "What “screening-grade” means";

export const SCREENING_GRADE_SUMMARY =
  "Use screening to identify questions for further study. Compare options only when the data, method and stated limits support that comparison. Screening cannot certify a design or support a permit on its own.";

export const SCREENING_GRADE_SAFE_TO_CONCLUDE: readonly string[] = [
  "Identify gaps in the available observations and decide where to collect more data.",
  "Compare alternatives only for a supported use, with consistent geography, inputs and assumptions. Report what could change the result.",
  "Carry the source, date and limits into any staff report that cites the screening. Keep internal prototypes out of recommendations.",
];

export const SCREENING_GRADE_NOT_SAFE_TO_CONCLUDE: readonly string[] = [
  "It is not a forecast. The result describes the modeled situation under stated assumptions.",
  "A screening score cannot establish an engineering design or decide which project to fund.",
  "It is not a CEQA determination. A screening figure informs the analysis only within its stated limits. The responsible agency makes the finding.",
  "A difference between runs that use different inputs or resolutions is not a finding about which place has greater need.",
  "Do not assume calibration unless the run documents that separate step. Validation requires independent evidence for the intended use.",
];

export const SCREENING_GRADE_YOUR_RUN_NOTE =
  "Check the observations, dates, locations and units used to evaluate your run. If the evidence is missing or inconclusive, say so. Report AequilibraE and ActivitySim separately. Agreement between models cannot establish accuracy.";

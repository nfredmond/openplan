import { z } from "zod";
import { bcaProjectPlaceSchema } from "./project-place";

const upTo = (length: number) => z.string().trim().max(length, `Use no more than ${length.toLocaleString("en-US")} characters.`);
const between = (low: number, high: number, message: string) => z.number().finite().min(low, message).max(high, message);
const text = upTo(4000);
const YEAR_RANGE = "Enter a year from 1900 to 2200.";
const year = z.number().int(YEAR_RANGE).min(1900, YEAR_RANGE).max(2200, YEAR_RANGE);
const value = between(0, 1e14, "Enter a number from 0 to 100 trillion.");
const discountRate = between(0, 100, "Enter a percent from 0 to 100.");
const change = between(-100, 100, "Enter a percent from -100 to 100.");
const lowerBy = between(-100, 0, "Enter a percent from -100 to 0.");
const higherBy = between(0, 300, "Enter a percent from 0 to 300.");
const PRICE_FACTOR = "Enter a number above 0 and no more than 100.";
const id = z.string().trim().min(1).max(100);
export const BCA_UNITS = [
  "person-hour",
  "vehicle-hour",
  "vehicle-mile",
  "fatality",
  "serious-injury",
  "minor-injury",
  "crash",
  "metric-ton",
  "short-ton",
  "dollar",
  "trip",
  "other",
] as const;
export const BCA_CATEGORIES = [
  "travel-time",
  "safety",
  "vehicle-operating",
  "emissions",
  "resilience",
  "active-travel",
  "capital",
  "maintenance",
  "rehabilitation",
  "residual",
  "other",
] as const;
export const evidenceSchema = z
  .object({
    id,
    title: text,
    reference: text,
    locator: text,
    observedYear: year.nullable(),
    status: z.enum(["documented", "assumption", "missing", "model-screening"]),
    method: text,
    limitation: text,
    owner: text,
    dueDate: z.string().max(10),
  })
  .strict();
export const flowSchema = z
  .object({
    id,
    label: upTo(200),
    side: z.enum(["benefit", "cost"]),
    component: upTo(120).min(1, "Name the project element.").default("Whole project"),
    category: z.enum(BCA_CATEGORIES),
    benefitDirection: z.enum(["reduction", "increase"]),
    unit: z.enum(BCA_UNITS),
    startYear: year,
    endYear: year,
    noBuild: value.nullable(),
    build: value.nullable(),
    annualization: between(0, 8760, "Enter a number from 0 to 8,760.").nullable(),
    unitValue: value.nullable(),
    priceYear: year,
    priceFactor: z.number().finite().positive(PRICE_FACTOR).max(100, PRICE_FACTOR).nullable(),
    quantityGrowthPct: change,
    realValueGrowthPct: change,
    discountRatePct: discountRate.nullable(),
    sourceIds: z.array(id).max(30),
    parameterSourceId: id.nullable(),
    conversionSourceId: id.nullable(),
    overlapGroup: upTo(100),
    overlapResolution: text,
    rationale: text,
    // Explicit annual overrides support changing forecasts, hazard exposure and parameter schedules.
    annualOverrides: z
      .array(
        z
          .object({
            year,
            noBuild: value.nullable(),
            build: value.nullable(),
            unitValue: value.nullable(),
          })
          .strict(),
      )
      .max(101),
  })
  .strict();
export const bcaLegacyDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    title: upTo(200).min(1, "Enter a title."),
    projectId: z.string().uuid(),
    alternative: text,
    noBuildDescription: text,
    geography: text,
    programId: z.string().max(100),
    programVersion: text,
    applicability: text,
    methodology: text,
    priceYear: year,
    discountYear: year,
    startYear: year,
    openingYear: year,
    endYear: year,
    discountRatePct: discountRate,
    costConvention: z.enum(["capital-only", "all-costs"]),
    evidence: z.array(evidenceSchema).max(150),
    flows: z.array(flowSchema).max(150),
    qualitativeBenefits: text,
    exclusions: text,
    reviewNotes: text,
    sensitivity: z
      .object({
        benefitLowPct: lowerBy,
        benefitHighPct: higherBy,
        costLowPct: lowerBy,
        costHighPct: higherBy,
        alternateDiscountRatePct: discountRate,
        rationale: text,
      })
      .strict(),
  })
  .strict();
export const bcaBoundDocumentSchema = bcaLegacyDocumentSchema.extend({
  schemaVersion: z.literal(2),
  projectPlace: bcaProjectPlaceSchema,
}).strict();
export const bcaDocumentSchema = z.discriminatedUnion("schemaVersion", [
  bcaLegacyDocumentSchema, bcaBoundDocumentSchema,
])
  .superRefine((doc, ctx) => {
    if (doc.schemaVersion === 2 && doc.projectPlace.projectId !== doc.projectId)
      ctx.addIssue({ code: "custom", message: "The place snapshot belongs to a different project.", path: ["projectPlace", "projectId"] });
    // Each refusal names the box to change, so the screen can mark it. A year
    // outside 1900 to 2200 already has its own refusal.
    const refuse = (path: PropertyKey[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const readable = (...years: number[]) => years.every((entry) => year.safeParse(entry).success);
    if (readable(doc.startYear, doc.endYear)) {
      if (doc.endYear < doc.startYear)
        refuse(["endYear"], "Choose a year no earlier than the first analysis year.");
      else {
        if (doc.endYear - doc.startYear > 100)
          refuse(["endYear"], "The analysis can cover at most 101 years.");
        if (readable(doc.openingYear) && (doc.openingYear < doc.startYear || doc.openingYear > doc.endYear))
          refuse(["openingYear"], `Choose a year from ${doc.startYear} to ${doc.endYear}, the analysis years.`);
      }
    }
    for (const [name, rows] of [
      ["evidence", doc.evidence],
      ["flows", doc.flows],
    ] as const) {
      if (new Set(rows.map((row) => row.id)).size !== rows.length)
        ctx.addIssue({
          code: "custom",
          message: `Duplicate ${name} identifiers.`,
        });
    }
    doc.flows.forEach((flow, index) => {
      if (!readable(flow.startYear, flow.endYear, doc.startYear, doc.endYear)) return;
      const name = flow.label ? `“${flow.label}”` : "This stream";
      if (flow.startYear < doc.startYear)
        refuse(["flows", index, "startYear"], `${name} starts before the first analysis year, ${doc.startYear}. Costs must not be clipped.`);
      if (flow.endYear < flow.startYear)
        refuse(["flows", index, "endYear"], `${name} ends before it starts.`);
      else if (flow.endYear > doc.endYear)
        refuse(["flows", index, "endYear"], `${name} ends after the last analysis year, ${doc.endYear}. Costs must not be clipped.`);
      const years = flow.annualOverrides.map((row) => row.year);
      years.forEach((entry, row) => {
        if (!readable(entry)) return;
        const path = ["flows", index, "annualOverrides", row, "year"];
        if (years.indexOf(entry) !== row) refuse(path, `${name} already has an override for ${entry}.`);
        else if (entry < flow.startYear || entry > flow.endYear)
          refuse(path, `Choose a year from ${flow.startYear} to ${flow.endYear}, the years ${name} covers.`);
      });
    });
  });
export type BcaDocument = z.infer<typeof bcaDocumentSchema>;
export type BcaFlow = z.infer<typeof flowSchema>;
export type BcaEvidence = z.infer<typeof evidenceSchema>;

import { z } from "zod";
import { computeTripGeneration, TRIP_GEN_COMPARISON_BASES } from "./ite-trip-generation";
import { TRIP_GEN_UNIT_BASES } from "./ite-rates";

/** Land-use program shape for the ite_trip_generation engine. Numeric-range
 * validation (shares 0–1, non-negative rates/quantities) lives in
 * computeTripGeneration; this schema gates structure only. */
const tripGenRateSchema = z.object({
  key: z.string().trim().min(1).max(80),
  landUse: z.string().trim().min(1).max(160),
  unitBasis: z.enum(TRIP_GEN_UNIT_BASES),
  dailyTripsPerUnit: z.number().finite(),
  amPeakShareOfDaily: z.number().finite(),
  amInboundShare: z.number().finite(),
  pmPeakShareOfDaily: z.number().finite(),
  pmInboundShare: z.number().finite(),
});

const tripGenLineItemSchema = z.object({
  rateKey: z.string().trim().min(1).max(80).optional(),
  rate: tripGenRateSchema.optional(),
  quantity: z.number().finite(),
  internalCaptureShare: z.number().finite().optional(),
  passByShare: z.number().finite().optional(),
});

export const tripGenProgramSchema = z.object({
  lineItems: z.array(tripGenLineItemSchema).min(1).max(50),
  avgTripLengthMiles: z.number().finite(),
  comparisonBasis: z.enum(TRIP_GEN_COMPARISON_BASES),
});

/** Check saved programs with the same rate lookup and arithmetic used at launch. */
export function checkTripGenerationProgram(candidate: unknown) {
  if (candidate === undefined) {
    return { ok: false, error: "No land-use program found. Add trip generation to the scenario entry's assumptions, then launch again." } as const;
  }
  const parsed = tripGenProgramSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      error: "The saved trip generation land uses are incomplete. Check the scenario's assumptions, then launch again.",
      issues: parsed.error.issues,
    } as const;
  }
  try {
    return { ok: true, result: computeTripGeneration(parsed.data) } as const;
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Invalid trip-generation program" } as const;
  }
}

import { z } from "zod";

const dollars = z.string().regex(/^(?:0|[1-9]\d{0,19})\.\d{2}$/);

/** The figures shown to the administrator, echoed only after confirmation. */
export const closeoutReviewSchema = z.object({
  awardId: z.string().uuid(),
  basis: z.enum(["earned_coverage", "reconciled_with_balance"]),
  paid: dollars,
  ceiling: dollars,
}).strict();

export type CloseoutReview = z.infer<typeof closeoutReviewSchema>;

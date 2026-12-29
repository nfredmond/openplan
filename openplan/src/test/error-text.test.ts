import { expect, it } from "vitest";
import { z } from "zod";
import { errorText, schemaRefusals } from "@/lib/ui/error-text";

const thrown = (run: () => unknown) => { try { run(); } catch (error) { return error; } };

it("shows a written error and never a schema's or parser's raw text", () => {
  expect(errorText(new Error("The plan changed."), "Try again.")).toBe("The plan changed.");
  expect(errorText(thrown(() => z.object({ title: z.string() }).parse({})), "Try again.")).toBe("Try again.");
  expect(errorText(thrown(() => JSON.parse("{")), "Try again.")).toBe("Try again.");
  expect(errorText("offline", "Try again.")).toBe("Try again.");
});

it("names each refused box once and keeps the sentences the schema was given", () => {
  const schema = z.object({
    title: z.string().min(1), ratePct: z.number().max(5),
    rows: z.array(z.object({ startYear: z.number(), note: z.string().min(1, "Explain the change.") })),
  }).refine(() => false).refine(() => false, "Years must be in order.");
  const bad = schema.safeParse({ title: "", ratePct: 9, rows: [{ startYear: null, note: "" }] });
  expect(schemaRefusals(bad.error!.issues, { title: "Analysis title", rows: "Work element" })).toEqual([
    "Analysis title: check this entry.", "Rate percent: check this entry.",
    "Work element 1 start year: check this entry.", "Work element 1 note: Explain the change.",
  ]);
  const whole = schema.safeParse({ title: "A", ratePct: 1, rows: [] });
  expect(schemaRefusals(whole.error!.issues)).toEqual(["Check the entries.", "Years must be in order."]);
});

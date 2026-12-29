import { afterEach, expect, it, vi } from "vitest";
import "@/instrumentation-client";
import { z } from "zod";

afterEach(() => {
  vi.unstubAllGlobals();
  z.config({ jitless: true });
});

/** How many times checking a form's values builds code from text. */
function countCodeBuiltFromText() {
  let built = 0;
  vi.stubGlobal(
    "Function",
    new Proxy(Function, {
      construct(target, args) {
        built += 1;
        return Reflect.construct(target, args);
      },
    }),
  );
  const schema = z.object({ title: z.string(), miles: z.number() });
  expect(schema.safeParse({ title: "Main Street", miles: 2 }).success).toBe(true);
  expect(schema.safeParse({ title: "Main Street", miles: "2" }).success).toBe(false);
  return built;
}

it("checks values in the browser without building code from text", () => {
  expect(countCodeBuiltFromText()).toBe(0);
});

it("counts the code Zod builds when the browser setup is undone", () => {
  z.config({ jitless: false });
  expect(countCodeBuiltFromText()).toBeGreaterThan(0);
});

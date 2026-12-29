import { expect, it } from "vitest";
import { counted, inWords } from "@/lib/text/words";

it("counts one thing, several things and none", () => {
  expect(counted(1, "line")).toBe("1 line");
  expect(counted(0, "line")).toBe("0 lines");
  expect(counted(1204, "line")).toBe("1,204 lines");
  expect(counted(1, "pursued opportunity", "pursued opportunities")).toBe("1 pursued opportunity");
  expect(counted(2, "pursued opportunity", "pursued opportunities")).toBe("2 pursued opportunities");
});

it("shows a stored value as words with a capital", () => {
  expect(inWords("not_started")).toBe("Not started");
  expect(inWords("active")).toBe("Active");
});

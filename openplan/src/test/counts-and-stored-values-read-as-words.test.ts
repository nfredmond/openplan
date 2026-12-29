import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { buildStaffReviewFindingClaims } from "@/lib/engagement/staff-review-finding";
import { counted, inWords } from "@/lib/text/words";
import { staffReviewFinding } from "./fixtures/grants/ss4a-evidence";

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

it("counts one comment, one survey answer and a mixed set in a staff review finding", () => {
  const claim = (parts: Parameters<typeof staffReviewFinding>[0]) =>
    buildStaffReviewFindingClaims(staffReviewFinding(parts), "Main Street")[0];
  expect(claim({ includesComments: true, includesSurveys: false, commentCount: 1, surveyAnswerCount: 0 }))
    .toContain('sorts 1 comment from "Main Street"');
  expect(claim({ includesComments: false, includesSurveys: true, commentCount: 0, surveyAnswerCount: 1 }))
    .toContain('sorts 1 survey answer from "Main Street"');
  expect(claim({ includesComments: true, includesSurveys: true, commentCount: 1, surveyAnswerCount: 0 }))
    .toContain('sorts 1 input (comments and survey answers) from "Main Street"');
});

/** A record's status or state printed straight from storage, alone or after a separator or label. */
const RAW_STATUS = /(?:>|· |: )\s*\{\w+\??\.[\w.?]*(?:status|state)\b(?:\s*(?:\|\||\?\?)\s*[^{}]*)?\}/g;
/** These build the words before the value reaches the screen. */
const ALREADY_WORDS = [
  "explore-current-result-card.tsx: >{item.status}",
  "explore-geospatial-briefing.tsx: >{item.status}",
  "page.tsx: >{door.state}",
];

it("puts no stored status on screen without turning it into words", () => {
  expect("<b>{row.status}</b> · {row.state} Status: {a.b?.status ?? \"x\"}".match(RAW_STATUS)).toHaveLength(3);
  expect("<b>{inWords(row.status)}</b>".match(RAW_STATUS)).toBeNull();

  const raw = ["src/app", "src/components"].flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx"))
      .flatMap((file) =>
        [...readFileSync(join(root, file), "utf8").matchAll(RAW_STATUS)].map(
          (match) => `${file.split(/[\\/]/).pop()}: ${match[0].replace(/\s+/g, "")}`
        )
      )
  );
  expect(raw.sort()).toEqual(ALREADY_WORDS);
});

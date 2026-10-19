import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stripSourceComments } from "@/test/helpers/source-text";

// Source wiring only. Metadata behavior has separate route tests; this guard
// cannot establish rendered navigation, header handling or browser acceptance.
describe("portal routes forward the resolved request rather than a storage ID", () => {
  it.each([
    "app/(portal)/engage/[shareToken]/page.tsx",
    "app/(portal)/engage/[shareToken]/about/page.tsx",
    "app/(embed)/embed/[shareToken]/page.tsx",
    "app/(app)/engagement/[campaignId]/preview/page.tsx",
    "app/(app)/engagement/[campaignId]/preview/about/page.tsx",
  ])("passes the resolved locale to query forwarding in %s", (route) => {
    const source = stripSourceComments(readFileSync(join(process.cwd(), "src", route), "utf8"));
    expect(source).toMatch(/(?:portalSearchString|searchStringFrom)\(resolvedSearch,\s*bundle\.locale\)/);
    expect(source).not.toMatch(/\$\{bundle\.locale\.locale\}/);
  });

  it("retains the request on source-to-response links", () => {
    const source = stripSourceComments(readFileSync(join(process.cwd(), "src/components/engagement/public-engagement-portal.tsx"), "utf8"));
    expect(source).toMatch(/encodeURIComponent\(locale\.requestedTag\)/);
    expect(source).not.toMatch(/&lang=\$\{locale\.locale\}/);
  });
});

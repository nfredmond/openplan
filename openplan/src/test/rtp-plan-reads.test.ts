import { describe, expect, it } from "vitest";
import { countPlanCopiedText, readPlanProjectLinks } from "@/lib/rtp/plan-reads";

type Client = Parameters<typeof readPlanProjectLinks>[0];

describe("a plan's project list", () => {
  it("refuses a repeated link even if another link left and the total stayed the same", async () => {
    // Newest first, as the read asks. One link is added at the front after the first page.
    let links = Array.from({ length: 700 }, (_, index) => ({ id: `link-${index}` }));
    let pages = 0;
    const query: Record<string, unknown> = {
      range: async (from: number, to: number) => {
        const data = links.slice(from, to + 1);
        if ((pages += 1) === 1) links = [{ id: "added" }, ...links.slice(0, -1)];
        return { data, count: links.length, error: null };
      },
    };
    for (const method of ["select", "in", "order"]) query[method] = () => query;

    const read = await readPlanProjectLinks<{ id: string }>({ from: () => query } as unknown as Client, ["plan"], "id");
    expect(pages).toBe(2);
    expect(read.data).toBeNull();
    expect(read.error).toBeTruthy();
  });
});

describe("a plan's copied text counts", () => {
  const client = (answer: (plan: unknown) => { count: number | null; error: { message: string } | null }) =>
    ({
      from: () => {
        let plan: unknown;
        const query = {
          select: () => query,
          eq: (column: string, value: unknown) => {
            if (column === "rtp_cycle_id") plan = value;
            return query;
          },
          limit: async () => ({ data: [], ...answer(plan) }),
        };
        return query;
      },
    }) as unknown as Client;

  it.each([
    ["one plan's count fails", { count: null, error: { message: "statement timeout" } }, "statement timeout"],
    ["the server sends no count", { count: null, error: null }, "the copied text was not counted"],
  ])("gives no counts when %s", async (_label, broken, message) => {
    const read = await countPlanCopiedText(client((plan) => (plan === "b" ? broken : { count: 3, error: null })), ["a", "b"]);
    expect(read).toEqual({ data: null, error: { message } });
  });

  it("keeps each plan's own counts", async () => {
    const read = await countPlanCopiedText(client((plan) => ({ count: plan === "a" ? 3 : 0, error: null })), ["a", "b"]);
    expect(read.data).toEqual(new Map([
      ["a", { acceptedCount: 3, waitingCount: 3 }],
      ["b", { acceptedCount: 0, waitingCount: 0 }],
    ]));
  });
});

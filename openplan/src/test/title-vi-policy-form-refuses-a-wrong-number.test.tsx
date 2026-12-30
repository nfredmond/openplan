import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TitleViServiceEquityPanel } from "@/components/data-hub/title-vi-service-equity-panel";

/**
 * A threshold box that held "20%" or "twenty" was sent as null, which the
 * route accepts as "none adopted": the new adoption replaced the current
 * policy with no threshold and showed no error. "1,000" was sent as 1.
 */
const WORKSPACE = "11111111-1111-4111-8111-111111111111";

function renderForm() {
  const posts: Array<Record<string, unknown>> = [];
  const send = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ policy: {} }), { status: 201 });
    }
    if (String(url).startsWith("/api/title-vi/policy")) {
      return new Response(JSON.stringify({ policy: null, gaps: [], canEdit: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: "No feed" }), { status: 409 });
  });
  vi.stubGlobal("fetch", send);
  render(<TitleViServiceEquityPanel workspaceId={WORKSPACE} today="2026-10-10" />);
  return posts;
}

async function openForm(name = "Record your adopted policy") {
  fireEvent.click(await screen.findByRole("button", { name }));
  fireEvent.change(screen.getByLabelText("Adopted by"), { target: { value: "Board of Directors" } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Title VI policy form", () => {
  it.each(["20%", "twenty", "1,000", "-5"])("refuses %s as a threshold, keeps it and sends nothing", async (typed) => {
    const posts = renderForm();
    await openForm();
    const box = screen.getByLabelText("Disparate-impact threshold");
    fireEvent.change(box, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));

    expect(
      screen.getByText("Give the disparate-impact threshold as a plain number, with no commas or symbols.")
    ).toHaveAttribute("role", "alert");
    expect(posts).toEqual([]);
    expect(box).toHaveValue(typed);
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveFocus();

    // The refusal goes once the entry is corrected, and the adoption is sent.
    fireEvent.change(box, { target: { value: "20" } });
    expect(box).not.toHaveAttribute("aria-invalid");
    fireEvent.change(screen.getByLabelText("Disparate-impact measure"), { target: { value: "relative_percent" } });
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].disparateImpactThresholdPct).toBe(20);
    expect(posts[0].disparateImpactMeasure).toBe("relative_percent");
  });

  it.each([
    ["1000", "relative_percent", "The disparate-impact threshold must be a number from 0 to 999.99, with no more than two decimals."],
    ["12.345", "relative_percent", "The disparate-impact threshold must be a number from 0 to 999.99, with no more than two decimals."],
    ["120", "percentage_points", "The disparate-impact threshold must be a number from 0 to 100, with no more than two decimals."],
  ])("says beside the box why %s in %s cannot be recorded", async (typed, measure, reason) => {
    const posts = renderForm();
    await openForm();
    const box = screen.getByLabelText("Disparate-impact threshold");
    fireEvent.change(box, { target: { value: typed } });
    fireEvent.change(screen.getByLabelText("Disparate-impact measure"), { target: { value: measure } });
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));

    expect(box).toHaveAccessibleDescription(reason);
    expect(box).toHaveFocus();
    expect(box).toHaveValue(typed);
    expect(posts).toEqual([]);
  });

  it("names the policy it would replace, and after a refusal shows the newer one with the draft kept", async () => {
    const policies = [{ id: "seen", adoptedOn: "2025-01-15", adoptedBy: "Board" }, { id: "newer", adoptedOn: "2026-06-15", adoptedBy: "Council" }];
    const posts: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ error: "The current policy changed." }), { status: 409 });
      }
      return url.startsWith("/api/title-vi/policy")
        ? new Response(JSON.stringify({ policy: policies[Math.min(posts.length, 1)], gaps: [], canEdit: true }), { status: 200 })
        : new Response(JSON.stringify({ error: "No feed" }), { status: 409 });
    }));
    render(<TitleViServiceEquityPanel workspaceId={WORKSPACE} today="2026-10-10" />);
    fireEvent.click(await screen.findByRole("button", { name: "Record a new adoption" }));
    fireEvent.change(screen.getByLabelText("Adopted by"), { target: { value: "Board of Directors" } });
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));

    const said = await screen.findByText("The current policy changed.");
    expect(said).toHaveAttribute("role", "alert");
    expect(said).toHaveFocus();
    expect(said.previousElementSibling).toBe(screen.getByRole("button", { name: "Record this adoption" }));
    expect(screen.getByText(/Adopted 2026-06-15 by Council/)).toBeInTheDocument();
    expect(screen.getByLabelText("Adopted by")).toHaveValue("Board of Directors");
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));
    await waitFor(() => expect(posts.map((post) => post.replacesPolicyId)).toEqual(["seen", "newer"]));
  });

  it("measures again after a refusal, and never names one policy above another's results", async () => {
    const seen = { id: "seen", adoptedOn: "2025-01-15", adoptedBy: "Board" };
    const newer = { id: "newer", adoptedOn: "2026-06-15", adoptedBy: "Council" };
    let current = seen;
    const posts: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ error: "The current policy changed." }), { status: 409 });
      }
      return new Response(JSON.stringify(url.startsWith("/api/title-vi/policy")
        ? { policy: current, gaps: [], canEdit: true }
        : { policy: current, result: { ok: false, refusal: { code: "no_service_day", message: `Measured under ${current.adoptedBy}` } } }));
    }));
    render(<TitleViServiceEquityPanel workspaceId={WORKSPACE} today="2026-10-10" />);
    await screen.findByText("Measured under Board");
    await openForm("Record a new adoption");

    current = newer;
    // Another day is measured under the newer policy, so the newer one is named above it. The form still replaces the one it was opened on.
    fireEvent.change(screen.getByLabelText("Service day"), { target: { value: "sunday" } });
    await screen.findByText("Measured under Council");
    expect(screen.getByText(/Adopted 2026-06-15 by Council/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));
    await screen.findByText("The current policy changed.");
    expect(posts[0].replacesPolicyId).toBe("seen");

    current = seen;
    fireEvent.click(await screen.findByRole("button", { name: "Record this adoption" }));
    await screen.findByText("Measured under Board");
    expect(posts[1].replacesPolicyId).toBe("newer");
    expect(screen.getByText(/Adopted 2025-01-15 by Board/)).toBeInTheDocument();
  });

  it("names the service standard box that is wrong", async () => {
    const posts = renderForm();
    await openForm();
    fireEvent.change(screen.getByLabelText("Service standard: span (hours)"), { target: { value: "6am to 10pm" } });
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));

    expect(screen.getByText("Give the span as a plain number, with no commas or symbols.")).toBeInTheDocument();
    expect(posts).toEqual([]);
  });

  it("still sends a blank box as none adopted, and a typed number as that number", async () => {
    const posts = renderForm();
    await openForm();
    fireEvent.change(screen.getByLabelText("Disproportionate-burden threshold"), {
      target: { value: " 12.5 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));
    expect(posts).toEqual([]);
    expect(screen.getByLabelText("Disproportionate-burden measure")).toHaveFocus();
    expect(screen.getByLabelText("Disproportionate-burden measure")).toHaveAccessibleDescription(
      "Disproportionate-burden measure: Choose the measure named in the adopted policy."
    );
    fireEvent.change(screen.getByLabelText("Disproportionate-burden measure"), { target: { value: "percentage_points" } });
    fireEvent.change(screen.getByLabelText("Service standard: peak headway (minutes)"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      adoptedBy: "Board of Directors",
      minorityDefinitionMethod: "service_area_average",
      minorityThresholdPct: null,
      lowIncomeDefinitionMethod: "service_area_average",
      lowIncomeThresholdPct: null,
      disparateImpactThresholdPct: null,
      disproportionateBurdenThresholdPct: 12.5,
      disproportionateBurdenMeasure: "percentage_points",
      standardPeakHeadwayMinutes: 30,
      standardSpanHours: null,
    });
  });

  it("does not read a tract threshold left behind when its definition is the average", async () => {
    const posts = renderForm();
    await openForm();
    fireEvent.change(screen.getByLabelText("Minority tract definition"), { target: { value: "fixed_threshold" } });
    fireEvent.change(screen.getByLabelText("Minority threshold (%)"), { target: { value: "about 40" } });
    fireEvent.change(screen.getByLabelText("Minority tract definition"), { target: { value: "service_area_average" } });
    fireEvent.click(screen.getByRole("button", { name: "Record this adoption" }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].minorityThresholdPct).toBeNull();
  });
});

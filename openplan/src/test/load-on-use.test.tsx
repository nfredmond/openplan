/** A part fetched on use waits for its tab, shows when it arrives, and says so when it does not. */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { loadOnUse } from "@/components/ui/load-on-use";
import { PageTabPanel } from "@/components/ui/page-tab-panel";

function Part({ word }: { word: string }) {
  return <p>Part says {word}</p>;
}

describe("loadOnUse", () => {
  it("shows a loading state, then the part with its props", async () => {
    const LazyPart = loadOnUse<{ word: string }>("The part", async () => Part);
    render(<LazyPart word="hello" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(await screen.findByText("Part says hello")).toBeInTheDocument();
  });

  it("names a part that did not arrive and fetches it again on request", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("Failed to load chunk 42")).mockResolvedValue(Part);
    const LazyPart = loadOnUse<{ word: string }>("The part", load);
    render(<LazyPart word="hello" />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The part did not load");
    expect(alert).not.toHaveTextContent("chunk");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Part says hello")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("fetches nothing in a closed tab until the tab opens", async () => {
    const load = vi.fn(async () => Part);
    const LazyPart = loadOnUse<{ word: string }>("The part", load);
    const tab = (active: boolean) => (
      <PageTabPanel tabKey="later" active={active}>
        <LazyPart word="hello" />
      </PageTabPanel>
    );
    const { rerender } = render(tab(false));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(load).not.toHaveBeenCalled();
    rerender(tab(true));
    expect(await screen.findByText("Part says hello")).toBeVisible();
    expect(load).toHaveBeenCalledTimes(1);
  });
});

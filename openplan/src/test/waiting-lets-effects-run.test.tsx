import { render, screen } from "@testing-library/react";
import { useEffect, useRef, useState } from "react";
import { expect, it, vi } from "vitest";

function Notice() {
  const [shown, setShown] = useState(false);
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => void setTimeout(() => setShown(true), 5), []);
  useEffect(() => { if (shown) notice.current?.focus(); }, [shown]);
  return shown ? <p ref={notice} tabIndex={-1}>Saved</p> : null;
}

/** The time a loaded machine loses right after a wait ends. */
function losesTimeAfterEachWait() {
  const real = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (run: () => void, delay?: number) => {
    const timer = real(run, delay);
    const until = performance.now() + (delay ? 0 : 5);
    while (performance.now() < until);
    return timer;
  });
}

it("finds the new text only once the focus that follows it has moved", async () => {
  losesTimeAfterEachWait();
  for (let i = 0; i < 20; i += 1) {
    const { unmount } = render(<Notice />);
    expect(await screen.findByText("Saved")).toHaveFocus();
    unmount();
  }
});

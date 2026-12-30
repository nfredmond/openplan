import { useState } from "react";
import { flushSync } from "react-dom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useEntryRefusal } from "@/components/ui/entry-refusal";

afterEach(cleanup);

/** A browser lets React redraw between an event's listeners. jsdom does not, so the box asks for it. */
const redrawAsABrowserDoes = (box: Element) => ["input", "change"].forEach(event => box.addEventListener(event, () => flushSync(() => {}), true));

function Entry() {
  const { pressed, say } = useEntryRefusal(), [text, setText] = useState(""), [who, setWho] = useState("");
  return <form {...pressed} onSubmit={event => { event.preventDefault(); setText(""); say("Saved.", () => {}); }}>
    <input aria-label="Number" value={text} onChange={event => setText(event.target.value)} />
    <select aria-label="Staff" value={who} onChange={event => setWho(event.target.value)}><option value="">No one</option><option value="a">Ada</option></select>
    <button>Save</button>
  </form>;
}

it.each([["Number", "W13-8"], ["Staff", "a"]])("%s keeps the first entry made after a save", async (label, value) => {
  render(<Entry />);
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText("Saved.");
  const box = screen.getByLabelText<HTMLInputElement>(label);
  redrawAsABrowserDoes(box);
  fireEvent.input(box, { target: { value } });
  fireEvent.change(box);
  expect(box.value).toBe(value);
  expect(screen.queryByText("Saved.")).toBeNull();
});

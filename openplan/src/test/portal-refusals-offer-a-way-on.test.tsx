import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicMapSidebar } from "@/components/engagement/public-map-sidebar";
import type { EngagementGeometry } from "@/lib/engagement/geometry";
import { resolvePortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";
import { createPortalTranslator } from "@/lib/engagement/portal-i18n/translator";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const TOKEN = "refusal-test-token";
const FAR: EngagementGeometry = { type: "Point", coordinates: [10, 10] };
const NEAR: EngagementGeometry = { type: "Point", coordinates: [1, 1] };
const send = vi.fn();
const sent = (call: number) => JSON.parse(send.mock.calls[call][1].body as string);

function Rail({ mapAvailable = true, locale = "en", accepting = true }: { accepting?: boolean; mapAvailable?: boolean; locale?: "en" | "es" }) {
  const [geometry, setGeometry] = useState<EngagementGeometry | null>(FAR);
  const translator = createPortalTranslator(buildPortalMessageBundle(resolvePortalLocale({ requested: locale })));
  return (
    <>
      <button type="button" onClick={() => setGeometry(NEAR)}>mark nearer</button>
      <PublicMapSidebar
        campaignTitle="Main Street"
        shareToken={TOKEN}
        acceptingSubmissions={accepting}
        categories={[]}
        demographicsEnabled={false}
        translator={translator}
        geometry={geometry}
        onClearGeometry={() => setGeometry(null)}
        drawMode="point"
        onDrawModeChange={() => {}}
        mapAvailable={mapAvailable}
      />
    </>
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

async function writeAndSend(next = "Next", submit = "Send what I wrote") {
  await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
  press(next);
  fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "The culvert floods." } });
  press(next);
  press(next);
  press(next);
  press(submit);
}

beforeEach(() => {
  localStorage.clear();
  refresh.mockReset();
  send.mockReset();
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([403, 404])("gives the comment back after a %i, including on reload, without resending", async (status) => {
  send.mockResolvedValue(Response.json({ error: "Closed" }, { status }));
  const view = render(<Rail />);
  await writeAndSend();
  const list = await screen.findByRole("list", { name: "Your comment was not sent" });
  expect(list).toHaveTextContent("The culvert floods.");
  expect(screen.getByTestId("portal-sidebar-closed")).toHaveTextContent("Closed for comments");
  expect(screen.getByRole("heading", { name: "Closed for comments" })).not.toHaveClass("sr-only");
  expect(refresh).toHaveBeenCalledTimes(status === 403 ? 1 : 0);
  view.unmount();
  render(<Rail accepting={false} />);
  expect(await screen.findByRole("list", { name: "Your comment was not sent" })).toHaveTextContent("The culvert floods.");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
  press("Clear the saved copy");
  expect(screen.queryByText("The culvert floods.")).toBeNull();
  expect(screen.getByRole("heading", { name: "Closed for comments" })).toHaveFocus();
  expect(send).toHaveBeenCalledOnce();
});

describe("a mark outside the campaign's area", () => {
  beforeEach(() => {
    send.mockImplementation(async (_url: string, init: RequestInit) =>
      JSON.parse(init.body as string).geometry?.coordinates[0] === 10
        ? Response.json({ error: "The location you marked is outside.", reason: "outside_campaign_area" }, { status: 422 })
        : Response.json({ success: true, submissionId: "received-id", receivedAt: null }, { status: 201 })
    );
  });

  it("says so by the send button, and sends without the mark when asked", async () => {
    render(<Rail />);
    await writeAndSend();

    const refusal = await screen.findByTestId("portal-submit-error");
    expect(refusal).toHaveTextContent("The place you marked is outside the area for this project.");
    expect(refusal).not.toHaveTextContent("Please try again");

    fireEvent.click(within(refusal).getByRole("button", { name: "Send without the mark" }));
    await screen.findByTestId("portal-sidebar-received");
    expect(sent(1)).toMatchObject({ body: "The culvert floods." });
    expect(sent(1)).not.toHaveProperty("geometry");
  });

  it("goes back to the map to move it, and drops the refusal once it has moved", async () => {
    render(<Rail />);
    await writeAndSend();

    fireEvent.click(await screen.findByRole("button", { name: "Move the mark" }));
    expect(screen.getByTestId("portal-step-where")).toBeInTheDocument();
    expect(screen.getByTestId("portal-submit-error")).toHaveTextContent("outside the area");
    expect(screen.queryByRole("button", { name: "Send without the mark" })).toBeNull();

    press("mark nearer");
    expect(screen.queryByTestId("portal-submit-error")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^5\./ }));
    press("Send what I wrote");
    await screen.findByTestId("portal-sidebar-received");
    expect(sent(1).geometry).toEqual(NEAR);
  });

  it("offers only what can be done when there is no map, and says it in Spanish", async () => {
    render(<Rail mapAvailable={false} locale="es" />);
    await writeAndSend("Siguiente", "Enviar lo que escribí");

    const refusal = await screen.findByTestId("portal-submit-error");
    expect(refusal).toHaveTextContent("El lugar que marcó está fuera del área de este proyecto.");
    expect(within(refusal).getAllByRole("button").map((button) => button.textContent)).toEqual(["Enviar sin la marca"]);
  });
});

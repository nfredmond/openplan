import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mapLibraryLoaded } from "@/test/helpers/map-library";

/** One fake map that keeps what was last drawn on it and where it was centered. */
const fake = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = "pk.test-token";
  const state = { drawn: [] as { geometry: { type: string; coordinates: unknown } }[], center: null as unknown };
  class FakeMap {
    keyboard = { disable() {} };
    sources: Record<string, { setData: (data: { features: typeof state.drawn }) => void }> = {};
    constructor(options: { center: [number, number] }) {
      state.drawn = [];
      state.center = options.center;
    }
    on(type: string, listener: () => void) {
      if (type === "load") queueMicrotask(listener);
    }
    off() {}
    addControl() {}
    addLayer() {}
    getLayer() {}
    remove() {}
    resize() {}
    isStyleLoaded() { return true; }
    getCanvas() { return { setAttribute() {} }; }
    getCenter() { return { lng: -100, lat: 40 }; }
    jumpTo({ center }: { center: unknown }) { state.center = center; }
    getSource(id: string) { return this.sources[id]; }
    addSource(id: string, source: { data: { features: typeof state.drawn } }) {
      state.drawn = source.data.features;
      this.sources[id] = { setData: (data) => { state.drawn = data.features; } };
    }
  }
  return { state, library: { Map: FakeMap, NavigationControl: class {}, AttributionControl: class {}, accessToken: "" } };
});
vi.mock("mapbox-gl", () => ({ default: fake.library, ...fake.library }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

import { PortalSubmissionForm } from "@/components/engagement/portal-submission-form";
import { PublicSurveyForm, type PortalSurveyQuestion } from "@/components/engagement/public-survey-form";
import { StudyAreaPicker } from "@/components/models/study-area-picker";
import { ProjectMapPresence } from "@/components/projects/project-map-presence";
import { createPortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";
import { resolvePortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";

const translator = createPortalTranslator(buildPortalMessageBundle(resolvePortalLocale({ requested: "en", acceptLanguage: null })));
const place = { source: "inline" as const, mapFraming: resolvePortalMapFraming({}), contextLayers: null };
const KEY = "openplan-engagement-draft:inline-map:new";
const REPLY_KEY = "openplan-engagement-draft:inline-map:parent-1";
const draft = { version: 1, requestId: "11111111-1111-4111-8111-111111111111", body: "A crossing" };
const HERE = [-100, 40];
const SAVED = { type: "Point", coordinates: [-83, 40] };

const form = (parentItemId: string | null = null, onCancelReply?: () => void) => (
  <PortalSubmissionForm campaignTitle="Main Street" shareToken="inline-map" acceptingSubmissions categories={[]} demographicsEnabled={false}
    translator={translator} place={place} parentItemId={parentItemId}
    replyingToLabel={parentItemId ? "Another resident" : null} onCancelReply={onCancelReply} />
);
async function open(element = form()) {
  const view = render(element);
  await mapLibraryLoaded();
  await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
  return view;
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const mark = () => fireEvent.keyDown(screen.getByRole("application"), { key: "Enter" });
const drawnPoints = () => fake.state.drawn.map((feature) => feature.geometry.coordinates);
const settle = () => act(async () => {});

beforeEach(() => localStorage.clear());

describe("the drawing map beside the comment form", () => {
  it("loses its mark when the resident clears the location, and stays where they moved it", async () => {
    await open();
    fake.state.center = "where the resident left it";
    mark();
    expect(drawnPoints()).toEqual([HERE]);
    press("Remove");
    expect(drawnPoints()).toEqual([]);
    expect(screen.queryByTestId("portal-location-status")).toBeNull();
    expect(fake.state.center).toBe("where the resident left it");
  });

  it("shows a place that came back, then loses it with a new draft", async () => {
    localStorage.setItem(KEY, JSON.stringify({ ...draft, geometry: SAVED }));
    await open();
    await waitFor(() => expect(drawnPoints()).toEqual([SAVED.coordinates]));
    expect(fake.state.center).toEqual(SAVED.coordinates);
    press("Start a new draft");
    expect(drawnPoints()).toEqual([]);
  });

  it("drops a line somebody only began when the draft is started over", async () => {
    localStorage.setItem(KEY, JSON.stringify(draft));
    await open();
    press("A street or path");
    mark();
    expect(drawnPoints()).toEqual([HERE]);
    press("Start a new draft");
    expect(drawnPoints()).toEqual([]);
  });

  it("shows the separate comment's place, or none, when a reply is cancelled", async () => {
    for (const geometry of [SAVED, null]) {
      localStorage.clear();
      localStorage.setItem(KEY, JSON.stringify({ ...draft, geometry }));
      const view = await open(form("parent-1", () => view.rerender(form())));
      mark();
      expect(drawnPoints()).toEqual([HERE]);
      press("Cancel reply");
      await settle();
      expect(drawnPoints()).toEqual(geometry ? [SAVED.coordinates] : []);
      expect(JSON.parse(localStorage.getItem(REPLY_KEY)!).geometry.coordinates).toEqual(HERE);
      view.unmount();
    }
  });

  it("still shows the mark after the resident visits another step, and none after they share another", async () => {
    await open();
    mark();
    press("Next");
    fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "A crossing" } });
    press("Back");
    await mapLibraryLoaded();
    expect(drawnPoints()).toEqual([HERE]);

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, submissionId: "received-id" }), { status: 201 })));
    for (let step = 0; step < 4; step += 1) press("Next");
    press("Send what I wrote");
    fireEvent.click(await screen.findByRole("button", { name: "Clear the saved copy · Share another response" }));
    await mapLibraryLoaded();
    expect(drawnPoints()).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe("a survey answer that came back", () => {
  const question = (types: string[]) => ({
    id: "q-map", questionType: "map_point", prompt: "Where?", required: false, options: [], mapFramingNote: null,
    config: { geometry_types: types }, promptText: { text: "Where?", textLocale: "en", provenance: "source" }, helpText: null, helpTextText: null,
  }) as unknown as PortalSurveyQuestion;
  const openSurvey = async (types: string[]) => {
    localStorage.setItem("openplan.survey.answers.inline-map", JSON.stringify({ version: 1, answers: { "q-map": { geometry: SAVED } }, submittedBy: "" }));
    render(<PublicSurveyForm campaignTitle="Main Street" shareToken="inline-map" questions={[question(types)]} messages={buildPortalMessageBundle(resolvePortalLocale({ requested: "en" }))} />);
    await settle();
    await mapLibraryLoaded();
  };

  it("is drawn on the question's map", async () => {
    await openSurvey(["Point"]);
    expect(drawnPoints()).toEqual([SAVED.coordinates]);
  });

  it("is not drawn when the question now asks for another kind of shape", async () => {
    await openSurvey(["LineString"]);
    expect(drawnPoints()).toEqual([]);
    mark();
    expect(drawnPoints()).toEqual([HERE]);
  });
});

describe("staff maps", () => {
  it("lose the mark when a project's location is cleared", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    render(<ProjectMapPresence projectId="p" initialLatitude={40} initialLongitude={-83} initialCorridors={[]} />);
    await screen.findByRole("application");
    await mapLibraryLoaded();
    mark();
    expect(drawnPoints()).toEqual([HERE]);
    press("Clear location");
    expect(drawnPoints()).toEqual([]);
    await settle();
    vi.unstubAllGlobals();
  });

  it("lose the outline when a study area is cleared", async () => {
    const area = { type: "Polygon", coordinates: [[[-83, 40], [-82, 40], [-82, 41], [-83, 40]]] };
    function Picker() {
      const [text, setText] = useState(JSON.stringify(area));
      return <StudyAreaPicker corridorText={text} onCorridorChange={setText} />;
    }
    render(<Picker />);
    press("Draw an area");
    await screen.findByRole("application");
    await mapLibraryLoaded();
    mark();
    expect(drawnPoints()).toEqual([HERE]);
    press("Clear");
    expect(drawnPoints()).toEqual([]);
  });
});

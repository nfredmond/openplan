import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CampaignTranslationsPanel } from "@/components/engagement/campaign-translations-panel";
import { campaignTranslationStateFromSnapshot } from "@/lib/engagement/campaign-translations";
import { buildWorksheet } from "@/lib/engagement/translation-worksheet";
import type { TranslationWriteIntent } from "@/lib/engagement/translation-write";
import { filledWorksheet, openedWorksheet } from "./helpers/translation-worksheet-file";
import { translationEditorFixture, translationTestId as id, translationTestUser as userId, translationTestWorkspace as workspaceId,
  rawOriginalTranslation } from "./helpers/translation-editor-fixture";

const refresh = vi.hoisted(() => vi.fn());
const downloadText = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/export/download", () => ({ downloadText }));

const TOPICS = 11;
const topicKey = (n: number) => `category:${id(100 + n)}:label`;
/** A campaign title with saved Spanish wording, and eleven topics with none. */
function campaign() {
  const snapshot = translationEditorFixture();
  snapshot.categories = Array.from({ length: TOPICS }, (_, index) => ({ id: id(100 + index), campaign_id: id(1), label: `SYNTHETIC topic ${index + 1}`, description: null }));
  snapshot.counts.categories = TOPICS;
  return snapshot;
}
function props(snapshot = campaign(), overrides: Partial<{ canWrite: boolean; inventoryComplete: boolean; translationsReadable: boolean }> = {}) {
  return { ...campaignTranslationStateFromSnapshot(snapshot), userId, workspaceId, campaignId: snapshot.campaignId, canWrite: true,
    machineTranslationAvailable: false, machineBatchMax: 25, acceptBatchMax: 200, ...overrides };
}
function downloaded(locale = "es", snapshot = campaign()) {
  const state = campaignTranslationStateFromSnapshot(snapshot);
  return buildWorksheet(state.fields, state.entries, locale);
}
const titleKey = `campaign:${id(1)}:title`;
/** The same campaign after a colleague corrected and saved the Spanish title. */
function correctedSince() {
  const snapshot = campaign();
  snapshot.translations[0] = { ...snapshot.translations[0], translated_text: "SYNTHETIC corrected translation", revision: 4 };
  return snapshot;
}
const tenWords = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [topicKey(index), `SYNTHETIC tema ${index + 1}`]));
function choose(csv: string, name = "completed.csv") {
  fireEvent.change(screen.getByLabelText("Load completed worksheet"), { target: { files: [new File([csv], name, { type: "text/csv" })] } });
}
async function check() {
  return within(await screen.findByRole("region", { name: "Translator worksheet" }));
}
const boxes = () => screen.getAllByLabelText(/^In .*Spanish/) as HTMLTextAreaElement[];

beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); refresh.mockClear(); downloadText.mockClear(); });
afterEach(() => vi.restoreAllMocks());

describe("translator worksheet in the translations panel", () => {
  it("downloads the selected language's wording as a worksheet", () => {
    render(<CampaignTranslationsPanel {...props()} />);
    fireEvent.click(screen.getByRole("button", { name: "Download worksheet" }));
    expect(downloadText).toHaveBeenCalledTimes(1);
    const [content, filename, type] = downloadText.mock.calls[0];
    expect(filename).toBe("translation-worksheet-synthetic-source-title-es.csv");
    expect(type).toBe("text/csv;charset=utf-8");
    expect(content).toBe(downloaded());
    const records = openedWorksheet(content);
    expect(records).toHaveLength(1 + 1 + TOPICS);
    expect(records[1].slice(4)).toEqual([rawOriginalTranslation, "Yes", rawOriginalTranslation]);
  });

  it("fills ten boxes as unsaved wording and sends nothing until staff save", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ kind: "conflict" }), { status: 409 }));
    const view = render(<CampaignTranslationsPanel {...props()} />);
    choose(filledWorksheet(downloaded(), tenWords));
    const region = await check();
    expect(await region.findByText("10 translations will fill the boxes below.")).toBeVisible();
    expect(region.getByText("1 left blank. Those boxes stay as they are.")).toBeVisible();
    expect(region.getByText("1 already matches.")).toBeVisible();
    expect(region.getByText("completed.csv")).toBeVisible();
    // The check alone changes nothing.
    expect(boxes().filter((box) => box.value.startsWith("SYNTHETIC tema"))).toHaveLength(0);
    expect(window.sessionStorage.length).toBe(0);

    fireEvent.click(region.getByRole("button", { name: "Load 10 translations" }));
    expect(boxes().map((box) => box.value)).toEqual([rawOriginalTranslation, ...Object.values(tenWords), ""]);
    expect(screen.getAllByText("Draft starting copy")).toHaveLength(10);
    expect(screen.getAllByRole("button", { name: "Save as our wording" }).filter((button) => !(button as HTMLButtonElement).disabled)).toHaveLength(10);
    expect(screen.getByText("10 translations loaded into the Spanish boxes below. Nothing is published until you save.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Load 10 translations" })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();

    // The loaded words are ordinary drafts: they survive a remount.
    view.unmount();
    render(<CampaignTranslationsPanel {...props()} />);
    await waitFor(() => expect(boxes()[10].value).toBe("SYNTHETIC tema 10"));
    expect(fetch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save 10 translations as our wording" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const body: TranslationWriteIntent = JSON.parse(String((fetch.mock.calls[0][1] as RequestInit).body));
    expect(body).toMatchObject({ operation: "save", locale: "es", reason: null });
    expect(body.entries.map((entry) => "text" in entry && [entry.entityId, entry.text, entry.expectedTranslation]))
      .toEqual(Object.values(tenWords).map((text, index) => [id(100 + index), text, null]));
  });

  it("leaves the boxes alone when the check is cancelled", async () => {
    render(<CampaignTranslationsPanel {...props()} />);
    choose(filledWorksheet(downloaded(), tenWords));
    const region = await check();
    fireEvent.click(await region.findByRole("button", { name: "Cancel" }));
    expect(region.queryByText("completed.csv")).not.toBeInTheDocument();
    expect(boxes().map((box) => box.value)).toEqual([rawOriginalTranslation, ...Array(TOPICS).fill("")]);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("lists a row whose original wording changed and does not fill its box", async () => {
    const reworded = campaign();
    reworded.categories[2].label = "SYNTHETIC reworded topic";
    render(<CampaignTranslationsPanel {...props(reworded)} />);
    choose(filledWorksheet(downloaded(), tenWords));
    const region = await check();
    expect(await region.findByText("9 translations will fill the boxes below.")).toBeVisible();
    expect(region.getByText("1 will not load. Type it in below.")).toBeVisible();
    expect(region.getByText(/^Row 5: .*Topic name\. The original text in the file does not match this page\.$/)).toBeVisible();
    fireEvent.click(region.getByRole("button", { name: "Load 9 translations" }));
    expect(boxes()[3].value).toBe("");
    expect(boxes().filter((box) => box.value.startsWith("SYNTHETIC tema"))).toHaveLength(9);
  });

  it("does not say the campaign was reworded when a spreadsheet turned a short answer into a date", async () => {
    const ranges = campaign();
    ranges.categories[2].label = "1-2";
    render(<CampaignTranslationsPanel {...props(ranges)} />);
    // Excel opens "1-2" as a date and saves "2-Jan". Nobody edited the campaign.
    choose(filledWorksheet(downloaded("es", ranges), tenWords, (records) => { records[4][3] = "2-Jan"; }));
    const region = await check();
    expect(await region.findByText("1 will not load. Type it in below.")).toBeVisible();
    expect(region.getByText(/^Row 5: .*Topic name\. The original text in the file does not match this page\.$/)).toBeVisible();
    expect(region.queryByText(/wording changed|new worksheet/)).not.toBeInTheDocument();
    expect(region.getByRole("button", { name: "Load 9 translations" })).toBeVisible();
  });

  it("does not put download-day wording back over a translation saved since", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ kind: "conflict" }), { status: 409 }));
    render(<CampaignTranslationsPanel {...props(correctedSince())} />);
    // Downloaded before the correction. The translator filled ten topics and left the title row alone.
    choose(filledWorksheet(downloaded(), tenWords));
    const region = await check();
    expect(await region.findByText("10 translations will fill the boxes below.")).toBeVisible();
    expect(region.getByText("1 not edited in the file. That box stays as it is.")).toBeVisible();
    expect(region.queryByText(/will replace saved wording/)).not.toBeInTheDocument();
    fireEvent.click(region.getByRole("button", { name: "Load 10 translations" }));
    expect(boxes()[0].value).toBe("SYNTHETIC corrected translation");

    fireEvent.click(screen.getByRole("button", { name: "Save 10 translations as our wording" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const body: TranslationWriteIntent = JSON.parse(String((fetch.mock.calls[0][1] as RequestInit).body));
    expect(body.entries.map((entry) => entry.entityId)).toEqual(Array.from({ length: 10 }, (_, index) => id(100 + index)));
  });

  it("counts a changed row that will replace saved wording, and lists it instead when that wording has moved", async () => {
    const retitled = filledWorksheet(downloaded(), { ...tenWords, [titleKey]: "SYNTHETIC translator title" });
    const view = render(<CampaignTranslationsPanel {...props()} />);
    choose(retitled);
    let region = await check();
    expect(await region.findByText("11 translations will fill the boxes below.")).toBeVisible();
    expect(region.getByText("1 will replace saved wording when you save.")).toBeVisible();
    view.unmount();

    render(<CampaignTranslationsPanel {...props(correctedSince())} />);
    choose(retitled);
    region = await check();
    expect(await region.findByText("10 translations will fill the boxes below.")).toBeVisible();
    expect(region.getByText("1 will not load. Type it in below.")).toBeVisible();
    expect(region.getByText(/^Row 2: .*\. The saved translation is not the one in this file\.$/)).toBeVisible();
    expect(region.queryByText(/will replace saved wording/)).not.toBeInTheDocument();
    fireEvent.click(region.getByRole("button", { name: "Load 10 translations" }));
    expect(boxes()[0].value).toBe("SYNTHETIC corrected translation");
  });

  it("starts a loaded row from the current wording when an older draft sits in its box", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ kind: "conflict" }), { status: 409 }));
    const view = render(<CampaignTranslationsPanel {...props()} />);
    fireEvent.change(boxes()[1], { target: { value: "SYNTHETIC typed before the rewording" } });
    view.unmount();

    const reworded = campaign();
    reworded.categories[0].label = "SYNTHETIC reworded topic";
    render(<CampaignTranslationsPanel {...props(reworded)} />);
    await waitFor(() => expect(boxes()[1].value).toBe("SYNTHETIC typed before the rewording"));
    // This worksheet was downloaded after the rewording, so its row matches the page.
    choose(filledWorksheet(downloaded("es", reworded), { [topicKey(0)]: "SYNTHETIC tema nuevo" }));
    const region = await check();
    expect(await region.findByText("1 will replace unsaved wording typed on this page.")).toBeVisible();
    fireEvent.click(region.getByRole("button", { name: "Load 1 translation" }));
    expect(boxes()[1].value).toBe("SYNTHETIC tema nuevo");

    const [saveBox] = screen.getAllByRole("button", { name: "Save as our wording" }).filter((button) => !(button as HTMLButtonElement).disabled);
    fireEvent.click(saveBox);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const body: TranslationWriteIntent = JSON.parse(String((fetch.mock.calls[0][1] as RequestInit).body));
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0]).toMatchObject({ entityId: id(100), text: "SYNTHETIC tema nuevo", expectedSource: { text: "SYNTHETIC reworded topic" } });
  });

  it("refuses a file with a key from another campaign and offers nothing to load", async () => {
    render(<CampaignTranslationsPanel {...props()} />);
    choose(filledWorksheet(downloaded(), tenWords, (records) => { records[4][0] = `category:${id(999)}:label`; }));
    const region = await check();
    const alert = await region.findByRole("alert");
    expect(alert).toHaveTextContent("Nothing was loaded.");
    expect(alert).toHaveTextContent("Row 5 has a key this campaign does not use.");
    expect(region.queryByRole("button", { name: /^Load / })).not.toBeInTheDocument();
    expect(boxes().filter((box) => box.value.startsWith("SYNTHETIC tema"))).toHaveLength(0);
  });

  it("refuses a worksheet made for another language, and drops the check when the language changes", async () => {
    render(<CampaignTranslationsPanel {...props()} />);
    choose(filledWorksheet(downloaded("vi"), tenWords));
    const region = await check();
    expect(await region.findByRole("alert")).toHaveTextContent("This worksheet is for Vietnamese. Choose Vietnamese above, then load it again.");
    fireEvent.click(screen.getByRole("button", { name: /Vietnamese/ }));
    expect(screen.queryByText("completed.csv")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Translator worksheet (Vietnamese)" })).toBeVisible();
  });

  it("refuses a file that is not UTF-8 and one that is too large", async () => {
    render(<CampaignTranslationsPanel {...props()} />);
    fireEvent.change(screen.getByLabelText("Load completed worksheet"), { target: { files: [new File([new Uint8Array([0x4b, 0x65, 0x79, 0xe9])], "latin.csv")] } });
    expect(await screen.findByText(/^That file is not saved as UTF-8/)).toBeVisible();
    const large = new File(["Key"], "large.csv");
    Object.defineProperty(large, "size", { value: 10 * 1024 * 1024 + 1 });
    fireEvent.change(screen.getByLabelText("Load completed worksheet"), { target: { files: [large] } });
    expect(await screen.findByText(/^That file is too large to be a translation worksheet/)).toBeVisible();
    expect(screen.queryByText("latin.csv")).not.toBeInTheDocument();
  });

  it("says the loaded words were not kept when this tab cannot store them", async () => {
    render(<CampaignTranslationsPanel {...props()} />);
    choose(filledWorksheet(downloaded(), tenWords));
    const region = await check();
    const load = await region.findByRole("button", { name: "Load 10 translations" });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("SYNTHETIC quota exceeded"); });
    fireEvent.click(load);
    expect(screen.getByText("10 translations loaded into the boxes below, but this tab could not keep a copy. Save them or download your drafts before you leave or refresh.")).toBeVisible();
    expect(boxes().filter((box) => box.value.startsWith("SYNTHETIC tema"))).toHaveLength(10);
  });

  it.each([
    ["a viewer", { canWrite: false }],
    ["a short inventory", { inventoryComplete: false }],
    ["unreadable translations", { translationsReadable: false }],
  ])("shows neither worksheet control to %s", (_name, overrides) => {
    render(<CampaignTranslationsPanel {...props(campaign(), overrides)} />);
    expect(screen.queryByRole("button", { name: "Download worksheet" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Load completed worksheet")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Translator worksheet" })).not.toBeInTheDocument();
  });
});

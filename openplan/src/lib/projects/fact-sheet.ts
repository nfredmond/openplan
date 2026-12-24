/**
 * The one-page project fact sheet: the handout a planner brings to a board
 * meeting, a workshop or a funding partner.
 *
 * REAL RECORDS ONLY. Every block prints a value the project record holds. A
 * block with nothing behind it is left out, heading and all, and one line near
 * the foot names what is not on the record, so a reader can tell "no cost
 * recorded" from "cost left off". Nothing is scored, modelled or estimated
 * here, and no run output or hash is printed.
 *
 * ONE PAGE BY ARITHMETIC, NOT BY SHRINKING TYPE. The summary is the planner's
 * own words and always prints whole. What gives way is the list of coming
 * deliverables (three, then two, then one) and the height of the map. The type
 * stays 11 pt. The estimate is deliberately generous: it assumes fewer
 * characters to a line than Letter paper holds, so a real page runs shorter
 * than the count.
 *
 * PURE. No I/O, no clock, no environment: the route passes the time it was
 * made and the workspace calendar.
 */

import { DRAWN_PLACE_SOURCE, UPLOADED_PLACE_SOURCE, placeHasResolvableIdentity } from "@/lib/geographies/place-of-record";
import { esc } from "@/lib/invoicing/html-escape";
import { formatProjectEstimate } from "@/lib/projects/estimated-cost";
import {
  PROJECT_DELIVERY_PHASE_LABELS,
  PROJECT_STATUS_LABELS,
  type ProjectDeliveryPhase,
  type ProjectStatus,
} from "@/lib/projects/project-record-fields";
import { buildPacketGeographyFigure, type PacketGeographyInput } from "@/lib/reports/geography-figure";
import { PACKET_GEOGRAPHY_SVG_STYLES, packetGeographySvg } from "@/lib/reports/html";
import { formatRecordedMoment, formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/** The most coming deliverables one sheet lists. */
export const FACT_SHEET_DELIVERABLE_LIMIT = 3;

export type ProjectFactSheetInput = {
  /** The workspace's name, printed as the agency. */
  agencyName: string | null;
  project: {
    name: string;
    summary: string | null;
    status: string;
    delivery_phase: string;
    place_label: string | null;
    estimated_cost_amount: number | string | null;
    estimated_cost_currency: string | null;
    estimated_cost_basis_year: number | null;
    /** Set when a source document is linked to the estimate, whether or not its title could be read. */
    estimated_cost_source_document_id: string | null;
    estimated_cost_source_title: string | null;
  };
  /** The project's own geometry, read in full. The sheet draws it or says there is none. */
  geography: PacketGeographyInput;
  /** Deliverables not complete and due today or later, soonest first. */
  upcomingDeliverables: Array<{ title: string; dueDate: string }>;
  /** How many such deliverables the project has in all. Overdue and finished ones are not counted. */
  upcomingDeliverableCount: number;
  /** When the sheet was made, as an instant with its offset. */
  generatedAt: string;
  /** The workspace calendar, or null when it could not be read. */
  calendar: WorkspaceCalendar | null;
};

export type ProjectFactSheet = { title: string; html: string };

// Letter paper less half-inch margins is 7.5 in by 10 in. The sheet claims
// 9.85 in of it, at 16 pt a line (11 pt type, 1.45 line height). Ordinary
// prose in this type runs about 95 characters across the page and 49 beside
// the map; the counts below are shorter on purpose.
const LINE_POINTS = 16;
const PAGE_LINES = Math.floor((9.85 * 72) / LINE_POINTS);
const WIDE_CHARS_PER_LINE = 88;
const NARROW_CHARS_PER_LINE = 42;
const CAPTION_CHARS_PER_LINE = 46;
const CAPTION_LINE_RATIO = 13.5 / LINE_POINTS;
const MAP_COLUMN_INCHES = 3.5;
const MAP_MAX_INCHES = 3.3;
const MAP_MIN_INCHES = 1.2;
const LEGEND_CORRIDOR_LIMIT = 6;

// A word longer than a line breaks where the line ends (`overflow-wrap` on the
// sheet), so it takes its length in lines like any other text. The short
// counts above cover the part line it may leave behind.
const wrapped = (text: string, perLine: number) => Math.max(1, Math.ceil(text.length / perLine));

function label<T extends string>(labels: Record<T, string>, value: string): string {
  const stored = value.trim();
  return Object.hasOwn(labels, stored) ? labels[stored as T] : stored.replaceAll("_", " ");
}

function listInWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function buildProjectFactSheet(input: ProjectFactSheetInput): ProjectFactSheet {
  const { project } = input;
  const timeZone = input.calendar?.timeZone ?? "UTC";
  const notRecorded: string[] = [];

  // ---- Summary: the planner's words, whole ---------------------------------
  const paragraphs = (project.summary ?? "")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (paragraphs.length === 0) notRecorded.push("a summary");
  const summaryLines = paragraphs.reduce((lines, paragraph) => lines + wrapped(paragraph, WIDE_CHARS_PER_LINE) + 0.65, 0);

  // ---- Map: only when the record holds something to draw -------------------
  const figure = buildPacketGeographyFigure(input.geography);
  if (!figure.hasDrawing) notRecorded.push("a location");
  const corridorLabels = figure.legend.filter((entry) => entry.kind === "corridor").map((entry) => entry.label);
  const corridorNames =
    corridorLabels.length > LEGEND_CORRIDOR_LIMIT
      ? `${corridorLabels.slice(0, LEGEND_CORRIDOR_LIMIT).join("; ")}; and ${corridorLabels.length - LEGEND_CORRIDOR_LIMIT} more.`
      : `${corridorLabels.join("; ")}.`;
  // The sheet writes its own caption. The figure's caveats are written for the
  // long report: they speak of "this packet", place identity and coordinates,
  // and would run to several hundred characters under a small map.
  const studyArea = input.geography.studyArea;
  const drew = (kind: string) => figure.shapes.some((shape) => shape.kind === kind);
  const areaDrawn = drew("area") || drew("extent-box");
  const unnamedArea = areaDrawn && !placeHasResolvableIdentity(studyArea);
  // What only the picture can show. It is set by the stylesheet, so a PDF made
  // without the picture does not describe a map that is not on the page. The
  // drawing letters its own scale, but at about 4 pt beside the facts.
  const drawingNote = figure.hasDrawing
    ? [
        "North is up.",
        "Streets are not shown.",
        figure.scaleBar ? `Scale bar: ${figure.scaleBar.label}.` : "",
        drew("extent-box") ? "The dashed box is the extent, not the boundary." : "",
        drew("marker") ? "The dot marks the project site." : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";
  // What the record holds, true with or without the picture.
  const caption = figure.hasDrawing
    ? [
        unnamedArea && studyArea?.source === DRAWN_PLACE_SOURCE ? "Study area drawn by hand." : "",
        unnamedArea && studyArea?.source === UPLOADED_PLACE_SOURCE ? "Study area from an uploaded file." : "",
        corridorLabels.length > 0 ? `${corridorLabels.length === 1 ? "Corridor" : "Corridors"}: ${corridorNames}` : "",
        input.geography.corridorLimitReached || input.geography.corridors.length > corridorLabels.length
          ? "Not every corridor is shown."
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";
  const captionLines = figure.hasDrawing
    ? wrapped(`${drawingNote} ${caption}`, CAPTION_CHARS_PER_LINE) * CAPTION_LINE_RATIO + 0.4
    : 0;

  // ---- Cost: exact as recorded, or said to be unreadable -------------------
  let costMarkup = "";
  let costLines = 0;
  if (project.estimated_cost_amount == null || !project.estimated_cost_currency) {
    notRecorded.push("an estimated cost");
  } else {
    const amount = formatProjectEstimate(project.estimated_cost_amount, project.estimated_cost_currency);
    const priceYear = project.estimated_cost_basis_year
      ? `Price year ${project.estimated_cost_basis_year}.`
      : "Price year not entered.";
    // An amount never prints as if its source were simply left off.
    const sourceTitle = project.estimated_cost_source_title?.trim();
    const source = sourceTitle
      ? `Source: ${sourceTitle}.`
      : project.estimated_cost_source_document_id
        ? "Source document could not be read."
        : "Source not recorded.";
    const detail = amount === "Invalid recorded estimate"
      ? "The estimate on the project record could not be read, so no amount is printed."
      : `Planning-level estimate. ${priceYear} ${source}`;
    costMarkup = `<section class="fact"><h2>Estimated cost</h2>${
      amount === "Invalid recorded estimate" ? "" : `<p class="amount">${esc(amount)}</p>`
    }<p>${esc(detail)}</p></section>`;
    costLines = 2.5 + wrapped(detail, figure.hasDrawing ? NARROW_CHARS_PER_LINE : WIDE_CHARS_PER_LINE);
  }

  // ---- Fixed blocks --------------------------------------------------------
  const generated = formatWorkspaceRecordTime(input.generatedAt, input.calendar);
  const standing = [
    `<strong>Status:</strong> ${esc(label<ProjectStatus>(PROJECT_STATUS_LABELS, project.status))}`,
    `<strong>Phase:</strong> ${esc(label<ProjectDeliveryPhase>(PROJECT_DELIVERY_PHASE_LABELS, project.delivery_phase))}`,
  ].join(" &middot; ");
  const place = project.place_label?.trim() ?? "";
  const headerLines = 3.8 + wrapped(project.name, 38) * 1.8 + (place ? 1.35 : 0);
  const footerLines = 2.2;

  // ---- Coming deliverables: the list gives way first -----------------------
  const dated = input.upcomingDeliverables
    .map((item) => ({ title: item.title.trim(), due: formatRecordedMoment(item.dueDate, timeZone) }))
    .filter((item): item is { title: string; due: string } => Boolean(item.title && item.due));
  if (dated.length === 0) notRecorded.push("deliverables due from today on");
  const gapsLine = notRecorded.length > 0 ? `Not yet recorded for this project: ${listInWords(notRecorded)}.` : "";
  const gapsLines = gapsLine ? wrapped(gapsLine, WIDE_CHARS_PER_LINE) + 0.9 : 0;
  // The extra line is the space above the band of map and facts.
  const fixedLines = headerLines + summaryLines + gapsLines + footerLines + 1;
  const listChars = figure.hasDrawing ? NARROW_CHARS_PER_LINE : WIDE_CHARS_PER_LINE;
  const listLines = (count: number) =>
    count === 0
      ? 0
      : 1.9 +
        dated.slice(0, count).reduce((lines, item) => lines + wrapped(`${item.due} ${item.title}`, listChars) * 1.13, 0) +
        (Math.max(input.upcomingDeliverableCount, dated.length) > count ? 1.15 : 0);
  let shown = Math.min(FACT_SHEET_DELIVERABLE_LIMIT, dated.length);
  while (shown > 1 && fixedLines + costLines + listLines(shown) > PAGE_LINES) shown -= 1;
  const more = Math.max(input.upcomingDeliverableCount, dated.length) - shown;
  const listMarkup = shown > 0
    ? `<section class="fact"><h2>Coming up</h2><ul>${dated
        .slice(0, shown)
        .map((item) => `<li><strong>${esc(item.due)}:</strong> ${esc(item.title)}</li>`)
        .join("")}</ul>${
        more > 0
          ? `<p class="more">${more} more ${more === 1 ? "is" : "are"} due later.</p>`
          : ""
      }</section>`
    : "";

  // ---- Map height: what the page has left, never more than its own shape ---
  const hasFacts = Boolean(costMarkup || listMarkup);
  let mapMarkup = "";
  if (figure.hasDrawing) {
    const naturalInches = ((hasFacts ? MAP_COLUMN_INCHES : 7.5) * figure.heightUnits) / figure.widthUnits;
    const roomInches = ((PAGE_LINES - fixedLines - captionLines) * LINE_POINTS) / 72;
    const heightInches = Math.max(MAP_MIN_INCHES, Math.min(MAP_MAX_INCHES, naturalInches, roomInches));
    mapMarkup = `<figure class="map"><div class="drawing" style="height: ${heightInches.toFixed(2)}in">${packetGeographySvg(figure)}</div><figcaption data-drawing-note="${esc(drawingNote)}">${esc(caption)}</figcaption></figure>`;
  }

  const title = `${project.name} fact sheet`;
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
    <style>
      @page { size: Letter; margin: 0.5in; }
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      body { margin: 0; background: #ffffff; color: #13222b; font: 11pt/1.45 Arial, Helvetica, sans-serif; }
      .sheet { max-width: 7.5in; margin: 0 auto; padding: 16px; overflow-wrap: anywhere; }
      .masthead { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 16px; font-size: 9.5pt; letter-spacing: 0.04em; text-transform: uppercase; color: #3b4952; border-bottom: 2px solid #15653a; padding-bottom: 6px; }
      h1 { margin: 12px 0 0; font-size: 24pt; line-height: 1.15; }
      .place { margin: 4px 0 0; font-size: 12pt; color: #3b4952; }
      .standing { margin: 8px 0 0; }
      .summary p { margin: 10px 0 0; }
      .band { display: grid; gap: 14px 22px; margin-top: 16px; }
      .band.with-map { grid-template-columns: ${MAP_COLUMN_INCHES}in minmax(0, 1fr); }
      .map { margin: 0; }
      .drawing svg { display: block; width: 100%; height: 100%; }
${PACKET_GEOGRAPHY_SVG_STYLES}
      .map figcaption { margin-top: 6px; font-size: 9.5pt; line-height: 1.42; color: #3b4952; }
      .map figcaption::before { content: attr(data-drawing-note) " "; }
      .fact + .fact { margin-top: 14px; }
      h2 { margin: 0; font-size: 9.5pt; letter-spacing: 0.06em; text-transform: uppercase; color: #15653a; }
      .fact p { margin: 2px 0 0; }
      .fact .amount { font-size: 15pt; font-weight: 700; }
      .fact ul { margin: 2px 0 0; padding: 0; list-style: none; }
      .fact li { margin-top: 2px; }
      .fact .more, .gaps { color: #3b4952; }
      .gaps { margin: 14px 0 0; }
      .foot { margin: 14px 0 0; padding-top: 6px; border-top: 1px solid rgba(19, 34, 43, 0.25); font-size: 9.5pt; color: #3b4952; }
      @media (max-width: 640px) { .band.with-map { grid-template-columns: minmax(0, 1fr); } h1 { font-size: 19pt; } }
      @media print { .sheet { padding: 0; } .band, .fact, .map { break-inside: avoid; } }
    </style>
  </head>
  <body>
    <main class="sheet">
      <div class="masthead">${input.agencyName?.trim() ? `<div>${esc(input.agencyName.trim())}</div>` : ""}<div>Project fact sheet</div></div>
      <h1>${esc(project.name)}</h1>
      ${place ? `<p class="place">${esc(place)}</p>` : ""}
      <p class="standing">${standing}</p>
      ${paragraphs.length > 0 ? `<section class="summary">${paragraphs.map((paragraph) => `<p>${esc(paragraph)}</p>`).join("")}</section>` : ""}
      ${
        mapMarkup || hasFacts
          ? `<div class="band${mapMarkup && hasFacts ? " with-map" : ""}">${mapMarkup}${hasFacts ? `<div class="facts">${costMarkup}${listMarkup}</div>` : ""}</div>`
          : ""
      }
      ${gapsLine ? `<p class="gaps">${esc(gapsLine)}</p>` : ""}
      <p class="foot">From the OpenPlan project record, generated ${esc(generated)}.</p>
    </main>
  </body>
</html>`;

  return { title, html };
}

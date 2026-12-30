"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, MapPin, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PortalRecoveryCopy, PortalPriorReceipt, receiptText, SaveReceipt, type PriorReceipt, type RecoveryMessage } from "./portal-recovery-copy";
import { commentWords, UnsentInBrowser, WordsNotSent } from "./portal-not-sent";
import { Textarea } from "@/components/ui/textarea";
import { PublicSubscribeForm } from "./public-subscribe-form";
import { cn } from "@/lib/utils";
import { parseEngagementGeometry } from "@/lib/engagement/geometry";
import { PORTAL_PHOTO_BYTES } from "@/lib/engagement/portal-photo";
import {
  AGE_BANDS,
  HOUSEHOLD_TENURE,
  LANGUAGES,
  RACE_ETHNICITY,
  demographicLabel,
} from "@/lib/engagement/demographics";
import type { EngagementGeometry } from "@/lib/engagement/geometry";
import type { EngagementDrawMode } from "@/lib/engagement/draw-state";
import type { ParticipantContextLayerSet } from "@/lib/engagement/context-layers";
import type { PortalMapFraming } from "@/lib/engagement/public-portal-data";
import { commentDraftKey, photoUploadKey, replaceHeld, type HeldText } from "@/lib/engagement/held-text";
import { submitPortalInput } from "@/lib/engagement/submit-portal-input";
import { OperatorDetail } from "@/components/ui/read-failure-notice";
import { PORTAL_DEFAULT_LOCALE, PORTAL_LOCALE_DIRECTION } from "@/lib/engagement/portal-i18n/locales";
import type { PortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import { formatPortalDateTime, formatPortalMegabytes, formatPortalNumber } from "@/lib/engagement/portal-i18n/format";
import { portalMapFramingSentence } from "@/lib/engagement/portal-i18n/map-framing-words";
import { buildGeometryPickerWords } from "@/lib/engagement/portal-i18n/drawing-map-words";
import {
  portalMessageView,
  portalTextDisclosureView,
  portalTextLang,
  type PortalDisclosureView,
} from "@/lib/engagement/portal-i18n/provenance";
import type { PortalText } from "@/lib/engagement/portal-i18n/operator-text";
import { GEOMETRY_PICKER_CAN_DRAW, GeometryPickerMap } from "./geometry-picker-map";

const PUBLIC_SELECT_CLASS =
  "flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/20";

const PHOTO_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"];

export type PortalFormCategory = {
  id: string;
  color?: string | null;
  labelText: PortalText;
};

/**
 * WHERE THE RESIDENT'S PLACE COMES FROM — the one thing that genuinely differs
 * between the three doors, expressed as data rather than as two components.
 *
 * `"stage"` — the map is the PAGE (`/engage/<token>`): a full-screen stage owns
 * the drawing, the shell owns the geometry, and this form owns only the buttons
 * that say what to draw. It cannot own the map, because the map is not inside it.
 *
 * `"inline"` — the map is a FIELD (`/engage/<token>/about`, `/embed/<token>`):
 * there is no stage, so the form mounts its own `GeometryPickerMap` in the
 * "where" step and holds the geometry itself.
 *
 * Everything else — every field, every validation rule, every payload key, every
 * sentence — is the same on all three, which is the entire point of this module.
 */
export type PortalFormPlace =
  | {
      source: "stage";
      geometry: EngagementGeometry | null;
      onClearGeometry: () => void;
      onRestoreGeometry?: (geometry: EngagementGeometry) => void;
      drawMode: EngagementDrawMode;
      onDrawModeChange: (mode: EngagementDrawMode) => void;
      /**
       * Whether there is a stage beside this form at all.
       *
       * FALSE CHANGES WHAT THE FIRST STEP IS, not just how it looks: with no map
       * a resident has no way to say WHERE, and on a surface built around a map
       * that gap is the whole point. The step becomes a plain text field, and
       * what they type is folded into the comment (there is no column for it)
       * under a labelled line in their own language.
       */
      mapAvailable: boolean;
    }
  | {
      source: "inline";
      /**
       * Where the form's own map opens AND why. The reason travels with the
       * camera because the form has to say something different when nothing
       * framed the map: a continent shown without comment reads as a study area.
       */
      mapFraming: PortalMapFraming;
      /** The campaign's published GIS context, drawn under the resident's sketch. */
      contextLayers: ParticipantContextLayerSet | null;
    };

/** The steps, in the order a person is walked through them. */
/**
 * A store that never changes, used only to tell the server render apart from the
 * hydrated client. `useSyncExternalStore` is React's own hydration-safe way to
 * ask that question; setting state in an effect would do the same thing and is
 * forbidden by lint here, for good reasons that happen not to apply.
 */
const subscribeToNothing = () => () => {};

/**
 * Fetches the campaign as it is now, under words already typed. Mounted only
 * when a send was refused because the campaign changed or stopped taking comments.
 */
function CampaignRefresh() {
  const router = useRouter();
  useEffect(() => router.refresh(), [router]);
  return null;
}

type StepId = "where" | "what" | "extras" | "you" | "send";

/**
 * THE ONE FORM A MEMBER OF THE PUBLIC FILLS IN — guided, one question at a time,
 * in plain words, on every route that asks them anything.
 *
 * ================== WHY THIS FILE EXISTS: TWO FORMS, ONE JOB ==================
 *
 * Until 2026-08-14 there were two implementations of this form. `/engage/<token>`
 * rendered a guided rail beside the full-screen map; `/engage/<token>/about` and
 * `/embed/<token>` rendered `SubmissionForm`, a stacked wall of seven inputs
 * that lived inside `public-engagement-portal.tsx`. Both were reachable by the
 * public. They disagreed about real things, and every disagreement fell on the
 * older one:
 *
 *   - the rail answered a refusal from the API in the RESIDENT'S language and
 *     kept the server's English for the operator; the stacked form printed the
 *     API's literal "Invalid submission" to a Spanish reader;
 *   - the rail refused to send an empty comment on its own side; the stacked
 *     form relied on the browser's `required`, then showed the resident whatever
 *     English the API answered with;
 *   - the rail sent through `submitPortalInput`; the stacked form had its own
 *     copy of the two-step photo flow and the demographics shape, and trimmed
 *     nothing, so `title: "   "` reached the database as three spaces;
 *   - the rail printed the map's framing from the catalog; the stacked form
 *     printed English prose composed server-side.
 *
 * This repository has a recorded name for that shape: a shared capability living
 * inside one of its two callers gets reimplemented, wrongly, by the other. The
 * fix is not to keep them in step. It is for there to be one of them.
 *
 * WHAT IS NOT HERE, AND IS NOT LOST. The survey, the comment feed, the
 * close-the-loop record, the topic descriptions and the email subscription are
 * not part of the submission form on any route — they surround it on the context
 * page and the embed, and they are one link away from the map. This component
 * asks a resident what they think and sends it; nothing else.
 *
 * WHAT NO TEST OF THIS FILE CAN PROVE: jsdom applies no stylesheet, has no box
 * model, and does not run Mapbox GL. Nothing asserted about this component is
 * evidence about width, scrolling, or whether a map draws.
 */
export function PortalSubmissionForm({
  shareToken,
  campaignTitle,
  configurationVersionId,
  acceptingSubmissions,
  categories,
  demographicsEnabled,
  emailUpdatesAvailable = false,
  timeZone = "UTC",
  translator,
  place,
  parentItemId = null,
  replyingToLabel = null,
  onCancelReply,
  onSendingChange,
  previewMode = false,
  className,
}: {
  shareToken: string;
  /** Names the campaign on the receipt a resident keeps. */
  campaignTitle: string;
  configurationVersionId?: string | null;
  acceptingSubmissions: boolean;
  categories: PortalFormCategory[];
  demographicsEnabled: boolean;
  /**
   * Offer email updates under the receipt. Only the map surfaces set it: the
   * About page already carries the same box.
   */
  emailUpdatesAvailable?: boolean;
  /** The agency's calendar zone, for dates. Absent means UTC. */
  timeZone?: string;
  /** The participant's language. Every string below comes through it. */
  translator: PortalTranslator;
  place: PortalFormPlace;
  /**
   * REPLYING TO SOMEBODY ELSE'S COMMENT. Only the surfaces that show the feed
   * can start one, so only they ever set this — but the field travels in the
   * payload from every route, because a form that quietly dropped it would turn
   * a reply into a new top-level comment with no thread and no way back.
   */
  parentItemId?: string | null;
  replyingToLabel?: string | null;
  onCancelReply?: () => void;
  /** True while a comment is on its way. The page around the form holds still with it. */
  onSendingChange?: (sending: boolean) => void;
  /** Operator preview: render the real form, send nothing. */
  previewMode?: boolean;
  className?: string;
}) {
  const { t, bcp47 } = translator;

  /*
    ALWAYS "where" FIRST, with or without a map. Starting at "what" when the map
    is missing was the same defect in miniature: it silently withdrew the only
    remaining way to say where, from exactly the residents whose page was already
    degraded.
  */
  /**
   * WHETHER THIS FORM CAN ACTUALLY ANSWER A CLICK YET.
   *
   * The step machine is React state, so before hydration the buttons are
   * server-rendered markup with no handler attached. A click that lands in that
   * window does nothing at all, and the button gives no sign of it — which on a
   * slow phone, or against a struggling server, reads exactly like a broken
   * product.
   *
   * A tester hit precisely this on 2026-08-14 and filed it as a blocker: "Next"
   * never advanced past step 1, by mouse, by forced click, and by keyboard, on
   * desktop and on mobile. It did not reproduce afterwards on a healthy server,
   * and the reason it looked total is that every one of those attempts landed
   * before the page could respond. The sibling stage-gate regression script
   * records the same mechanism on a different control and calls it "a real thing
   * a fast planner can hit, not just a test problem".
   *
   * So the button says so instead of lying. It is disabled until this effect
   * runs, which is the first moment a click can be heard. This form needs
   * JavaScript regardless — the whole step machine is state — so a disabled
   * moment is honest rather than a capability lost.
   */
  const canRespond = useSyncExternalStore(
    subscribeToNothing,
    () => true, // client, once hydrated
    () => false // server render, and the hydration pass that must match it
  );

  const [step, setStep] = useState<StepId>("where");
  const [body, setBody] = useState("");
  const [whereWords, setWhereWords] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [title, setTitle] = useState("");
  const [submittedBy, setSubmittedBy] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  // An upload can survive a failed submit and a reload. Older drafts have no filename.
  const [uploadedPhotoName, setUploadedPhotoName] = useState<string | null>(null);
  const photoName = photoFile?.name ?? uploadedPhotoName;
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [checkingPhoto, setCheckingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<PortalDisclosureView | null>(null);
  const [website, setWebsite] = useState("");
  const [ageBand, setAgeBand] = useState("");
  const [zip5, setZip5] = useState("");
  const [primaryLanguage, setPrimaryLanguage] = useState("");
  const [raceEthnicity, setRaceEthnicity] = useState<string[]>([]);
  const [householdTenure, setHouseholdTenure] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [requestId, setRequestId] = useState("");
  // `body` and `title` are the words that were sent. Receipts kept before 2026-12-29 lack them.
  const [receipt, setReceipt] = useState<{ submissionId: string; receivedAt: string | null; body?: string; title?: string } | null>(null);
  const [priorReceipt, setPriorReceipt] = useState<PriorReceipt | null>(null);
  const [draftWarning, setDraftWarning] = useState<RecoveryMessage | null>(null);
  const draftKey = commentDraftKey(shareToken, parentItemId ?? "new");
  // Nothing is written under a key until that key has been read. Cancelling a
  // reply changes the key while the form is open, and a second unsent comment
  // may be saved under the new one.
  const [restoredKey, setRestoredKey] = useState<string | null>(null);
  const draftReady = restoredKey === draftKey;
  // Counts reads of the same key again, after another tab wrote to it.
  const [rereads, setRereads] = useState(0);
  const heldDraft = useRef<HeldText>({ key: draftKey, text: null });
  // What a cancelled reply was moved from. It goes once the new key holds the text.
  const movedFrom = useRef<HeldText | null>(null);
  // What the resident had here when it was last kept. Null while a read draft goes on screen.
  const keptWords = useRef<string | null>(null);
  // Comments closed while this was being written, as the refusal of a send said.
  const [closed, setClosed] = useState<"comments" | "campaign" | null>(null);
  // How many sends the campaign refused because it had changed.
  const [refreshes, setRefreshes] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<PortalDisclosureView | null>(null);
  // The mark the campaign refused as outside its area. The refusal stands until it moves or goes.
  const [refusedPlace, setRefusedPlace] = useState<EngagementGeometry | null>(null);
  /*
    THE SERVER'S OWN ENGLISH SENTENCE, kept for whoever runs the deployment and
    never shown to the resident as prose. The stacked form used to render it
    directly, so a resident on a Spanish or Farsi page who sent an empty comment
    was answered with the API's literal "Invalid submission".
  */
  const [operatorErrorDetail, setOperatorErrorDetail] = useState<string | null>(null);
  /*
    THE ONE REQUIRED ANSWER, ENFORCED BY THIS COMPONENT rather than by the
    browser. `required` on the textarea only fires while the textarea is on
    screen, and on the send step it is not — a resident could walk to the end
    without typing, press Send, and post an empty body.
  */
  const [needsBody, setNeedsBody] = useState(false);
  // The form keeps the drawing for an inline map or a sidebar without a restore callback.
  const [inlineGeometry, setInlineGeometry] = useState<EngagementGeometry | null>(null);
  // Raised whenever the form, not the resident's drawing, sets the place, so the map redraws.
  const [redrawCount, setRedrawCount] = useState(0);
  const restoreStage = useRef(place.source === "stage" ? place.onRestoreGeometry : undefined);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // Send unmounts the form, and the focused button with it. Without a new focus
  // target the browser drops focus to <body> and a screen reader announces
  // nothing, so a resident cannot tell the comment arrived. Only a send made on
  // this page moves focus; a receipt restored on reload leaves focus alone.
  const receivedHeadingRef = useRef<HTMLHeadingElement>(null);
  const [focusReceipt, setFocusReceipt] = useState(false);
  useEffect(() => {
    if (!submitted || !focusReceipt) return;
    receivedHeadingRef.current?.focus();
    setFocusReceipt(false);
  }, [submitted, focusReceipt]);

  useEffect(() => {
    if (!isSubmitting) return;
    onSendingChange?.(true);
    return () => onSendingChange?.(false);
  }, [isSubmitting, onSendingChange]);

  useEffect(() => {
    if (previewMode || draftReady) return;
    // Browser storage is an external system. Restore once per campaign/thread,
    // before enabling writes, so an empty hydration state cannot erase a draft.
    queueMicrotask(() => {
      try {
        let raw: string | null;
        try { raw = localStorage.getItem(draftKey); }
        catch { setRequestId(crypto.randomUUID()); setDraftWarning("recovery.storageUnavailable"); setRestoredKey(draftKey); return; }
        const before = heldDraft.current;
        heldDraft.current = { key: draftKey, text: raw };
        keptWords.current = null;
        let saved = raw ? JSON.parse(raw) : null;
        if (saved && (saved.version !== 1 || typeof saved.body !== "string" || typeof saved.requestId !== "string" || !/^[0-9a-f-]{36}$/i.test(saved.requestId) || [saved.whereWords,saved.categoryId,saved.title,saved.submittedBy,saved.ageBand,saved.zip5,saved.primaryLanguage,saved.householdTenure].some(value => value != null && typeof value !== "string") || (saved.raceEthnicity && (!Array.isArray(saved.raceEthnicity) || saved.raceEthnicity.some((value: unknown) => typeof value !== "string"))) || (saved.priorReceipt && typeof saved.priorReceipt.submissionId !== "string") || (saved.receipt && typeof saved.receipt.submissionId !== "string"))) throw new Error("Unrecognized draft");
        const unsent = saved && !saved.receipt && (saved.hadPhoto || saved.geometry || saved.raceEthnicity?.length || [saved.body, saved.whereWords, saved.categoryId, saved.title, saved.submittedBy, saved.ageBand, saved.zip5, saved.primaryLanguage, saved.householdTenure].some((value) => value?.trim()));
        // In a form already open, only another unsent comment replaces what is on screen.
        if (restoredKey !== null && !unsent) { saved = null; movedFrom.current = before; }
        setRequestId((current) => saved?.requestId || current || crypto.randomUUID());
        if (saved) {
          // A photo chosen for the reply does not belong to this comment.
          setPhotoFile(null); setPhotoPreviewUrl(null); setPhotoError(null);
          if (photoInputRef.current) photoInputRef.current.value = "";
          setBody(saved.body); setWhereWords(saved.whereWords ?? ""); setCategoryId(saved.categoryId ?? "");
          setTitle(saved.title ?? ""); setSubmittedBy(saved.submittedBy ?? "");
          setAgeBand(saved.ageBand ?? ""); setZip5(saved.zip5 ?? ""); setPrimaryLanguage(saved.primaryLanguage ?? ""); setRaceEthnicity(saved.raceEthnicity ?? []); setHouseholdTenure(saved.householdTenure ?? ""); setPriorReceipt(saved.priorReceipt ?? null);
          const parsedGeometry = saved.geometry ? parseEngagementGeometry(saved.geometry) : null;
          if (parsedGeometry && !parsedGeometry.ok && !saved.receipt) throw new Error("Unreadable drawing");
          const restored = parsedGeometry?.ok ? parsedGeometry.geometry : null;
          // A cleared or unfinished drawing comes back from the stage as null.
          // Keeping a second copy here would put the old location back on the comment.
          setInlineGeometry(restoreStage.current ? null : restored);
          if (restored) restoreStage.current?.(restored);
          setRedrawCount((count) => count + 1);
          if (saved.receipt) { setReceipt(saved.receipt); setSubmitted(true); }
          // A photo that reached the server before the reload is shown as attached, with a way to remove it.
          const uploaded = !saved.receipt && localStorage.getItem(photoUploadKey(shareToken, saved.requestId));
          setUploadedPhotoName(uploaded ? (typeof saved.photoName === "string" ? saved.photoName : "") : null);
          if (unsent && saved.configurationVersionId && saved.configurationVersionId !== configurationVersionId) setDraftWarning("recovery.changed");
          else if (saved.hadPhoto && !uploaded && !saved.receipt) setDraftWarning("recovery.photoRestored");
          // Somebody else may have written it on a shared phone, so say it came back.
          else if (unsent) setDraftWarning("recovery.restored");
        }
        setRestoredKey(draftKey);
      } catch {
        setDraftWarning("recovery.unreadable");
      }
    });
  }, [draftKey, draftReady, restoredKey, rereads, previewMode, configurationVersionId, shareToken]);

  useEffect(() => {
    if (!draftReady || previewMode || !requestId) return;
    const typed = { body, whereWords, categoryId, title, submittedBy, ageBand, zip5, primaryLanguage, raceEthnicity, householdTenure,
      geometry: place.source === "stage" ? place.geometry ?? inlineGeometry : inlineGeometry, hadPhoto: photoName !== null, photoName };
    const words = JSON.stringify(typed);
    const kept = replaceHeld(
      heldDraft.current,
      JSON.stringify({ version: 1, configurationVersionId, requestId, ...typed, priorReceipt, photoName: receipt ? undefined : photoName, receipt }),
      !receipt && keptWords.current !== null && keptWords.current !== words
    );
    if (kept === "blocked") {
      // What was sent does not stay behind as an unsent copy.
      if (receipt) replaceHeld(heldDraft.current, null);
      setDraftWarning("recovery.storageUnavailable");
      return;
    }
    keptWords.current = words;
    if (kept === "done" && movedFrom.current) { replaceHeld(movedFrom.current, null); movedFrom.current = null; }
  }, [draftReady, previewMode, draftKey, configurationVersionId, requestId, body, whereWords, categoryId, title, submittedBy, place, inlineGeometry, photoName, receipt, ageBand, zip5, primaryLanguage, raceEthnicity, householdTenure, priorReceipt]);

  const photoLimit = formatPortalMegabytes(PORTAL_PHOTO_BYTES, bcp47);
  const optionalHint = t("survey.optional");
  // A topic the team removed since is neither shown nor sent.
  const topicId = categories.some((category) => category.id === categoryId) ? categoryId : "";

  /*
    CAN A RESIDENT DRAW AT ALL, on this route, on this deployment? The two
    sources answer the same question about the same access token — the shell
    decides it server-side and hands it down; the picker reads it at module
    scope. Both are honoured rather than one, so no render site can produce a
    "where" step that offers a map that is not there.
  */
  const [inlineMapFailed, setInlineMapFailed] = useState(false);
  const canDraw = place.source === "stage" ? place.mapAvailable : GEOMETRY_PICKER_CAN_DRAW && !inlineMapFailed;
  const geometry = place.source === "stage" ? place.geometry ?? inlineGeometry : inlineGeometry;
  const placeOutside = refusedPlace !== null && refusedPlace === geometry;
  const problem = placeOutside ? portalMessageView(translator, "portal.placeOutside") : error;

  const clearGeometry = () => {
    if (place.source === "stage") place.onClearGeometry();
    setInlineGeometry(null);
    setRedrawCount((count) => count + 1);
  };

  /*
    THE MAP'S OWN WORDS, in the resident's language, memoised because the picker
    takes them as a prop and a fresh object every keystroke in the rail would
    remount nothing but would churn every child that depends on it.
  */
  const pickerWords = useMemo(() => buildGeometryPickerWords(translator), [translator]);

  const steps: StepId[] = ["where", "what", "extras", "you", "send"];
  const stepIndex = steps.indexOf(step);
  const hasBody = body.trim().length > 0;

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  /*
    A resident sent back to the "what" step lands ON the box they have to fill.
    Without the focus the correction is a sentence in a rail they have to find,
    which on a phone is a scroll away from where their thumb already was.
  */
  useEffect(() => {
    if (needsBody && step === "what") bodyRef.current?.focus();
  }, [needsBody, step]);

  /*
    A step the resident moves to takes focus on its heading. Without this, focus
    stayed on the Next button, the new step's field sat behind it, and the move
    from "About you" to "Final review" swaps Next for Send, so focus fell to <body>
    and a keyboard resident tabbed through the map toolbar again to find Send.
    Only a move the resident makes takes focus; opening the page does not.
  */
  const stepCounterId = useId();
  const nameHintId = useId();
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const replyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (parentItemId) replyRef.current?.focus();
  }, [parentItemId]);
  const [focusStepHeading, setFocusStepHeading] = useState(false);
  useEffect(() => {
    if (!focusStepHeading) return;
    stepHeadingRef.current?.focus();
    setFocusStepHeading(false);
  }, [step, focusStepHeading]);

  /*
    The topic caveat, said ONCE under the control. A `<select>` cannot put a
    provenance badge on an `<option>`, so each option carries the language it is
    actually written in and the sentence explaining machine translation is
    deduplicated beneath — ten machine-translated topics are one fact about this
    campaign, not ten.
  */
  const topicDisclosures = useMemo(() => {
    const seen = new Map<string, PortalDisclosureView>();
    for (const category of categories) {
      // The page notice explains untranslated text, so the menu only labels it.
      const view = category.labelText.provenance === "untranslated" && translator.locale !== "en"
        ? portalMessageView(translator, "provenance.untranslated.label")
        : portalTextDisclosureView(category.labelText, translator);
      if (view && !seen.has(view.sentence)) seen.set(view.sentence, view);
    }
    return [...seen.values()];
  }, [categories, translator]);

  function forgetUploadedPhoto() {
    setUploadedPhotoName(null);
    setDraftWarning((current) => (current === "recovery.photoRestored" ? "recovery.restored" : current));
    try { localStorage.removeItem(photoUploadKey(shareToken, requestId)); } catch { /* Storage may be disabled. */ }
  }

  function clearPhoto() {
    forgetUploadedPhoto();
    setPhotoFile(null);
    setPhotoError(null);
    setPhotoPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return null;
    });
    if (photoInputRef.current) photoInputRef.current.value = "";
  }

  async function handlePhotoChange(file: File | null) {
    setPhotoError(null);
    if (!file) {
      clearPhoto();
      return;
    }
    if (!PHOTO_CONTENT_TYPES.includes(file.type)) {
      // Refuse this file only. A photo already attached stays attached.
      if (photoInputRef.current) photoInputRef.current.value = "";
      setPhotoError(portalMessageView(translator, "portal.photoWrongType"));
      return;
    }
    const input = photoInputRef.current;
    const url = URL.createObjectURL(file);
    setCheckingPhoto(true);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (input !== photoInputRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      forgetUploadedPhoto();
      setPhotoFile(file);
      setPhotoPreviewUrl(url);
    } catch {
      URL.revokeObjectURL(url);
      if (input && input === photoInputRef.current) {
        input.value = "";
        setPhotoError(portalMessageView(translator, "portal.photoUnreadable"));
      }
    } finally {
      setCheckingPhoto(false);
    }
  }

  /**
   * The comment as it will be stored.
   *
   * A typed place has NO COLUMN of its own — the schema records geometry, and a
   * sentence is not geometry. Rather than add a column for a field that only
   * exists when the map is broken, it is folded into the comment under a labelled
   * line, in the resident's own language, so the person reading the comment sees
   * it as part of what was written rather than as metadata that went missing.
   */
  function composeBody(): string {
    const placeWords = whereWords.trim();
    if (!placeWords) return body;
    return `${body}\n\n${t("portal.whereRecorded", { place: placeWords })}`;
  }

  function resetForm() {
    // A reply keeps its text under its own key, which nothing writes again.
    const newer = replaceHeld(heldDraft.current, null) === "newer";
    setRequestId(crypto.randomUUID());
    setReceipt(null);
    setDraftWarning(null);
    // What another tab wrote since is not cleared but opened.
    setRestoredKey(newer ? null : draftKey);
    if (newer) setRereads((count) => count + 1);
    setSubmitted(false);
    setBody("");
    setWhereWords("");
    setCategoryId("");
    setTitle("");
    setSubmittedBy("");
    clearPhoto();
    setWebsite("");
    setPriorReceipt(null);
    setAgeBand("");
    setZip5("");
    setPrimaryLanguage("");
    setRaceEthnicity([]);
    setHouseholdTenure("");
    setError(null);
    setOperatorErrorDetail(null);
    setNeedsBody(false);
    clearGeometry();
    onCancelReply?.();
    setStep("where");
    // The button that was pressed is gone with what it cleared.
    setFocusStepHeading(true);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Belt behind the disabled button: a preview must never write to the public
    // record, however the submit was triggered.
    if (previewMode) return;

    /*
      A SUBMIT FROM ANYWHERE BUT THE REVIEW STEP IS NOT A DECISION TO SEND.

      The review step exists so a resident sees what they are about to hand to a
      public agency, under their own name, before it goes. Anything that posts
      without passing through it has taken that away from them — and there is
      more than one way in. A shared DOM node changing `type` under a "Next"
      click was the one measured on 2026-08-15 (four runs, four unreviewed
      comments in the database). Implicit submission is another: pressing Enter
      in the name field is a submit event from the "you" step, and the browser
      offers it for free on any single-input form.

      So the guard is here rather than only on the button. Whatever raised the
      event, an early submit becomes what the resident almost certainly meant —
      go to the review step — and `goToStep` still refuses to skip an empty
      comment box on the way.
    */
    if (step !== "send") {
      goToStep("send");
      return;
    }

    /*
      NOTHING WRITTEN, NOTHING SENT. The API refuses an empty body with an
      English literal, so a request made from here would come back as a sentence
      in the wrong language for the resident and as a wasted round trip for the
      agency. Answered on this side, in their language, on the step that holds
      the box.
    */
    if (!hasBody) {
      setNeedsBody(true);
      setStep("what");
      setError(null);
      setOperatorErrorDetail(null);
      return;
    }

    await send(geometry);
  }

  async function send(marked: EngagementGeometry | null) {
    setError(null);
    setRefusedPlace(null);
    setOperatorErrorDetail(null);
    setIsSubmitting(true);

    const sent = { body: composeBody(), title: title.trim() };
    const result = await submitPortalInput({
      shareToken,
      configurationVersionId,
      requestId: requestId || undefined,
      ...sent,
      categoryId: topicId,
      parentItemId,
      submittedBy,
      geometry: marked,
      photoFile,
      keepUploadedPhoto: uploadedPhotoName !== null,
      website,
      demographics: demographicsEnabled
        ? { ageBand, zip5, primaryLanguage, raceEthnicity, householdTenure }
        : null,
    });

    setIsSubmitting(false);

    if (result.ok) {
      const received = { submissionId: result.submissionId, receivedAt: result.receivedAt, ...sent };
      const copy = heldDraft.current;
      // Kept at once: the form may have been closed before this reply came.
      if (copy.text) replaceHeld(copy, JSON.stringify({ ...JSON.parse(copy.text), receipt: received }));
      setReceipt(received);
      setSubmitted(true);
      setFocusReceipt(true);
      return;
    }

    if (result.campaignChanged) {
      // Said by the button that was pressed, and only there.
      setError(portalMessageView(translator, "recovery.changed"));
      setDraftWarning((current) => (current === "recovery.changed" ? "recovery.restored" : current));
      setRefreshes((count) => count + 1);
      return;
    }

    if (result.closed) {
      setClosed(result.closed);
      setFocusStepHeading(true);
      return;
    }

    if (result.outsideArea) {
      // Sending the same mark again can never work, so the way on is beside the reason.
      setRefusedPlace(marked);
      return;
    }

    /*
      WHAT A RESIDENT IS TOLD IS ALWAYS A TRANSLATED SENTENCE. Every route under
      `/api/engage/` answers in English literals — "Invalid submission", "Too
      many recent submissions from this connection" — and this surface may be
      showing Spanish or Farsi. Rendering the API's string put untranslated
      English in front of exactly the resident least able to read it, correctly
      marked `lang="en"` and still useless to them.

      The English is not thrown away: it is the only clue about WHY, and it is
      kept for whoever runs the deployment behind `OperatorDetail`.
    */
    setError(
      result.photoError === "tooLarge" ? portalMessageView(translator, "portal.photoTooLarge", { limit: photoLimit })
        : result.photoError === "unreadable" ? portalMessageView(translator, "portal.photoUnreadable")
        : portalMessageView(translator, result.stage === "photo" ? "portal.photoFailed" : "portal.submitFailed")
    );
    if (result.previousReceipt) { setFocusReceipt(true); setPriorReceipt(result.previousReceipt); }
    setOperatorErrorDetail(result.serverMessage);
  }

  if (!previewMode && !draftReady && draftWarning === "recovery.unreadable") return <div className="space-y-3 p-5" role="alert">
    <p><PortalRecoveryCopy translator={translator} message={draftWarning}/></p><Button type="button" onClick={() => {
      const raw = localStorage.getItem(draftKey) ?? "";
      const link = document.createElement("a"); link.href = `data:application/json;charset=utf-8,${encodeURIComponent(raw)}`;
      link.download = "unreadable-engagement-draft.json"; link.click();
    }}><PortalRecoveryCopy translator={translator} message="recovery.download"/></Button><Button type="button" onClick={resetForm}><PortalRecoveryCopy translator={translator} message="recovery.new"/></Button></div>;

  if (submitted) {
    return (
      <div className={cn("space-y-3 p-5 text-center", className)} data-testid="portal-sidebar-received">
        <CheckCircle2 className="mx-auto h-9 w-9 text-[color:var(--pine)]" aria-hidden="true" />
        <h2 ref={receivedHeadingRef} tabIndex={-1} className="text-lg font-semibold text-foreground focus:outline-none">{t("recovery.receipt")}</h2>
        <p className="text-sm text-muted-foreground">{t("portal.received")}</p>
        <p className="text-sm text-muted-foreground">{t("portal.reviewNotice")}</p>
        {/* The one promise the agency must not let a resident infer wrongly:
            being read is not the same as being written back to. */}
        <p className="text-sm text-muted-foreground">{t("portal.followUpHint")}</p>
        {receipt ? (
          <div className="space-y-1 break-words text-xs text-muted-foreground" data-testid="portal-receipt">
            <p>
              <PortalRecoveryCopy translator={translator} message="recovery.receipt" />{" "}
              <span className="break-all font-mono">{receipt.submissionId.slice(0, 8)}</span>
              {receipt.receivedAt ? <> · {formatPortalDateTime(receipt.receivedAt, bcp47, timeZone)}</> : null}
            </p>
            <SaveReceipt
              translator={translator}
              id={receipt.submissionId}
              text={receiptText(
                { campaign: campaignTitle, id: receipt.submissionId, receivedAt: receipt.receivedAt, timeZone },
                translator,
                [receipt.title ?? title.trim(), receipt.body ?? composeBody()]
              )}
            />
          </div>
        ) : null}
        {draftWarning === "recovery.storageUnavailable" || previewMode ? null : (
          <p className="text-sm text-muted-foreground">
            <PortalRecoveryCopy translator={translator} message="recovery.sharedComputer" />
          </p>
        )}
        <Button type="button" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]" onClick={resetForm}>
          {draftWarning === "recovery.storageUnavailable" || previewMode ? t("portal.shareAnother") : (
            <span><PortalRecoveryCopy translator={translator} message="recovery.clearSaved" />
              {acceptingSubmissions && !closed ? " · " + t("portal.shareAnother") : null}
            </span>
          )}
        </Button>
        {emailUpdatesAvailable && !previewMode ? (
          <div className="border-t border-border/60 pt-4 text-start">
            <PublicSubscribeForm shareToken={shareToken} translator={translator} />
          </div>
        ) : null}
      </div>
    );
  }

  if (!acceptingSubmissions || closed) {
    const unsent = commentWords({ title, body, whereWords, submittedBy, zip5, primaryLanguage }, translator);
    return (
      <div className={cn("space-y-3 p-5", className)} data-testid="portal-sidebar-closed">
        {/* A campaign taken offline has no page to fetch, and fetching it would take these words away. */}
        {closed === "comments" ? <CampaignRefresh /> : null}
        <h2 ref={stepHeadingRef} tabIndex={-1} className="text-lg font-semibold text-foreground focus:outline-none">{t("page.submissionsClosed")}</h2>
        {unsent ? <WordsNotSent heading="portal.notSent" entries={[unsent]} translator={translator} onClear={resetForm} /> : null}
        {previewMode ? null : <UnsentInBrowser shareToken={shareToken} translator={translator} except={draftKey} />}
        <p className="text-sm text-muted-foreground">{t("page.publishedFeedbackDetail")}</p>
      </div>
    );
  }

  if (priorReceipt) return <PortalPriorReceipt translator={translator} receipt={priorReceipt} campaign={campaignTitle} timeZone={timeZone} focus={focusReceipt} onContinue={() => {
    setFocusReceipt(false);
    const next = crypto.randomUUID();
    try { const photo = localStorage.getItem(photoUploadKey(shareToken, requestId)); if(photo)localStorage.setItem(photoUploadKey(shareToken, next),photo); } catch { /* The selected file can still be uploaded. */ }
    setRequestId(next); setPriorReceipt(null); setError(null); setStep("send");
  }}/>;

  const stepTitle: Record<StepId, string> = {
    where: t("portal.stepWhereTitle"),
    what: t("portal.stepWhatTitle"),
    extras: t("portal.stepExtrasTitle"),
    you: t("portal.stepYouTitle"),
    send: t("portal.stepSendTitle"),
  };

  // Only the first step needs a sentence. Every later field is labelled, and
  // the optional ones say so on the label.
  const stepHelp: Partial<Record<StepId, string>> = {
    where: canDraw ? t("portal.stepWhereHelp") : t("portal.stepWhereHelpNoMap"),
  };

  /**
   * Move to a step, refusing to leave "what" behind with nothing written.
   *
   * EVERY WAY FORWARD GOES THROUGH HERE — the Next button and the numbered step
   * chips both — because a resident who can jump straight to "Send" from the
   * chips has the same empty submission by a different route. Going BACK is
   * never blocked: somebody returning to the map to mark a place has not done
   * anything wrong.
   */
  const goToStep = (target: StepId) => {
    const targetIndex = steps.indexOf(target);
    if (targetIndex > steps.indexOf("what") && !hasBody) {
      setNeedsBody(true);
      setStep("what");
      return;
    }
    setNeedsBody(false);
    setStep(target);
    setFocusStepHeading(true);
  };

  const goNext = () => goToStep(steps[Math.min(stepIndex + 1, steps.length - 1)]);
  const goBack = () => {
    setStep(steps[Math.max(stepIndex - 1, 0)]);
    setFocusStepHeading(true);
  };

  /**
   * THE "WHERE" STEP — the only place the three doors genuinely differ, and they
   * differ in what the map IS, never in what is asked.
   */
  const whereStep = () => {
    /*
      NO MAP ANYWHERE. Same answer on all three routes: ask in words, and fold
      what they type into the comment. The `inline` branch still mounts the
      picker, because the picker's own no-map notice is what explains the
      absence — and its sentence ends "describe the place in your own words",
      which until this field existed was a promise nothing on the page kept.
    */
    // Preserve the focused field when drawing controls appear or disappear.
    const wordsField = (
      <div key="where-words" className="space-y-1.5">
        <label htmlFor="portal-where-words" className="text-sm font-medium">
          {t("portal.whereInWords")} <span className="text-xs text-muted-foreground">({optionalHint})</span>
        </label>
        <Input
          id="portal-where-words"
          value={whereWords}
          onChange={(event) => setWhereWords(event.target.value)}
          maxLength={200}
        />
      </div>
    );

    // Said only once there is something to say. "No place marked yet" under a
    // map that plainly has no mark on it was a sentence nobody needed. A saved
    // draft can bring a place back when the map cannot start, so it needs no map.
    const locationStatus = geometry ? (
      <p
        className="flex flex-wrap items-center gap-x-3 text-sm text-foreground"
        data-testid="portal-location-status"
        aria-live="polite"
      >
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="h-4 w-4 text-[color:var(--pine)]" aria-hidden="true" />
          {t("portal.locationSet")}
        </span>
        <button
          type="button"
          onClick={clearGeometry}
          className="min-h-11 text-sm font-medium text-destructive underline-offset-2 hover:underline"
        >
          {t("portal.clearLocation")}
        </button>
      </p>
    ) : null;

    if (place.source === "stage") {
      if (!canDraw) return <div className="space-y-3">{locationStatus}{wordsField}</div>;
      return (
        <div className="space-y-3">
          {/*
            THE BUTTONS ONLY. The stage draws; this rail says what to draw. The
            same three words the inline picker puts on its own toggles, from the
            same catalog, so a resident who meets both surfaces meets one
            vocabulary.
          */}
          <fieldset className="space-y-1.5">
            <legend className="sr-only">{t("portal.drawModeLabel")}</legend>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["point", t("portal.drawModePoint")],
                  ["line", t("portal.drawModeLine")],
                  ["area", t("portal.drawModeArea")],
                ] as Array<[EngagementDrawMode, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => place.onDrawModeChange(mode)}
                  aria-pressed={place.drawMode === mode}
                  className={cn(
                    "min-h-11 rounded-xl border px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    place.drawMode === mode
                      ? "border-[color:var(--pine)] bg-[color:var(--pine)]/10 text-foreground"
                      : "border-border/70 text-muted-foreground hover:text-foreground"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          {locationStatus}
          {wordsField}
        </div>
      );
    }

    return (
      <div className="space-y-3">

        {/*
          WHERE THIS MAP OPENS, AND WHAT IT WILL ACCEPT. Both sentences are
          SUPPRESSED with no map: each names "this map", and printing them above
          an absent one is a page describing something nobody can see.

          The first is the catalog's, built from the resolver's structured answer
          by the one function both participant surfaces call — it used to be
          `framing.summary`, English prose composed server-side in an
          administrator's vocabulary, printed to Spanish readers on this route
          for as long as this route has existed. The remaining two are still that
          prose, and are still marked as the English they are.
        */}
        {canDraw ? (
          <div className="space-y-1 text-xs text-muted-foreground" data-testid="portal-map-framing">
            {/* Said only when the map opens wide; a framed map shows its place. */}
            {place.mapFraming.origin === "none" ? <p>{portalMapFramingSentence(place.mapFraming, translator)}</p> : null}
            {place.mapFraming.unreadableNote ? (
              <p lang={PORTAL_DEFAULT_LOCALE} dir={PORTAL_LOCALE_DIRECTION[PORTAL_DEFAULT_LOCALE]}>
                {place.mapFraming.unreadableNote}
              </p>
            ) : null}
            {/*
              The submission rule, when this campaign has one (20260730000002).
              Rendered beside the one map whose submissions the rule actually
              governs — a survey `map_point` question is written by a different
              route that does not check it, and announcing the rule there would
              claim something nobody enforces.
            */}
            {place.mapFraming.submissionRule ? (
              <p lang={PORTAL_DEFAULT_LOCALE} dir={PORTAL_LOCALE_DIRECTION[PORTAL_DEFAULT_LOCALE]}>
                {place.mapFraming.submissionRule}
              </p>
            ) : null}
          </div>
        ) : null}

        <GeometryPickerMap
          onGeometryChange={setInlineGeometry}
          geometry={inlineGeometry}
          redrawCount={redrawCount}
          onAvailabilityChange={(available) => setInlineMapFailed(!available)}
          contextLayers={place.contextLayers}
          /*
            THE MAP SPEAKS THE RESIDENT'S LANGUAGE. Every sentence this picker
            produces is an English literal inside it by default — on a page
            that declares Spanish, Farsi or Arabic on its own wrapper. `words`
            is the catalog's answer and `lang` stamps what those words are
            actually written in.
          */
          words={pickerWords}
          lang={bcp47}
          {...(place.mapFraming.view
            ? { initialCenter: place.mapFraming.view.center, initialZoom: place.mapFraming.view.zoom }
            : {})}
        />

        {locationStatus}
        {wordsField}
      </div>
    );
  };

  return (
    <form
      className={cn("flex flex-col gap-4 p-5", className)}
      onSubmit={handleSubmit}
      data-testid="portal-guided-form"
    >
      {refreshes > 0 ? <CampaignRefresh key={refreshes} /> : null}
      {/* Drafts save quietly. A draft that came back, or cannot be kept, is worth a sentence. */}
      {draftWarning ? (
        <div className="text-xs text-muted-foreground">
          <p role="status">
            <PortalRecoveryCopy translator={translator} message={draftWarning} />
          </p>
          {draftWarning === "recovery.storageUnavailable" ? null : (
            <button
              type="button"
              disabled={isSubmitting || checkingPhoto}
              onClick={resetForm}
              className="min-h-11 font-medium text-foreground underline underline-offset-2 disabled:opacity-60"
            >
              <PortalRecoveryCopy translator={translator} message="recovery.new" />
            </button>
          )}
        </div>
      ) : null}
      {/*
        WHOSE COMMENT THIS ANSWERS, first in the form. A reply that lost its
        banner is a reply a resident cannot tell from a new comment, and the way
        out of it has to sit beside the thing it cancels.
      */}
      {replyingToLabel ? (
        <div
          className="flex items-start justify-between gap-3 rounded-lg border border-[color:var(--pine)]/40 bg-[color:var(--pine)]/5 px-3.5 py-2.5"
          ref={replyRef}
          tabIndex={-1}
          data-testid="portal-replying-to"
        >
          <p className="text-sm text-foreground">
            <span className="font-semibold">{t("portal.replyingTo")}</span>{" "}
            {/* A resident's OWN words: no `lang`, because nobody recorded which
                language the comment being replied to was written in. */}
            <span className="text-muted-foreground">{replyingToLabel}</span>
          </p>
          {onCancelReply ? (
            <button
              type="button"
              disabled={isSubmitting || checkingPhoto}
              onClick={() => {
                onCancelReply();
                setFocusStepHeading(true);
              }}
              className="min-h-11 shrink-0 text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
            >
              {t("portal.cancelReply")}
            </button>
          ) : null}
        </div>
      ) : null}

      {/*
        A PROGRESS BAR WHOSE SEGMENTS ARE THE STEPS. Each segment is a real
        button named for its step, so a confident resident can still jump
        straight to the one they want, and the counter still promises this ends.
        It replaced a heading, a counter line and five labelled chips that took
        three rows before the first question.
      */}
      <div className="space-y-2">
        <ol className="flex gap-1" data-testid="portal-step-list" aria-label={t("portal.stepsHeading")}>
          {steps.map((id, index) => (
            <li key={id} className="flex-1">
              <button
                type="button"
                disabled={isSubmitting || checkingPhoto}
                onClick={() => goToStep(id)}
                aria-current={id === step ? "step" : undefined}
                aria-label={`${formatPortalNumber(index + 1, bcp47)}. ${stepTitle[id]}`}
                className="flex h-6 w-full items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-1.5 w-full rounded-full transition",
                    index <= stepIndex ? "bg-[color:var(--pine)]" : "bg-border"
                  )}
                />
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div className="space-y-3" data-testid={`portal-step-${step}`}>
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2
              ref={stepHeadingRef}
              tabIndex={-1}
              aria-describedby={stepCounterId}
              className="text-base font-semibold text-foreground focus:outline-none"
            >
              {stepTitle[step]}
            </h2>
            <span id={stepCounterId} className="text-xs font-medium tabular-nums text-muted-foreground">
              {t("portal.stepCounter", {
                step: formatPortalNumber(stepIndex + 1, bcp47),
                total: formatPortalNumber(steps.length, bcp47),
              })}
            </span>
          </div>
          {stepHelp[step] ? <p className="mt-1 text-sm text-muted-foreground">{stepHelp[step]}</p> : null}
        </div>

        {step === "where" ? whereStep() : null}

        {step === "what" ? (
          <div className="space-y-1.5">
            <label htmlFor="portal-body" className="sr-only">
              {t("portal.yourInput")}
            </label>
            <Textarea
              id="portal-body"
              ref={bodyRef}
              rows={7}
              placeholder={t("portal.yourInputHint")}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                if (event.target.value.trim().length > 0) setNeedsBody(false);
              }}
              required
              aria-invalid={needsBody || undefined}
              aria-describedby={needsBody ? "portal-body-needed" : undefined}
              maxLength={4000}
            />
            {/*
              The one thing we need, said where the box is. `role="alert"` so a
              screen reader hears it at the moment the resident is sent back
              here, rather than only if they happen to read past the label.
            */}
            {needsBody ? (
              <p
                id="portal-body-needed"
                role="alert"
                data-testid="portal-body-needed"
                className="text-sm font-medium text-destructive"
              >
                {t("portal.commentNeeded")}
              </p>
            ) : null}
            <p className="text-end text-xs text-muted-foreground">
              {formatPortalNumber(body.length, bcp47)}/{formatPortalNumber(4000, bcp47)}
            </p>
          </div>
        ) : null}

        {step === "extras" ? (
          <div className="space-y-4">
            {categories.length > 0 ? (
              <div className="space-y-1.5">
                <label htmlFor="portal-category" className="text-sm font-medium">
                  {t("portal.topics")} <span className="text-xs text-muted-foreground">({optionalHint})</span>
                </label>
                <select
                  id="portal-category"
                  className={PUBLIC_SELECT_CLASS}
                  value={topicId}
                  onChange={(event) => setCategoryId(event.target.value)}
                >
                  <option value="">{t("portal.selectTopic")}</option>
                  {categories.map((category) => (
                    // An <option> cannot carry a badge, so each one carries the
                    // language it is actually in — and its direction, because an
                    // Arabic topic name in a list of English ones renders its
                    // punctuation on the wrong side without it. The caveat is
                    // said once below the control.
                    <option
                      key={category.id}
                      value={category.id}
                      lang={portalTextLang(category.labelText)}
                      dir={PORTAL_LOCALE_DIRECTION[category.labelText.textLocale]}
                    >
                      {category.labelText.text}
                    </option>
                  ))}
                </select>
                {topicDisclosures.map((disclosure) => (
                  <p
                    key={disclosure.sentence}
                    className="text-xs leading-snug text-muted-foreground"
                    lang={disclosure.lang}
                    dir={disclosure.dir}
                  >
                    {disclosure.sentence}
                  </p>
                ))}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="portal-title" className="text-sm font-medium">
                {t("portal.titleLabel")} <span className="text-xs text-muted-foreground">({optionalHint})</span>
              </label>
              <Input
                id="portal-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={160}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="portal-photo" className="text-sm font-medium">
                {t("portal.photoHint", { limit: photoLimit })}{" "}
                <span className="text-xs text-muted-foreground">({optionalHint})</span>
              </label>
              <input
                id="portal-photo"
                ref={photoInputRef}
                disabled={checkingPhoto}
                aria-busy={checkingPhoto}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="block w-full text-sm text-muted-foreground file:me-3 file:rounded-lg file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-foreground"
                onChange={(event) => handlePhotoChange(event.target.files?.[0] ?? null)}
              />
              {photoError ? (
                <p role="alert" className="text-xs text-destructive" lang={photoError.lang} dir={photoError.dir}>
                  {photoError.sentence}
                </p>
              ) : null}
              {photoName !== null ? (
                <div className="flex items-center gap-3">
                  {photoPreviewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
                    <img
                      src={photoPreviewUrl}
                      alt={t("portal.photoPreviewAlt")}
                      className="h-20 w-20 rounded-lg border border-border object-cover"
                    />
                  ) : (
                    <div className="min-w-0 text-sm text-foreground">
                      <p>{t("portal.photoKept")}</p>
                      {photoName ? <p className="[overflow-wrap:anywhere]" dir="auto">{photoName}</p> : null}
                    </div>
                  )}
                  {/*
                    A WAY TO UNDO IT. Clearing the file input is not something a
                    resident can do from the keyboard in every browser, and a
                    photo attached by accident is otherwise attached for good.
                  */}
                  <button
                    type="button"
                    className="min-h-11 text-xs font-medium text-destructive hover:underline"
                    disabled={checkingPhoto}
                    onClick={clearPhoto}
                  >
                    {t("portal.removePhoto")}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {step === "you" ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-foreground">{t("portal.followUp")}</h3>
              <label htmlFor="portal-name" className="text-sm font-medium">
                {t("portal.nameLabel")} <span className="text-xs text-muted-foreground">({optionalHint})</span>
              </label>
              <Input
                id="portal-name"
                aria-describedby={nameHintId}
                value={submittedBy}
                onChange={(event) => setSubmittedBy(event.target.value)}
                maxLength={200}
              />
              <p id={nameHintId} className="text-xs text-muted-foreground">{t("portal.nameHint")}</p>
            </div>

            {demographicsEnabled ? (
              /*
                STILL LARGELY ENGLISH, and never hidden from a non-English reader
                for that reason: this is how a resident tells the agency they
                exist, and withholding it from the people least likely to be
                counted would invert the point of collecting it. Each English
                string carries `lang="en"` so a screen reader pronounces it as the
                English it is. `demographicLabel` is shared with the operator
                console's aggregate views and so cannot simply become catalog
                keys — the gap is reported, not hidden.
              */
              <div
                className="space-y-4 border-t border-border/60 pt-4"
                data-testid="portal-demographics"
              >
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{t("portal.demographics")}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">{t("portal.demographicsHint")}</p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="portal-demo-age" className="text-sm font-medium">
                    {t("portal.demographicsAge")}{" "}
                    <span className="text-xs text-muted-foreground">({optionalHint})</span>
                  </label>
                  <select
                    id="portal-demo-age"
                    className={PUBLIC_SELECT_CLASS}
                    value={ageBand}
                    onChange={(event) => setAgeBand(event.target.value)}
                  >
                    <option value="" lang={bcp47}>
                      {t("portal.preferNotToSay")}
                    </option>
                    {AGE_BANDS.filter((band) => band !== "prefer_not_to_say").map((band) => (
                      <option key={band} value={band} lang={PORTAL_DEFAULT_LOCALE}>
                        {demographicLabel(band)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="portal-demo-zip" className="text-sm font-medium">
                    {t("portal.demographicsZip")}{" "}
                    <span className="text-xs text-muted-foreground">({optionalHint})</span>
                  </label>
                  <Input
                    id="portal-demo-zip"
                    inputMode="numeric"
                    value={zip5}
                    onChange={(event) => setZip5(event.target.value.replace(/\D/g, "").slice(0, 5))}
                    maxLength={5}
                  />
                  <p className="text-xs text-muted-foreground">{t("portal.zipHint")}</p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="portal-demo-language" className="text-sm font-medium">
                    {t("portal.demographicsPrimaryLanguage")}{" "}
                    <span className="text-xs text-muted-foreground">({optionalHint})</span>
                  </label>
                  <select
                    id="portal-demo-language"
                    className={PUBLIC_SELECT_CLASS}
                    value={primaryLanguage}
                    onChange={(event) => setPrimaryLanguage(event.target.value)}
                  >
                    <option value="" lang={bcp47}>
                      {t("portal.preferNotToSay")}
                    </option>
                    {LANGUAGES.filter((language) => language !== "prefer_not_to_say").map((language) => (
                      <option key={language} value={language} lang={PORTAL_DEFAULT_LOCALE}>
                        {demographicLabel(language)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="portal-demo-tenure" className="text-sm font-medium">
                    {t("portal.demographicsTenure")}{" "}
                    <span className="text-xs text-muted-foreground">({optionalHint})</span>
                  </label>
                  <select
                    id="portal-demo-tenure"
                    className={PUBLIC_SELECT_CLASS}
                    value={householdTenure}
                    onChange={(event) => setHouseholdTenure(event.target.value)}
                  >
                    <option value="" lang={bcp47}>
                      {t("portal.preferNotToSay")}
                    </option>
                    {HOUSEHOLD_TENURE.filter((tenure) => tenure !== "prefer_not_to_say").map((tenure) => (
                      <option key={tenure} value={tenure} lang={PORTAL_DEFAULT_LOCALE}>
                        {demographicLabel(tenure)}
                      </option>
                    ))}
                  </select>
                </div>

                <fieldset className="space-y-1.5">
                  <legend className="text-sm font-medium">
                    {t("portal.demographicsRace")}{" "}
                    <span className="text-xs text-muted-foreground">({optionalHint})</span>
                  </legend>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {RACE_ETHNICITY.filter((race) => race !== "prefer_not_to_say").map((race) => (
                      <label key={race} className="flex items-center gap-2 text-sm text-muted-foreground">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-input"
                          checked={raceEthnicity.includes(race)}
                          onChange={(event) =>
                            setRaceEthnicity((previous) =>
                              event.target.checked ? [...previous, race] : previous.filter((value) => value !== race)
                            )
                          }
                        />
                        <span lang={PORTAL_DEFAULT_LOCALE}>{demographicLabel(race)}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            ) : null}
          </div>
        ) : null}

        {step === "send" ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
              <h3 className="text-sm font-semibold text-foreground">{t("portal.reviewHeading")}</h3>
              {title.trim() ? <p className="mt-2 text-sm font-medium [overflow-wrap:anywhere]" dir="auto">{title.trim()}</p> : null}
              <p className="mt-2 whitespace-pre-wrap text-sm text-foreground [overflow-wrap:anywhere]" dir="auto" data-testid="portal-review-body">
                {body.trim() || t("portal.yourInputHint")}
              </p>
              {photoName !== null ? (
                <figure className="mt-2 flex items-center gap-2 text-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
                  {photoPreviewUrl ? <img src={photoPreviewUrl} alt={t("portal.photoPreviewAlt")} className="size-12 shrink-0 rounded object-cover" /> : null}
                  <figcaption className="[overflow-wrap:anywhere]" dir="auto">{photoName || t("portal.photoKept")}</figcaption>
                </figure>
              ) : null}
              <div className="mt-2 space-y-1 text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="portal-review-location">
                {whereWords.trim() ? <p>{t("portal.whereRecorded", { place: whereWords.trim() })}</p> : null}
                {geometry ? <p>{t("portal.locationSet")}</p> : !whereWords.trim() ? <p>{t("portal.reviewNoLocation")}</p> : null}
              </div>
              {submittedBy.trim() ? (
                <dl className="mt-3 border-t border-border pt-2 text-sm [overflow-wrap:anywhere]">
                  <dt className="font-medium">{t("portal.followUp")}</dt>
                  <dd dir="auto">{submittedBy.trim()}</dd>
                </dl>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">{t("portal.reviewNotice")}</p>
          </div>
        ) : null}
      </div>

      {problem ? (
        <div
          className="rounded-xl border border-red-300/80 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
          role="alert"
          data-testid="portal-submit-error"
        >
          <p lang={problem.lang} dir={problem.dir}>
            {problem.sentence}
          </p>
          {placeOutside && step === "send" ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {canDraw ? (
                <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => goToStep("where")}>
                  {t("portal.movePlace")}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-11 whitespace-normal"
                onClick={() => {
                  clearGeometry();
                  // The button that was pressed goes with the mark.
                  setFocusStepHeading(true);
                  void send(null);
                }}
              >
                {t("portal.sendWithoutPlace")}
              </Button>
            </div>
          ) : null}
          {operatorErrorDetail ? (
            <OperatorDetail testId="portal-submit-error-operator-detail">
              {/* The API's own words, unchanged, and marked as the English they are. */}
              <p lang={PORTAL_DEFAULT_LOCALE} dir={PORTAL_LOCALE_DIRECTION[PORTAL_DEFAULT_LOCALE]}>
                {operatorErrorDetail}
              </p>
            </OperatorDetail>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {stepIndex > 0 ? (
          <Button type="button" variant="outline" className="min-h-11" disabled={isSubmitting || checkingPhoto} onClick={goBack}>
            {t("portal.back")}
          </Button>
        ) : null}
        {/*
          THE KEYS ARE LOAD-BEARING. Without them React sees one <Button> in one
          position and REUSES the DOM node, changing `type` from "button" to
          "submit" in place. A resident's click on "Next" at the "About you"
          step then runs `goNext`, React flushes the re-render inside that same
          discrete event, and the browser performs the click's default action
          against the node's NEW type — posting the comment and skipping the
          review step entirely. Measured on 2026-08-15: four local runs, four
          comments in `engagement_items`, none of them ever shown to the person
          who wrote them. Distinct keys make React unmount one button and mount
          the other, so there is no shared node to change type underneath a
          click.
        */}
        {step === "send" ? (
          <Button
            key="portal-send"
            type="submit"
            disabled={isSubmitting || previewMode}
            className="h-auto min-h-11 min-w-0 flex-auto justify-center whitespace-normal [overflow-wrap:anywhere]"
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            {isSubmitting ? t("portal.submitting") : t("portal.submit")}
          </Button>
        ) : (
          <Button
            key="portal-next"
            type="button"
            className="h-auto min-h-11 min-w-0 flex-auto justify-center whitespace-normal [overflow-wrap:anywhere]"
            onClick={goNext}
            disabled={!canRespond || checkingPhoto}
          >
            {checkingPhoto ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            {t("portal.next")}
          </Button>
        )}
      </div>

      {/*
        Honeypot. Deliberately NOT translated and deliberately not in the
        catalog: it is aria-hidden and out of the tab order. Clipping it
        in place keeps it hidden without expanding right-to-left pages. Bots
        still encounter the field in the form markup.
      */}
      <div className="sr-only" aria-hidden="true">
        <label htmlFor="portal-website">Website</label>
        <input
          id="portal-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(event) => setWebsite(event.target.value)}
        />
      </div>
    </form>
  );
}

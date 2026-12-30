/**
 * THE PARTICIPANT-FACING MESSAGE CATALOG — OpenPlan's own copy, in the
 * languages the engagement module claims to speak.
 *
 * SCOPE, and it is narrow on purpose: the PARTICIPANT surfaces only. The public
 * portal, the public survey, the close-the-loop page. The operator console, the
 * app shell and everything behind sign-in are NOT in here and must not be added
 * — this is a bounded catalog over a bounded surface, not the first half of a
 * whole-app i18n framework. A framework would have meant restructuring App
 * Router routing and adding a dependency to translate roughly a hundred
 * strings; a typed dictionary is the smaller correct answer.
 *
 * ENGLISH IS THE SOURCE OF TRUTH and is COMPLETE by construction: every key in
 * this file exists because `EN_PORTAL_MESSAGES` declares it, and
 * `PortalMessageKey` is derived from that object rather than declared beside
 * it. A key nobody wrote English for cannot be referenced, and a key referenced
 * with a typo does not compile.
 *
 * OTHER LOCALES MAY BE PARTIAL, and a partial locale is a fact the page has to
 * disclose. `buildPortalMessageBundle` reports exactly which keys fell back, so
 * an untranslated sentence sitting in an otherwise-Spanish page can be labelled
 * rather than read as something the agency chose to write in English. That
 * distinction is the whole reason this is a bundle and not a bare lookup.
 *
 * HOW A TRANSLATOR ADDS A LANGUAGE
 *
 *   1. Copy `ES_PORTAL_MESSAGES` to a new `<XX>_PORTAL_MESSAGES` constant typed
 *      `PortalMessageCatalog`, and translate the values. The type is
 *      `Partial<Record<PortalMessageKey, string>>`, so a key that no longer
 *      exists — or a key invented by a typo — is a compile error, while a key
 *      left out is simply not yet translated.
 *   2. Add it to `PORTAL_MESSAGE_CATALOGS` under its language code from
 *      `TRANSLATION_LANGUAGES`. There is no third list to update.
 *   3. Translate `language.partialNotice` and `language.pickerLabel` FIRST.
 *      They are the two strings a resident needs in order to understand that
 *      the rest is not translated yet, and to get back out.
 *   4. Record, for every key translated, the fingerprint of the English it was
 *      translated from in `catalogs/translated-from.ts`. An entry is shown
 *      only while that fingerprint matches the current English (see
 *      `catalog-sources.ts`). The guard test prints the fingerprint to record.
 *
 * WHEN THE ENGLISH CHANGES, every translation of it stops being shown and the
 * guard test fails until each one is refreshed, with a new fingerprint, or
 * listed in `PORTAL_CATALOG_KNOWN_STALE`. A translation of an old sentence is
 * not a translation of the new one, however close it looks.
 *
 * Nothing else changes. No route, no build step, no schema.
 */

import { PORTAL_DEFAULT_LOCALE, type PortalLocale, type ResolvedPortalLocale } from "./locales";
import type { PortalMessageBundle } from "./translator";
import { portalSourceFingerprint } from "./catalog-sources";
import { PORTAL_CATALOG_TRANSLATED_FROM } from "./catalogs/translated-from";
import { AM_PORTAL_MESSAGES } from "./catalogs/am";
import { AR_PORTAL_MESSAGES } from "./catalogs/ar";
import { BN_PORTAL_MESSAGES } from "./catalogs/bn";
import { FA_PORTAL_MESSAGES } from "./catalogs/fa";
import { FR_PORTAL_MESSAGES } from "./catalogs/fr";
import { HMN_PORTAL_MESSAGES } from "./catalogs/hmn";
import { HT_PORTAL_MESSAGES } from "./catalogs/ht";
import { HY_PORTAL_MESSAGES } from "./catalogs/hy";
import { KM_PORTAL_MESSAGES } from "./catalogs/km";
import { KO_PORTAL_MESSAGES } from "./catalogs/ko";
import { PA_PORTAL_MESSAGES } from "./catalogs/pa";
import { PL_PORTAL_MESSAGES } from "./catalogs/pl";
import { PT_PORTAL_MESSAGES } from "./catalogs/pt";
import { RU_PORTAL_MESSAGES } from "./catalogs/ru";
import { SO_PORTAL_MESSAGES } from "./catalogs/so";
import { TL_PORTAL_MESSAGES } from "./catalogs/tl";
import { UR_PORTAL_MESSAGES } from "./catalogs/ur";
import { VI_PORTAL_MESSAGES } from "./catalogs/vi";
import { ZH_PORTAL_MESSAGES } from "./catalogs/zh";

/**
 * `{name}` inside a value is a placeholder substituted at render time and typed
 * at compile time (see `translator.ts`). Keep placeholder NAMES identical
 * across locales — a translated string that renames `{count}` will render the
 * literal braces to a member of the public.
 */
export const EN_PORTAL_MESSAGES = {
  "recovery.changed": "The questions or categories changed since this draft. Review the current form and your answers before sending.",
  "recovery.restored": "We brought back a comment saved in this browser. If it is not yours, start a new draft.",
  "recovery.sharedComputer": "Your comment is still saved in this browser. On a shared computer, use the button below to clear it.",
  "recovery.photoRestored": "We brought back your comment. Please attach your photo again.",
  "recovery.unreadable": "The saved draft on this computer could not be read. It has been kept. Download it before starting a new draft.",
  "recovery.download": "Download saved draft",
  "recovery.new": "Start a new draft",
  "recovery.conflict": "An earlier version was received. This edited draft has not been sent. Save the earlier receipt, then review and send this draft as a new contribution.",
  "recovery.continueEdited": "Keep this edited draft as a new contribution",
  "recovery.saveReceipt": "Save receipt",
  "recovery.receipt": "Receipt",
  "recovery.storageUnavailable": "Browser storage is unavailable. You can still send this response, but this computer cannot retain a recovery copy.",

  // ---------------------------------------------------------------- language
  "language.pickerLabel": "Language",
  "language.pickerHint": "Choose the language for this page.",
  "language.current": "Currently showing {language}",
  "language.switchTo": "Show this page in {language}",
  "language.partialNotice":
    "This page is only partly available in {language}. Anything not yet translated is shown in its original language.",
  "language.unsupportedNotice":
    "This page was opened with a language ({requested}) that is not available here, so it is showing {language}.",
  "language.shareHint": "The language is part of this page's web address, so a link you share opens in it too.",
  // Shown on a page whose OpenPlan wording comes from a machine-translated
  // catalog. Words the agency wrote carry their own provenance labels.
  "language.machineNotice": "The buttons and instructions on this page were translated by machine.",

  // ----------------------------------------------------------- accessibility
  // Deliberately says nothing about what this page CONFORMS to. OpenPlan has
  // not audited itself against any standard, and a portal that claimed to be
  // accessible while a resident sat unable to use it would be worse than one
  // that said nothing. What is offered here is a person to contact, which is
  // true regardless of the software's conformance.
  "accessibility.heading": "If you cannot use this page",
  "accessibility.intro":
    "Contact the project team and they will help you take part another way. You do not have to explain why.",
  "accessibility.contactLabel": "Who to contact",
  "accessibility.email": "Email",
  "accessibility.phone": "Phone",
  "accessibility.otherWays": "Other ways to take part",

  // -------------------------------------------------------------- provenance
  "provenance.machine.label": "Machine translation",
  "provenance.machine.caveat":
    "Translated by machine for convenience. The project team's original wording is the official version.",
  "provenance.untranslated.label": "Not translated",
  "provenance.untranslated.knownSource":
    "The project team has not published this in {language}. It is shown in {sourceLanguage}.",
  "provenance.untranslated.unknownSource":
    "The project team has not published this in {language}. It is shown as they wrote it.",
  "provenance.unreadable.label": "Translations unavailable",
  "provenance.unreadable.detail":
    "This page could not load its translations, so this text is shown as the project team wrote it. Whether a {language} version exists is not known.",

  // -------------------------------------------------------------------- page
  "page.submissionsOpen": "Open for comments",
  "page.submissionsClosed": "Closed for comments",
  "page.submissionStatusDetail":
    "The project team reviews comments before they are shown here or used in reports.",
  "page.publishedFeedbackDetail": "Approved community items currently visible on this campaign page.",
  "page.defaultDescription":
    "Share your input on this project. Comments are reviewed before they appear publicly.",

  // ------------------------------------------------- comment period has ended
  // The notice a resident reaches after the campaign is closed, often from a
  // printed postcard. It is the whole page: nothing from the campaign is shown.
  "closed.title": "This comment period has ended.",
  "closed.body":
    "Comments are no longer being accepted. If you have a question, contact the city, county, tribal government or agency that sent you this link.",

  // ------------------------------------------------------------------ portal
  "portal.tab.submit": "Add a comment",
  "portal.tab.feedback": "Comments",
  "portal.tab.survey": "Survey",
  "portal.tab.closeLoop": "You said / We did",
  "portal.topics": "Feedback topics",
  "portal.selectTopic": "Select a topic",
  "portal.yourInput": "What you want to tell us (we need this part)",
  "portal.yourInputHint": "Tell us what you noticed, where you are seeing it, and why it matters.",
  "portal.titleLabel": "A short title for what you wrote",
  "portal.optionalFields": "Only if you want to",
  "portal.aboutYou": "About you (only if you want to)",
  "portal.nameLabel": "Your name, or any name you want to use",
  "portal.nameHint": "This name may appear with your comment. You can leave it blank.",
  "portal.followUp": "Public display name",
  "portal.followUpHint": "The team may not reply to you personally.",
  "portal.photoHint": "Attach one JPEG, PNG, or WebP photo. Your browser will resize it to fit {limit}.",
  "portal.photoUnreadable": "We could not read this photo. Choose another image.",
  "portal.photoTooLarge": "Photo is too large. The limit is {limit}.",
  "portal.photoWrongType": "Please choose a JPEG, PNG, or WebP image.",
  "portal.photoFailed": "We could not add your photo. You can try again, or send what you wrote without it.",
  "portal.photoPreviewAlt": "Preview of the attached photo",
  "portal.photoItemAlt": "Photo attached to this community comment",
  "portal.submit": "Send what I wrote",
  "portal.submitting": "Sending…",
  "portal.submitFailed": "We could not send what you wrote. Nothing has been lost. Please try again.",
  // The campaign takes comments only from inside its area, and the mark is outside it.
  "portal.placeOutside": "The place you marked is outside the area for this project.",
  "portal.movePlace": "Move the mark",
  "portal.sendWithoutPlace": "Send without the mark",
  // Heads a resident's own words on a page that no longer takes comments, with the button that removes them from the browser.
  "portal.notSent": "Your comment was not sent",
  "recovery.clearSaved": "Clear the saved copy",
  "portal.received": "Thank you. We have your comment.",
  "portal.receivedDetail": "What you wrote has gone to the project team.",
  "portal.whatHappensNext": "What happens next",
  "portal.reviewNotice":
    "After approval, your comment may appear here and in public downloads with your display name, photo and the exact location you mark or describe. Details you type can identify you.",
  "portal.submissionsClosedNotice": "This project is not taking comments right now",
  "portal.sortNewest": "Newest",
  "portal.sortMostSupported": "Most supported",
  "portal.support": "Support",
  "portal.supported": "Supported",
  "portal.supportFailed": "Failed to record support",
  "portal.reply": "Reply",
  "portal.replyingTo": "Replying to:",
  "portal.located": "Located",
  "portal.noFeedbackYet": "No published feedback yet. Be the first to share something.",
  // Shown INSTEAD of noFeedbackYet when the comment read failed. "No feedback
  // yet" is a claim about this campaign; a query that failed cannot make it, and
  // on a public portal it tells residents nobody took part.
  "portal.feedbackUnavailable":
    "Published comments could not be loaded, so they are not shown. This does not mean no one has commented.",
  "portal.partOfPageUnavailable":
    "Part of this page could not be loaded. Anything that looks empty below may not be empty.",
  "portal.itemCount": "{count} published items",
  "portal.translateThis": "Translate this comment",
  "portal.translateInto": "Translate into",
  "portal.showOriginal": "Original",
  "portal.translating": "Translating…",
  "portal.translationPending": "Translation is queued or running. The original stays available while you wait.",
  "portal.translationFailed": "That attempt did not produce a complete translation. A new attempt is a separate request and may use the agency's translation allowance.",
  "portal.translationUnconfirmed": "The request could not be confirmed. Check its status to recover existing work.",
  "portal.translationCheck": "Check translation status",
  "portal.translationNewAttempt": "Request a new translation",
  "portal.commentTranslationCaveat": "Machine translation for convenience. The participant's original comment is shown above.",
  "portal.translationUnavailable":
    "This comment could not be translated right now. The original is shown.",
  "portal.demographics": "Optional personal details",
  "portal.demographicsHint":
    "These details are excluded from public comments and downloads. They help the team see who responds.",
  /*
    THE FIVE DEMOGRAPHIC QUESTION LABELS. They were typed as English literals in
    two components — the classic form's `PENDING_PORTAL_TEXT` and, a second time,
    the map-first rail. A label is prose and belongs in the catalog; only the
    ANSWER options stay English, because `demographicLabel` is shared with the
    operator console's aggregate views and the two must name a band identically.
    Wording is kept faithful to the question the data means: "your main language"
    is the same question as "primary language", where "the language you speak at
    home" would be a different one.
  */
  "portal.demographicsAge": "Your age range",
  "portal.demographicsZip": "Your ZIP code",
  "portal.demographicsPrimaryLanguage": "Your main language",
  "portal.demographicsTenure": "Do you rent or own your home?",
  "portal.demographicsRace": "Your race or ethnicity",
  "portal.preferNotToSay": "Prefer not to say",
  "portal.zipHint": "Only the first 3 digits are ever stored.",
  "portal.emailUpdates": "Email me updates about this project",

  // ------------------------------------------------- portal: the map surface
  /*
    THE MAP-FIRST PARTICIPANT SURFACE. Every string below is read by somebody who
    arrived from a mailed postcard or a flyer, on a phone, with no idea what a
    "campaign", a "geometry" or an "engagement mode" is. So: no terms of art, no
    term-plus-definition, no sentence that needs a second sentence. "Show us
    where", not "Add a spatial reference".

    The keyboard-help and announcement strings are read ALOUD by a screen reader
    rather than seen, which is why they are whole sentences and name the key by
    the word on it.
  */
  "portal.mapRoleDescription": "Map you can draw on",
  "portal.mapLabelDrawing": "Map of this project. Mark the place you mean.",
  "portal.mapLabelReading": "Map of this project and what other people have said.",
  "portal.mapKeyboardHelp":
    "Use the arrow keys to move the map and the plus and minus keys to zoom. Press Enter to mark the spot in the middle of the map. Press Backspace to undo the last mark. Press C to finish an area. Press Escape to start over.",
  "portal.mapKeyboardHelpReadOnly":
    "Use the arrow keys to move the map and the plus and minus keys to zoom.",
  "portal.drawPointPlaced": "Marked. Press Enter again to move it somewhere else.",
  "portal.drawVertexAdded": "Point added to your shape.",
  "portal.drawAreaClosed": "Area finished.",
  "portal.drawAreaAlreadyClosed": "This area is finished. Start over to draw a different one.",
  "portal.drawVertexLimit": "That is as many points as one shape can have.",
  "portal.drawCleared": "Your mark was removed.",
  "portal.drawUndone": "Last point removed.",
  "portal.drawModeLabel": "What are you marking?",
  "portal.drawModePoint": "A spot",
  "portal.drawModeLine": "A street or path",
  "portal.drawModeArea": "An area",

  // --------------------------------------------- portal: the step-by-step rail
  "portal.stepsHeading": "Comment form",
  "portal.stepCounter": "Step {step} of {total}",
  "portal.next": "Next",
  "portal.back": "Back",
  "portal.stepWhereTitle": "Location",
  "portal.stepWhereHelp": "Tap the map, or skip this step.",
  "portal.stepWhereHelpNoMap": "Name the street or place, or skip this step.",
  "portal.stepWhatTitle": "Your comment",
  /*
    THE ONE THING WE NEED, said as a request rather than as a verdict on the
    resident. It is shown when somebody tries to move past this step, or to send,
    with nothing written — a state the browser's own "please fill in this field"
    can never cover here, because the box is not on screen on the send step and
    an off-screen required field simply blocks the form in silence.
  */
  "portal.commentNeeded": "Please write something first. It is the one thing we need.",
  "portal.stepExtrasTitle": "Photo and details",
  "portal.stepYouTitle": "About you",
  "portal.stepSendTitle": "Final review",
  "portal.locationSet": "Place marked",
  "portal.clearLocation": "Remove",
  "portal.whereInWords": "Street or landmark",
  // The label the typed place is stored under. It goes INTO the comment text —
  // there is no column for it — so it must be a word the reader of the comment
  // understands, in the language the resident wrote in.
  "portal.whereRecorded": "Where: {place}",
  "portal.reviewHeading": "Comment summary",
  "portal.reviewNoLocation": "No place marked",

  // ----------------------------------------------- portal: the one way onward
  /*
    THE LABEL ON THE ONLY DOOR, and it names what is actually behind it.
    "About this project" reads as background, so a resident who came to answer a
    survey walks past the only link that leads to one — and to the comments, to
    the per-comment translation, to the record of what the team did, and to the
    email sign-up. Which sentence is used is decided per campaign from what that
    campaign really has, because a door promising a survey that does not exist
    costs the same trust as the door that promised nothing.
  */
  "portal.openDetailsSurvey": "Take the survey",
  "portal.openDetails": "About this project",
  "portal.openDetailsHint": "What the team did",
  "portal.backToMap": "Back to the map",
  "portal.addYourInput": "Tell us what you think",
  "portal.hideForm": "Hide",

  // ------------------------------------------------------ portal: no map here
  /*
    THE MAP CANNOT DRAW. Said to a member of the public, so it says what they can
    still do and stops. The reason — an unset access token — is an operator's
    problem and is disclosed separately through `OperatorDetail`, which is hidden
    from resident-facing copy by its own guard.
  */
  "portal.mapMissingTitle": "Map unavailable",
  "portal.mapRetry": "Try again",
  "portal.mapLoading": "Loading the map…",
  "portal.mapMissingBody":
    "You can still tell us what you think. Answer the questions below, and describe the place in your own words.",

  // ------------------------------------------- portal: the two map controls
  /*
    THE MAP CONTROLS SPEAK THE RESIDENT'S LANGUAGE. These were English literals
    inside the picker components, rendered inside a page that may declare Farsi
    or Arabic. The pickers still carry English defaults for any other caller;
    the participant map passes these.

    "What's on the map" and "Map background", never "layers" and never
    "basemap": nobody outside a GIS office has ever used either word.
  */
  "portal.layersHeading": "What's on the map",
  "portal.layersHint": "Turn things on and off. This only changes what you see.",
  "portal.layersReadFailure":
    "The project's map information could not be loaded, so none of it is drawn. That does not mean there is none.",
  "portal.layersShowAll": "Show all",
  "portal.layersHideAll": "Hide all",
  "portal.backgroundHeading": "Map background",
  "portal.backgroundHint": "Change what the map looks like underneath.",
  "portal.backgroundUnavailable": "not available on this site",

  /*
    THE NAME OF EVERY BACKGROUND ON OFFER, one key per id in
    `PUBLIC_BASEMAP_IDS`. These were literals in `basemaps.ts`, which meant the
    picker's HEADING was translated into all 22 languages while every option
    inside it stayed English — a control whose own label a resident could read
    and whose choices they could not.

    They stay in this catalog rather than becoming a `label` field per locale in
    the registry, because the registry is cartographic configuration read by the
    server and this is participant copy; and because a language added here must
    not require an edit to a file that names Mapbox style ids.

    `portal-basemap-labels.ts` binds a registry id to these two keys, and
    `portal-basemap-words.test.ts` fails if an id ever exists without them — an
    id added to the registry with no catalog entry would otherwise render as the
    raw key to the public.
  */
  "portal.background.streets.label": "Streets",
  "portal.background.streets.description": "Roads, place names and landmarks.",
  "portal.background.satellite.label": "Satellite",
  "portal.background.satellite.description": "Photographs from above, with street names on top.",
  "portal.background.terrain.label": "Terrain",
  "portal.background.terrain.description": "Hills, trails, parks and waterways.",
  "portal.background.light.label": "Plain and pale",
  "portal.background.light.description": "A quiet background, so the marked shapes stand out.",
  "portal.background.dark.label": "Plain and dark",
  "portal.background.dark.description": "A quiet dark background, easier at night.",

  // --------------------------------------------- portal: nothing framed this
  /*
    NOBODY SAID WHERE. The campaign, the project it belongs to and the agency
    itself all have no area on record, and nothing has been submitted yet, so
    the map opens wide — and a wide map presented as if it were the study area
    is a claim nobody made. Said plainly, and it goes away as soon as the
    resident moves the map, because by then they have taken over.
  */
  "portal.mapNoAreaTitle": "This map is not set to one place",
  "portal.mapNoAreaBody":
    "Nobody has said which area this page is about, so the map starts wide. Move and zoom it to the place you mean, or write where you mean in your own words in the form.",
  "portal.mapNoAreaDismiss": "OK",

  // ------------------------------------ portal: where this map opens, and why
  /*
    WHY THE MAP IS LOOKING WHERE IT IS LOOKING, in the resident's language.

    `resolvePortalMapFraming` composes this sentence server-side as English
    prose, and the shell used to print that prose verbatim under `lang="en"` on
    every page in every language. Two defects in one sentence: it was English on
    a Spanish page, and it was written in an administrator's vocabulary — "no
    study area has been set for this campaign" names two objects that exist in
    the software and nowhere in a resident's life.

    So the sentence is REBUILT here from the structured fields the resolver
    already carries (`origin`, `originLabel`, whether any candidate failed),
    rather than translated as a blob. The English prose survives for the surfaces
    that are not participant-facing — the operator preview's own reading of it,
    and a survey question's framing note — and is marked as English there.

    A named place is never translated: `{place}` is the agency's own name for it.
  */
  "portal.mapFramingOn": "This map opens on {place}, {source}.",
  "portal.mapFramingOnUnnamed": "This map opens on {source}.",
  "portal.mapFramingSourceCampaign": "the area this page is about",
  "portal.mapFramingSourceProject": "the area of the project this page is about",
  "portal.mapFramingSourceWorkspace": "the area this team normally works in",
  "portal.mapFramingSourcePins": "the places people have already marked here",
  "portal.mapFramingNoArea":
    "Nobody has said which area this page is about, so the map starts wide. Move it and zoom in to the place you mean.",
  "portal.mapFramingUnknownArea":
    "This map could not be set to one place, so it starts wide. Move it and zoom in to the place you mean.",

  // ----------------------------------------------- portal: the drawing map
  /*
    THE OTHER DRAWING MAP. `GeometryPickerMap` is the map on the context page
    and in the embed, and it spoke English to everyone: "Click the map or press
    Enter to drop a pin at the crosshair", "2 vertices · line ready", "Vertex
    limit reached". Terms of art ("vertex", "crosshair"), a mouse verb on a
    surface most people reach by phone, and none of it reaching the catalog.

    The picker keeps English defaults because the operator console mounts it too
    (the study-area picker, the project map); the participant surfaces pass
    these. `{count}` is a number of taps, so it is spelled as a count and not as
    a technical noun.
  */
  "portal.drawPointerHelp":
    "Tap or click the map to add a point. Right-click removes the last one.",
  "portal.drawHintPoint": "Tap the map to mark the place you mean.",
  "portal.drawHintPointPlaced": "Marked. Tap somewhere else to move it.",
  "portal.drawHintLine": "Tap the map to draw along a street or path.",
  "portal.drawHintLineStarted": "One point so far. Tap again to keep going.",
  "portal.drawHintLineMany": "{count} points so far. Keep tapping to make the line longer.",
  "portal.drawHintArea": "Tap the map to start outlining an area.",
  "portal.drawHintAreaFew": "{count} so far. An area needs at least three points.",
  "portal.drawHintAreaReady": "{count} points. Tap the first one again to finish the area.",
  "portal.drawHintAreaClosed": "Area finished, with {count} points.",
  "portal.drawNeedThreePoints": "Add at least three points before you finish the area.",
  "portal.drawFinishArea": "Finish the area",
  "portal.drawUndoLast": "Undo the last point",
  "portal.drawStartOver": "Start over",
  "portal.drawStartedOver": "Starting over. What you drew has been removed.",

  // ------------------------------------------- portal: comments beside the map
  "portal.feedOpen": "Comments",
  "portal.feedClose": "Close comments",
  "portal.feedSearch": "Search comments",
  "portal.feedShowing": "{shown} of {total}",
  "portal.feedEmpty": "No comments yet.",
  "portal.feedNoMatches": "No comments match.",
  "portal.feedBack": "All comments",
  "portal.feedPrevious": "Previous comment",
  "portal.feedNext": "Next comment",
  "portal.feedPosition": "{position} of {total}",
  "portal.feedNoPlace": "Not on the map",
  "portal.feedReplies": "Replies ({count})",
  "portal.feedTeamResponse": "Team response",
  "portal.feedTopics": "Topics",
  "portal.feedNoTopic": "No topic",
  "portal.mapZoomIn": "Zoom in",
  "portal.mapZoomOut": "Zoom out",
  "portal.mapResetNorth": "Reset to north",
  "portal.mapFindMe": "Find my location",
  "portal.mapFindMeUnavailable": "Your location is not available",
  "portal.map3d": "3D buildings",
  "portal.placeSearch": "Find a street or place",
  "portal.placeSearchNoResults": "No places found.",
  "portal.placeSearchFailed": "Search is not available right now.",
  "portal.placeSearchMoved": "Map moved to {place}. Press Enter to mark the middle of the map.",
  "portal.placeSearchMovedReadOnly": "Map moved to {place}.",
  "portal.placeSearchCount": "Places found: {count}.",

  // ------------------------------------------------- portal: email updates
  /*
    THE EMAIL SIGN-UP. Every string here was an English literal inside
    `public-subscribe-form.tsx`, including the only label the email box has —
    it had none at all, so a screen reader announced it as "edit text".

    "You can stop the emails at any time" rather than "unsubscribe anytime": the
    verb is the thing a person does, not the name of the mechanism.
  */
  "portal.subscribeHeading": "Email updates",
  "portal.subscribeHint":
    "We will email you when the project team posts an update. You can stop the emails at any time.",
  "portal.subscribeEmailLabel": "Your email address",
  "portal.subscribeSubmit": "Email me updates",
  "portal.subscribeThanks": "Thank you. Check your email and confirm, and we will keep you posted.",
  "portal.subscribeFailed": "We could not sign you up just now. Please try again.",

  // --------------------------------------- portal: the classic comment form
  /*
    The last of the strings `public-engagement-portal.tsx` held in its own
    `PENDING_PORTAL_TEXT` object — English for every reader, on the page a
    resident reaches from the map. The object is gone; these are its keys.
  */
  "portal.cancelReply": "Cancel reply",
  "portal.removePhoto": "Remove photo",
  "portal.photoKept": "Your earlier photo is still attached.",
  "portal.shareAnother": "Share another response",
  "portal.sortBy": "Sort by",

  // ------------------------------------------------------------------ survey
  "survey.title": "Survey",
  "survey.intro": "Takes about {minutes} minutes. One main response is required.",
  "survey.required": "Required",
  "survey.optional": "Optional",
  "survey.closed": "Survey closed",
  "survey.submitAnother": "Submit another response",
  "survey.unavailable": "This survey could not be loaded. Try again in a few minutes.",
  "survey.submit": "Submit survey",
  "survey.submitting": "Submitting…",
  "survey.submitFailed": "Survey submission failed",
  "survey.received": "Thank you. Your survey response has been received.",
  "survey.selectOne": "Choose one",
  "survey.selectMany": "Choose all that apply",
  "survey.rankHint": "Number the options from most to least important.",
  "survey.budgetRemaining": "{amount} left to allocate",
  "survey.mapHint": "Tap the map to place your answer.",
  "survey.receiptPlace": "Latitude {latitude}, longitude {longitude}",
  "survey.requiredMissing": "Please answer the required questions before submitting.",
  // Field labels a screen reader announces. A placeholder is not a label: it
  // disappears on the first keystroke and many screen readers never read it.
  "survey.otherAnswerLabel": "Your other answer",
  "survey.mapNoteLabel": "Note about this location (optional)",

  // ------------------------------------------------- survey: save and resume
  // EVERY SENTENCE HERE IS A PROMISE ABOUT A RESIDENT'S OWN ANSWERS, so each one
  // says only what the product actually does. The draft is reachable from this
  // browser on this device because the resume credential is held there and
  // nowhere else (see survey-drafts.ts); `{days}` is
  // SURVEY_DRAFT_RETENTION_DAYS, the same constant the server enforces; and the
  // attachments really are not saved, because a stored file path outlives the
  // upload window and would fail at submission.
  "survey.saveForLater": "Save and finish later",
  "survey.savingDraft": "Saving…",
  "survey.draftDeviceOnly":
    "Your answers stay in this browser on this device. “{save}” also keeps a draft on this site for {days} days.",
  "survey.changed": "The survey changed. We brought back the answers that still fit, so check them before sending.",
  "survey.other": "Other",
  "survey.otherPlaceholder": "Please specify",
  "survey.notRated": "Not rated",
  "survey.textPlaceholder": "Type your response",
  "survey.mapZoomHint": "Zoom to your neighborhood before dropping a pin.",
  "survey.fileRetry": "We could not add your photo. Please try again.",
  "survey.fileRemove": "Remove",
  "survey.noAnswers": "Please answer at least one question.",
  "survey.reviewAnswer": "Please review this answer.",
  "survey.rankEvery": "Rank every option.",
  "survey.budgetUnitPoints": "pts",
  "survey.selectAtLeast": "Select at least {count}.",
  "survey.selectAtMost": "Select at most {count}.",
  "survey.selectBetween": "Select at least {min} and at most {max}.",
  "survey.ratingValue": "{value} of {max}",
  "survey.rankUpTo": "Rank up to {count} options, and leave the rest unranked.",
  "survey.budgetAllocate": "Allocate {amount} across the options.",
  "survey.budgetAllocateAll": "Allocate the full {amount} across the options.",
  "survey.budgetAllocated": "Allocated {allocated} of {total}.",
  "survey.budgetOver": "{allocated} is {over} more than the total of {total}.",
  "survey.budgetUnreadable": "Check the dollar amounts.",
  "survey.textMinLength": "Enter at least {count} characters.",
  "survey.fileHint": "Up to {count} JPEG, PNG, or WebP files, each resized to fit {limit}.",
  "survey.fileTooMany": "Maximum of {count} attachments.",
  "survey.rankOne": "Rank just one option.",
  "survey.notSent": "Answers that will not be sent",
  "survey.copyAnswers": "Copy",
  "survey.answersCopied": "Copied",
  "survey.answersRestored": "We brought back your saved answers.",
  "survey.notYours": "If they are not yours, start a new draft.",
  "survey.sharedComputer":
    "Your answers are still saved in this browser. On a shared computer, use the button below to clear them.",
  "survey.nameHint": "Your name goes to the project team with your answers. You can leave it blank.",
  "survey.reviewNotice": "This page does not publish your answers. If approved, your answers may appear in public downloads, including exact locations, photos, filenames and identifying details you type. These files omit the separate name field.",
  "survey.draftSaved": "Saved. You can come back to this page on this device until {date}.",
  "survey.draftRestored": "We brought back the answers you saved on {date}.",
  "survey.questionChanged": "This question may have changed since you answered it. Check it, then keep or change your answer.",
  "survey.keepAnswer": "Keep this answer",
  "survey.answerGone": "A choice you made here is no longer offered. Please answer this question again.",
  "survey.leaveBlank": "Leave this blank",
  "survey.draftNotKept": "This browser could not keep your answers. They will be lost if you leave this page.",
  "survey.draftGone": "The answers you saved earlier are no longer available, so this form is starting empty.",
  "survey.draftCheckFailed":
    "We could not check for saved answers just now. If you saved some, they have not been lost. Reload this page to try again.",
  "survey.draftSaveFailed":
    "Your answers could not be saved just now. Nothing you have typed has been lost. You can try again.",
  "survey.draftFilesNotSaved":
    "Files you attached are not saved with your answers. You will need to attach them again.",
  "survey.answerWithoutWords": "We can’t show a saved answer because the original wording is missing.",
  "survey.draftOpen": "Open saved answers",
  "survey.draftDiscard": "Discard saved answers",
  "survey.draftDiscarded": "Your saved answers have been discarded.",
  "survey.draftDiscardFailed": "Your saved answers could not be discarded. You can try again.",

  // ------------------------------------------------ survey: conditional logic
  "survey.conditionalNote": "Some questions appear only if they apply to your earlier answers.",

  // -------------------------------------------------------------- close loop
  "closeLoop.title": "You said / We did",
  "closeLoop.youSaid": "You said",
  "closeLoop.weDid": "We did",
  "closeLoop.empty": "The project team has not published any updates for this campaign yet.",
  "closeLoop.answers": "Answers these comments",
} as const;

/** The exact type of the English source, used to type placeholders. */
export type PortalMessageSource = typeof EN_PORTAL_MESSAGES;

export type PortalMessageKey = keyof PortalMessageSource;

/**
 * A non-English locale's copy. Partial on purpose — a translation lands key by
 * key, and the alternative (a locale that cannot ship until every string is
 * done) is how a language stays at zero for a year. An unknown key is still a
 * compile error, so "partial" never means "unchecked".
 */
export type PortalMessageCatalog = Partial<Record<PortalMessageKey, string>>;

/**
 * Spanish — the second COMPLETE locale.
 *
 * Complete deliberately: without one, the partial-locale machinery below would
 * only ever be exercised by a locale that translates nothing, and the branch
 * that matters most — a real translation with a few genuine gaps — would never
 * run. It is also the language most often asked for alongside English by US
 * agencies operating under Title VI, so it is the one most likely to be checked
 * by somebody who reads it.
 */
const ES_PORTAL_MESSAGES: PortalMessageCatalog = {
  "recovery.changed": "Las preguntas o categorías cambiaron desde este borrador. Revise el formulario actual y sus respuestas antes de enviarlas.",
  "recovery.restored": "Hemos recuperado un comentario guardado en este navegador. Si no es suyo, comience un borrador nuevo.",
  "recovery.sharedComputer": "Su comentario sigue guardado en este navegador. En una computadora compartida, use el botón de abajo para borrarlo.",
  "recovery.photoRestored": "Hemos recuperado su comentario. Vuelva a adjuntar su foto.",
  "recovery.unreadable": "No se pudo leer el borrador guardado en esta computadora. Se ha conservado. Descárguelo antes de comenzar uno nuevo.",
  "recovery.download": "Descargar borrador guardado",
  "recovery.new": "Comenzar un borrador nuevo",
  "recovery.conflict": "Se recibió una versión anterior. Este borrador editado no se ha enviado. Guarde el comprobante anterior; después revise y envíe este borrador como una contribución nueva.",
  "recovery.continueEdited": "Conservar este borrador como una contribución nueva",
  "recovery.saveReceipt": "Guardar comprobante",
  "recovery.receipt": "Comprobante",
  "recovery.storageUnavailable": "El almacenamiento del navegador no está disponible. Puede enviar su respuesta, pero esta computadora no puede guardar una copia de recuperación.",

  "language.pickerLabel": "Idioma",
  "language.pickerHint": "Elija el idioma de esta página.",
  "language.current": "Mostrando actualmente en {language}",
  "language.switchTo": "Ver esta página en {language}",
  "language.partialNotice":
    "Esta página solo está disponible parcialmente en {language}. Lo que aún no está traducido se muestra en su idioma original.",
  "language.unsupportedNotice":
    "Esta página se abrió con un idioma ({requested}) que no está disponible aquí, por lo que se muestra en {language}.",
  "language.shareHint":
    "El idioma forma parte de la dirección web de esta página, así que un enlace que comparta se abrirá en ese idioma.",
  "language.machineNotice": "Algunos títulos y avisos de esta página se tradujeron automáticamente.",

  "accessibility.heading": "Si no puede usar esta página",
  "accessibility.intro":
    "Comuníquese con el equipo del proyecto y le ayudarán a participar de otra manera. No tiene que explicar por qué.",
  "accessibility.contactLabel": "A quién contactar",
  "accessibility.email": "Correo electrónico",
  "accessibility.phone": "Teléfono",
  "accessibility.otherWays": "Otras maneras de participar",

  "provenance.machine.label": "Traducción automática",
  "provenance.machine.caveat":
    "Traducido automáticamente por conveniencia. La redacción original del equipo del proyecto es la versión oficial.",
  "provenance.untranslated.label": "Sin traducir",
  "provenance.untranslated.knownSource":
    "El equipo del proyecto no ha publicado este texto en {language}. Se muestra en {sourceLanguage}.",
  "provenance.untranslated.unknownSource":
    "El equipo del proyecto no ha publicado este texto en {language}. Se muestra tal como lo escribió.",
  "provenance.unreadable.label": "Traducciones no disponibles",
  "provenance.unreadable.detail":
    "Esta página no pudo cargar sus traducciones, así que este texto se muestra tal como lo escribió el equipo del proyecto. No se sabe si existe una versión en {language}.",

  "page.submissionsOpen": "Período de comentarios abierto",
  "page.submissionsClosed": "Período de comentarios cerrado",
  "page.submissionStatusDetail":
    "El equipo del proyecto revisa los comentarios antes de mostrarlos aquí o usarlos en informes.",
  "page.publishedFeedbackDetail":
    "Aportes de la comunidad aprobados y visibles actualmente en esta página.",
  "page.defaultDescription":
    "Comparta su opinión sobre este proyecto. Los comentarios se revisan antes de publicarse.",

  "closed.title": "Este período de comentarios ha terminado.",
  "closed.body":
    "Ya no se aceptan comentarios. Si tiene alguna pregunta, comuníquese con la ciudad, el condado, el gobierno tribal o la agencia que le envió este enlace.",


  "portal.tab.submit": "Agregar un comentario",
  "portal.tab.feedback": "Comentarios",
  "portal.tab.survey": "Encuesta",
  "portal.tab.closeLoop": "Usted dijo / Nosotros hicimos",
  "portal.topics": "Temas de comentarios",
  "portal.selectTopic": "Seleccione un tema",
  "portal.yourInput": "Lo que nos quiere contar (esta parte sí hace falta)",
  "portal.yourInputHint": "Cuéntenos qué observó, dónde lo observa y por qué es importante.",
  "portal.titleLabel": "Un título corto para lo que escribió",
  "portal.optionalFields": "Solo si usted quiere",
  "portal.aboutYou": "Sobre usted (solo si usted quiere)",
  "portal.nameLabel": "Su nombre, o el nombre que quiera usar",
  "portal.nameHint": "Este nombre puede aparecer con su comentario. Puede dejar el campo en blanco.",
  "portal.followUp": "Nombre visible al público",
  "portal.followUpHint": "Es posible que el equipo no le responda personalmente.",
  "portal.photoHint": "Adjunte una foto JPEG, PNG o WebP. Su navegador ajustará el tamaño al límite de {limit}.",
  "portal.photoUnreadable": "No pudimos leer esta foto. Elija otra imagen.",
  "portal.photoTooLarge": "La foto es demasiado grande. El límite es {limit}.",
  "portal.photoWrongType": "Elija una imagen JPEG, PNG o WebP.",
  "portal.photoFailed":
    "No pudimos añadir su foto. Puede intentarlo otra vez, o enviar lo que escribió sin la foto.",
  "portal.photoPreviewAlt": "Vista previa de la foto adjunta",
  "portal.photoItemAlt": "Foto adjunta a este comentario de la comunidad",
  "portal.submit": "Enviar lo que escribí",
  "portal.submitting": "Enviando…",
  "portal.submitFailed":
    "No pudimos enviar lo que escribió. No se ha perdido nada: inténtelo otra vez, por favor.",
  "portal.placeOutside": "El lugar que marcó está fuera del área de este proyecto.",
  "portal.movePlace": "Mover la marca",
  "portal.sendWithoutPlace": "Enviar sin la marca",
  "portal.notSent": "Su comentario no se envió",
  "recovery.clearSaved": "Borrar la copia guardada",
  "portal.received": "Gracias. Recibimos su comentario.",
  "portal.receivedDetail": "Lo que escribió ha llegado al equipo del proyecto.",
  "portal.whatHappensNext": "Qué ocurre después",
  "portal.reviewNotice":
    "Si se aprueba, su comentario puede aparecer aquí y en archivos de descarga pública con el nombre que elija, su foto y la ubicación exacta que marque o describa. Los datos que escriba pueden identificarle.",
  "portal.submissionsClosedNotice": "Este proyecto no está recibiendo comentarios en este momento",
  "portal.sortNewest": "Más recientes",
  "portal.sortMostSupported": "Con más apoyos",
  "portal.support": "Apoyar",
  "portal.supported": "Apoyado",
  "portal.supportFailed": "No se pudo registrar el apoyo",
  "portal.reply": "Responder",
  "portal.replyingTo": "Respondiendo a:",
  "portal.located": "Ubicado",
  "portal.noFeedbackYet": "Todavía no hay comentarios publicados. Sea la primera persona en compartir algo.",
  "portal.feedbackUnavailable":
    "No se pudieron cargar los comentarios publicados, por lo que no se muestran. Esto no significa que nadie haya comentado.",
  "portal.partOfPageUnavailable":
    "No se pudo cargar una parte de esta página. Lo que aparezca vacío a continuación puede no estarlo.",
  "portal.itemCount": "{count} aportes publicados",
  "portal.translateThis": "Traducir este comentario",
  "portal.translateInto": "Traducir a",
  "portal.showOriginal": "Original",
  "portal.translating": "Traduciendo…",
  "portal.translationPending": "La traducción está en espera o en proceso. El original sigue disponible mientras espera.",
  "portal.translationFailed": "Ese intento no produjo una traducción completa. Un nuevo intento es una solicitud independiente y puede usar el cupo de traducción de la agencia.",
  "portal.translationUnconfirmed": "No se pudo confirmar la solicitud. Consulte su estado para recuperar el trabajo existente.",
  "portal.translationCheck": "Consultar el estado de la traducción",
  "portal.translationNewAttempt": "Solicitar una nueva traducción",
  "portal.commentTranslationCaveat": "Traducción automática para facilitar la lectura. El comentario original del participante aparece arriba.",
  "portal.translationUnavailable":
    "No se pudo traducir este comentario en este momento. Se muestra el original.",
  "portal.demographics": "Datos personales opcionales",
  "portal.demographicsHint":
    "Estos datos se excluyen de los comentarios y archivos de descarga pública. Ayudan al equipo a saber quién responde.",
  "portal.demographicsAge": "Su rango de edad",
  "portal.demographicsZip": "Su código postal",
  "portal.demographicsPrimaryLanguage": "Su idioma principal",
  "portal.demographicsTenure": "¿Alquila o es dueño de su vivienda?",
  "portal.demographicsRace": "Su raza u origen étnico",
  "portal.preferNotToSay": "Prefiero no responder",
  "portal.zipHint": "Solo se guardan los tres primeros dígitos.",
  "portal.emailUpdates": "Quiero recibir novedades de este proyecto por correo electrónico",

  "portal.mapRoleDescription": "Mapa en el que puede dibujar",
  "portal.mapLabelDrawing": "Mapa de este proyecto. Marque el lugar del que habla.",
  "portal.mapLabelReading": "Mapa de este proyecto y de lo que ha dicho otra gente.",
  "portal.mapKeyboardHelp":
    "Use las teclas de flecha para mover el mapa y las teclas más y menos para acercar o alejar. Pulse Intro para marcar el punto que está en el centro del mapa. Pulse Retroceso para deshacer la última marca. Pulse C para cerrar un área. Pulse Escape para empezar de nuevo.",
  "portal.mapKeyboardHelpReadOnly":
    "Use las teclas de flecha para mover el mapa y las teclas más y menos para acercar o alejar.",
  "portal.drawPointPlaced": "Marcado. Pulse Intro otra vez para moverlo a otro sitio.",
  "portal.drawVertexAdded": "Se añadió un punto a su figura.",
  "portal.drawAreaClosed": "Área terminada.",
  "portal.drawAreaAlreadyClosed": "Esta área ya está terminada. Empiece de nuevo para dibujar otra.",
  "portal.drawVertexLimit": "Esa es la cantidad máxima de puntos que puede tener una figura.",
  "portal.drawCleared": "Se quitó su marca.",
  "portal.drawUndone": "Se quitó el último punto.",
  "portal.drawModeLabel": "¿Qué está marcando?",
  "portal.drawModePoint": "Un punto",
  "portal.drawModeLine": "Una calle o un camino",
  "portal.drawModeArea": "Un área",

  /*
    The map-control and no-area strings, translated 2026-08-13. They arrived in
    English only, which quietly made the whole Spanish catalog partial — every
    Spanish page then carried "only partly available in Spanish" over copy that
    was in fact fully translated, and the portal's own pending-copy notice went
    silent because it defers to that one. A missing translation is never local to
    the key that is missing.
  */
  "portal.layersHeading": "Qué hay en el mapa",
  "portal.layersHint": "Active y desactive cosas. Esto solo cambia lo que usted ve.",
  "portal.layersReadFailure":
    "No se pudo cargar la información del mapa de este proyecto, así que no se dibuja nada de ella. Eso no significa que no haya ninguna.",
  "portal.layersShowAll": "Mostrar todo",
  "portal.layersHideAll": "Ocultar todo",
  "portal.backgroundHeading": "Fondo del mapa",
  "portal.backgroundHint": "Cambie el aspecto del mapa por debajo.",
  "portal.backgroundUnavailable": "no está disponible en este sitio",

  "portal.background.streets.label": "Calles",
  "portal.background.streets.description": "Calles, nombres de lugares y puntos de referencia.",
  "portal.background.satellite.label": "Satélite",
  "portal.background.satellite.description":
    "Fotografías desde el aire, con los nombres de las calles encima.",
  "portal.background.terrain.label": "Terreno",
  "portal.background.terrain.description": "Cerros, senderos, parques y ríos.",
  "portal.background.light.label": "Sencillo y claro",
  "portal.background.light.description":
    "Un fondo tranquilo, para que resalte lo que está marcado.",
  "portal.background.dark.label": "Sencillo y oscuro",
  "portal.background.dark.description": "Un fondo oscuro y tranquilo, más cómodo de noche.",

  "portal.mapFramingOn": "Este mapa se abre en {place}: {source}.",
  "portal.mapFramingOnUnnamed": "Este mapa se abre en {source}.",
  "portal.mapFramingSourceCampaign": "la zona de la que trata esta página",
  "portal.mapFramingSourceProject": "la zona del proyecto del que trata esta página",
  "portal.mapFramingSourceWorkspace": "la zona en la que normalmente trabaja este equipo",
  "portal.mapFramingSourcePins": "los lugares que ya ha marcado la gente aquí",
  "portal.mapFramingNoArea":
    "Nadie ha dicho de qué zona trata esta página, así que el mapa empieza muy abierto. Muévalo y acérquelo al lugar del que habla.",
  "portal.mapFramingUnknownArea":
    "No se pudo situar este mapa en un lugar concreto, así que empieza muy abierto. Muévalo y acérquelo al lugar del que habla.",

  "portal.drawPointerHelp":
    "Toque o haga clic en el mapa para añadir un punto. Con el botón derecho se quita el último.",
  "portal.drawHintPoint": "Toque el mapa para marcar el lugar del que habla.",
  "portal.drawHintPointPlaced": "Marcado. Toque en otro sitio para moverlo.",
  "portal.drawHintLine": "Toque el mapa para dibujar a lo largo de una calle o un camino.",
  "portal.drawHintLineStarted": "Un punto por ahora. Toque otra vez para seguir.",
  "portal.drawHintLineMany": "{count} puntos por ahora. Siga tocando para alargar la línea.",
  "portal.drawHintArea": "Toque el mapa para empezar a delinear un área.",
  "portal.drawHintAreaFew": "{count} por ahora. Un área necesita al menos tres puntos.",
  "portal.drawHintAreaReady": "{count} puntos. Toque otra vez el primero para terminar el área.",
  "portal.drawHintAreaClosed": "Área terminada, con {count} puntos.",
  "portal.drawNeedThreePoints": "Añada al menos tres puntos antes de terminar el área.",
  "portal.drawFinishArea": "Terminar el área",
  "portal.drawUndoLast": "Deshacer el último punto",
  "portal.drawStartOver": "Empezar de nuevo",
  "portal.drawStartedOver": "Empezando de nuevo. Se quitó lo que había dibujado.",

  "portal.feedOpen": "Comentarios",
  "portal.feedClose": "Cerrar comentarios",
  "portal.feedSearch": "Buscar comentarios",
  "portal.feedShowing": "{shown} de {total}",
  "portal.feedEmpty": "Todavía no hay comentarios.",
  "portal.feedNoMatches": "Ningún comentario coincide.",
  "portal.feedBack": "Todos los comentarios",
  "portal.feedPrevious": "Comentario anterior",
  "portal.feedNext": "Comentario siguiente",
  "portal.feedPosition": "{position} de {total}",
  "portal.feedNoPlace": "No está en el mapa",
  "portal.feedReplies": "Respuestas ({count})",
  "portal.feedTeamResponse": "Respuesta del equipo",
  "portal.feedTopics": "Temas",
  "portal.feedNoTopic": "Sin tema",
  "portal.mapZoomIn": "Acercar",
  "portal.mapZoomOut": "Alejar",
  "portal.mapResetNorth": "Volver al norte",
  "portal.mapFindMe": "Buscar mi ubicación",
  "portal.mapFindMeUnavailable": "Su ubicación no está disponible",
  "portal.map3d": "Edificios en 3D",
  "portal.placeSearch": "Buscar una calle o un lugar",
  "portal.placeSearchNoResults": "No se encontraron lugares.",
  "portal.placeSearchFailed": "La búsqueda no está disponible en este momento.",
  "portal.placeSearchMoved": "El mapa se movió a {place}. Pulse Intro para marcar el centro del mapa.",
  "portal.placeSearchMovedReadOnly": "El mapa se movió a {place}.",
  "portal.placeSearchCount": "Lugares encontrados: {count}.",

  "portal.subscribeHeading": "Novedades por correo electrónico",
  "portal.subscribeHint":
    "Le escribiremos cuando el equipo del proyecto publique una novedad. Puede dejar de recibir estos correos cuando quiera.",
  "portal.subscribeEmailLabel": "Su correo electrónico",
  "portal.subscribeSubmit": "Envíenme novedades",
  "portal.subscribeThanks":
    "Gracias. Revise su correo y confirme, y le mantendremos al tanto.",
  "portal.subscribeFailed": "No pudimos inscribirle en este momento. Inténtelo otra vez, por favor.",

  "portal.cancelReply": "Cancelar la respuesta",
  "portal.removePhoto": "Quitar la foto",
  "portal.photoKept": "Su foto anterior sigue adjunta.",
  "portal.shareAnother": "Enviar otro comentario",
  "portal.sortBy": "Ordenar por",

  "portal.mapNoAreaTitle": "Este mapa no está centrado en un lugar concreto",
  "portal.mapNoAreaBody":
    "Nadie ha dicho de qué zona trata esta página, así que el mapa empieza muy abierto. Muévalo y acérquelo al lugar del que habla, o escriba en el formulario con sus propias palabras a qué lugar se refiere.",
  "portal.mapNoAreaDismiss": "Aceptar",

  "portal.stepsHeading": "Formulario de comentarios",
  "portal.stepCounter": "Paso {step} de {total}",
  "portal.next": "Siguiente",
  "portal.back": "Atrás",
  "portal.stepWhereTitle": "Ubicación",
  "portal.stepWhereHelp":
    "Toque el mapa, o salte este paso.",
  "portal.stepWhereHelpNoMap":
    "Escriba la calle o el lugar, o salte este paso.",
  "portal.stepWhatTitle": "Su comentario",
  "portal.commentNeeded": "Escriba algo primero, por favor. Es lo único que hace falta.",
  "portal.stepExtrasTitle": "Foto y detalles",
  "portal.stepYouTitle": "Sobre usted",
  "portal.stepSendTitle": "Revisión final",
  "portal.locationSet": "Lugar marcado",
  "portal.clearLocation": "Quitar",
  "portal.whereInWords": "Calle o punto de referencia",
  "portal.whereRecorded": "Dónde: {place}",
  "portal.reviewHeading": "Resumen del comentario",
  "portal.reviewNoLocation": "Ningún lugar marcado",

  "portal.openDetailsSurvey": "Responder la encuesta",
  "portal.openDetails": "Sobre este proyecto",
  "portal.openDetailsHint": "Lo que hizo el equipo",
  "portal.backToMap": "Volver al mapa",
  "portal.addYourInput": "Cuéntenos qué opina",
  "portal.hideForm": "Ocultar",

  "portal.mapMissingTitle": "Mapa no disponible",
  "portal.mapRetry": "Volver a intentarlo",
  "portal.mapLoading": "Cargando el mapa…",
  "portal.mapMissingBody":
    "Aun así puede contarnos qué opina. Responda las preguntas de abajo y describa el lugar con sus propias palabras.",

  "survey.title": "Encuesta",
  "survey.intro": "Toma unos {minutes} minutos. Se requiere una respuesta principal.",
  "survey.required": "Obligatorio",
  "survey.optional": "Opcional",
  "survey.closed": "Encuesta cerrada",
  "survey.submitAnother": "Enviar otra respuesta",
  "survey.unavailable": "No se pudo cargar esta encuesta. Inténtelo de nuevo en unos minutos.",
  "survey.submit": "Enviar encuesta",
  "survey.submitting": "Enviando…",
  "survey.submitFailed": "No se pudo enviar la encuesta",
  "survey.received": "Gracias: hemos recibido su respuesta.",
  "survey.selectOne": "Elija una opción",
  "survey.selectMany": "Elija todas las opciones que correspondan",
  "survey.rankHint": "Ordene las opciones de más a menos importante.",
  "survey.budgetRemaining": "Queda {amount} por asignar",
  "survey.mapHint": "Toque el mapa para situar su respuesta.",
  "survey.receiptPlace": "Latitud {latitude}, longitud {longitude}",
  "survey.requiredMissing": "Responda las preguntas obligatorias antes de enviar.",
  "survey.otherAnswerLabel": "Su otra respuesta",
  "survey.mapNoteLabel": "Nota sobre este lugar (opcional)",

  "survey.saveForLater": "Guardar y terminar más tarde",
  "survey.savingDraft": "Guardando…",
  "survey.draftDeviceOnly":
    "Sus respuestas se quedan en este navegador y en este dispositivo. «{save}» también guarda un borrador en este sitio durante {days} días.",
  "survey.changed": "La encuesta cambió. Recuperamos las respuestas que todavía corresponden, así que revíselas antes de enviarlas.",
  "survey.other": "Otra opción",
  "survey.otherPlaceholder": "Especifique",
  "survey.notRated": "Sin calificar",
  "survey.textPlaceholder": "Escriba su respuesta",
  "survey.mapZoomHint": "Acerque el mapa a su barrio antes de marcar un lugar.",
  "survey.fileRetry": "No pudimos añadir su foto. Vuelva a intentarlo.",
  "survey.fileRemove": "Quitar",
  "survey.noAnswers": "Responda al menos una pregunta.",
  "survey.reviewAnswer": "Revise esta respuesta.",
  "survey.rankEvery": "Ordene todas las opciones.",
  "survey.budgetUnitPoints": "pts.",
  "survey.selectAtLeast": "Elija al menos {count}.",
  "survey.selectAtMost": "Elija como máximo {count}.",
  "survey.selectBetween": "Elija entre {min} y {max}.",
  "survey.ratingValue": "{value} de {max}",
  "survey.rankUpTo": "Ordene hasta {count} opciones y deje las demás sin ordenar.",
  "survey.budgetAllocate": "Distribuya {amount} entre las opciones.",
  "survey.budgetAllocateAll": "Distribuya el total de {amount} entre las opciones.",
  "survey.budgetAllocated": "Ha asignado {allocated} de {total}.",
  "survey.budgetOver": "Ha asignado {allocated}, que supera el total de {total} en {over}.",
  "survey.budgetUnreadable": "Revise los montos en dólares.",
  "survey.textMinLength": "Mínimo de caracteres: {count}.",
  "survey.fileHint": "Hasta {count} archivos JPEG, PNG o WebP, ajustados a {limit} cada uno.",
  "survey.fileTooMany": "Límite de archivos: {count}.",
  "survey.rankOne": "Elija solo una opción.",
  "survey.notSent": "Respuestas que no se enviarán",
  "survey.copyAnswers": "Copiar",
  "survey.answersCopied": "Copiado",
  "survey.answersRestored": "Hemos recuperado sus respuestas guardadas.",
  "survey.notYours": "Si no son suyas, empiece un nuevo borrador.",
  "survey.sharedComputer":
    "Sus respuestas siguen guardadas en este navegador. En una computadora compartida, use el botón de abajo para borrarlas.",
  "survey.nameHint": "Su nombre llega al equipo del proyecto junto con sus respuestas. Puede dejarlo en blanco.",
  "survey.reviewNotice": "Esta página no publica sus respuestas. Si se aprueban, pueden aparecer en archivos de descarga pública con ubicaciones exactas, fotos y nombres de archivo. Lo que escriba puede identificarle. Estos archivos omiten el campo de nombre.",
  "survey.draftSaved": "Guardado. Puede volver a esta página desde este dispositivo hasta el {date}.",
  "survey.draftRestored": "Hemos recuperado las respuestas que guardó el {date}.",
  "survey.questionChanged": "Es posible que esta pregunta haya cambiado desde que la respondió. Revísela y luego conserve o cambie su respuesta.",
  "survey.keepAnswer": "Conservar esta respuesta",
  "survey.answerGone": "Una opción que eligió aquí ya no se ofrece. Vuelva a responder esta pregunta.",
  "survey.leaveBlank": "Dejar en blanco",
  "survey.draftNotKept": "Este navegador no pudo guardar sus respuestas. Se perderán si sale de esta página.",
  "survey.draftGone":
    "Las respuestas que guardó antes ya no están disponibles, así que este formulario empieza vacío.",
  "survey.draftCheckFailed":
    "No pudimos comprobar si hay respuestas guardadas en este momento. Si guardó algunas, no se han perdido: vuelva a cargar la página para intentarlo de nuevo.",
  "survey.draftSaveFailed":
    "No se pudieron guardar sus respuestas en este momento. No se ha perdido nada de lo que escribió: puede intentarlo de nuevo.",
  "survey.draftFilesNotSaved":
    "Los archivos que adjuntó no se guardan con sus respuestas. Tendrá que adjuntarlos otra vez.",
  "survey.answerWithoutWords": "No podemos mostrar una respuesta guardada porque falta el texto original.",
  "survey.draftOpen": "Abrir las respuestas guardadas",
  "survey.draftDiscard": "Descartar las respuestas guardadas",
  "survey.draftDiscarded": "Se han descartado sus respuestas guardadas.",
  "survey.draftDiscardFailed": "No se pudieron descartar sus respuestas guardadas. Puede intentarlo de nuevo.",

  "survey.conditionalNote": "Algunas preguntas solo aparecen si corresponden a sus respuestas anteriores.",

  "closeLoop.title": "Usted dijo / Nosotros hicimos",
  "closeLoop.youSaid": "Usted dijo",
  "closeLoop.weDid": "Nosotros hicimos",
  "closeLoop.empty": "El equipo del proyecto todavía no ha publicado novedades para esta campaña.",
  "closeLoop.answers": "Responde a estos comentarios",
};

/**
 * Every locale that has copy. A language present in `TRANSLATION_LANGUAGES` and
 * absent here is not broken — it falls back to English key by key and the page
 * says so. That is the honest state of a language nobody has translated yet,
 * and it is very different from pretending the portal has no such language.
 */
export const PORTAL_MESSAGE_CATALOGS: Partial<Record<PortalLocale, PortalMessageCatalog>> = {
  es: ES_PORTAL_MESSAGES,
  am: AM_PORTAL_MESSAGES,
  ar: AR_PORTAL_MESSAGES,
  bn: BN_PORTAL_MESSAGES,
  fa: FA_PORTAL_MESSAGES,
  fr: FR_PORTAL_MESSAGES,
  hmn: HMN_PORTAL_MESSAGES,
  ht: HT_PORTAL_MESSAGES,
  hy: HY_PORTAL_MESSAGES,
  km: KM_PORTAL_MESSAGES,
  ko: KO_PORTAL_MESSAGES,
  pa: PA_PORTAL_MESSAGES,
  pl: PL_PORTAL_MESSAGES,
  pt: PT_PORTAL_MESSAGES,
  ru: RU_PORTAL_MESSAGES,
  so: SO_PORTAL_MESSAGES,
  tl: TL_PORTAL_MESSAGES,
  ur: UR_PORTAL_MESSAGES,
  vi: VI_PORTAL_MESSAGES,
  zh: ZH_PORTAL_MESSAGES,
};

/**
 * All translated catalogs contain unreviewed machine translations. The original
 * Spanish catalog has mixed provenance. Its notice identifies the headings
 * and notices translated in December 2026. Diné Bizaad has no machine
 * catalog and is never added here.
 */
export const PORTAL_MACHINE_TRANSLATED_LOCALES: ReadonlySet<PortalLocale> = new Set(
  Object.keys(PORTAL_MESSAGE_CATALOGS) as PortalLocale[]
);

const ALL_KEYS = Object.keys(EN_PORTAL_MESSAGES) as PortalMessageKey[];

const CURRENT_ENGLISH_FINGERPRINTS = Object.fromEntries(
  ALL_KEYS.map((key) => [key, portalSourceFingerprint(EN_PORTAL_MESSAGES[key])])
) as Record<PortalMessageKey, string>;

/**
 * This locale's text for one key, or null when it has none that may be shown.
 *
 * Shown only when it was translated from the English on the page today. An
 * entry with no record of its source, or one made from English that has since
 * changed, is not shown: a confident translation of a sentence the agency no
 * longer says is worse than English labelled as English.
 */
function currentTranslation(locale: PortalLocale, key: PortalMessageKey): string | null {
  const translated = PORTAL_MESSAGE_CATALOGS[locale]?.[key];
  if (typeof translated !== "string" || translated.trim().length === 0) return null;
  if (PORTAL_CATALOG_TRANSLATED_FROM[locale]?.[key] !== CURRENT_ENGLISH_FINGERPRINTS[key]) return null;
  return translated;
}

/**
 * Resolve one locale into the serializable bundle a surface renders from.
 *
 * Runs SERVER-SIDE, once per page load, in `loadPublicPortalBundle`. What
 * crosses to the browser is this locale's strings and the list of keys that
 * fell back — never every other locale's catalog.
 */
export function buildPortalMessageBundle(locale: ResolvedPortalLocale): PortalMessageBundle {
  const messages = {} as Record<PortalMessageKey, string>;
  const fallbackKeys: PortalMessageKey[] = [];

  for (const key of ALL_KEYS) {
    const translated = currentTranslation(locale.locale, key);
    if (translated !== null) {
      messages[key] = translated;
      continue;
    }
    messages[key] = EN_PORTAL_MESSAGES[key];
    // English asking for English is not a fallback — there is nothing missing,
    // and reporting one would put a "not fully translated" banner on every
    // English portal in the product.
    if (locale.locale !== PORTAL_DEFAULT_LOCALE) fallbackKeys.push(key);
  }

  return {
    locale: locale.locale,
    direction: locale.direction,
    bcp47: locale.bcp47,
    nativeName: locale.nativeName,
    messages,
    fallbackKeys,
    // Only when the catalog actually supplied text: an empty one is English
    // throughout, and the partial-translation notice already says so.
    machineTranslated: PORTAL_MACHINE_TRANSLATED_LOCALES.has(locale.locale) && fallbackKeys.length < ALL_KEYS.length,
  };
}

/**
 * Which of the catalog's keys a locale carries, counting only translations
 * that may be shown. For tests and operator tooling.
 */
export function portalMessageCoverage(locale: PortalLocale): {
  locale: PortalLocale;
  total: number;
  translated: number;
  missing: PortalMessageKey[];
  complete: boolean;
} {
  if (locale === PORTAL_DEFAULT_LOCALE) {
    return { locale, total: ALL_KEYS.length, translated: ALL_KEYS.length, missing: [], complete: true };
  }

  const missing = ALL_KEYS.filter((key) => currentTranslation(locale, key) === null);

  return {
    locale,
    total: ALL_KEYS.length,
    translated: ALL_KEYS.length - missing.length,
    missing,
    complete: missing.length === 0,
  };
}

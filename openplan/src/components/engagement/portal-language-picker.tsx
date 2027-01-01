import { ChevronDown, Languages } from "lucide-react";
import { cn } from "@/lib/utils";
import { portalCommentHash } from "@/lib/engagement/portal-search-params";
import { TRANSLATION_LANGUAGE_NATIVE_LABELS } from "@/lib/engagement/translation-languages";
import {
  PORTAL_LOCALES,
  PORTAL_LOCALE_DIRECTION,
  portalLocaleBcp47,
  portalLocaleHref,
  type ResolvedPortalLocale,
} from "@/lib/engagement/portal-i18n/locales";
import { createPortalTranslator, type PortalMessageBundle } from "@/lib/engagement/portal-i18n/translator";
import {
  portalMessageView,
  type PortalDisclosureView,
} from "@/lib/engagement/portal-i18n/provenance";

/** Native links work before hydration. Each option uses its own script,
 * and keeps the current route, including inside an embedded map. */
export function PortalLanguagePicker({
  locale,
  messages,
  pathname,
  search,
  commentId,
  className,
}: {
  locale: ResolvedPortalLocale;
  messages: PortalMessageBundle;
  /** The path this page is served at, e.g. `/engage/<token>`. */
  pathname: string;
  /** The current query string, so switching language keeps everything else. */
  search?: string | null;
  commentId?: string | null;
  className?: string;
}) {
  const translator = createPortalTranslator(messages);

  const currentName = TRANSLATION_LANGUAGE_NATIVE_LABELS[locale.locale];
  const hash = commentId ? portalCommentHash(commentId) : "";

  return (
    <nav aria-label={translator.t("language.pickerLabel")} className={cn("text-sm", className)}>
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-md font-semibold text-foreground [&::-webkit-details-marker]:hidden">
          <Languages className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <span className="text-muted-foreground">{translator.t("language.pickerLabel")}</span>
          <span lang={locale.bcp47} dir={PORTAL_LOCALE_DIRECTION[locale.locale]}>
            {currentName}
          </span>
          {/*
            Machine translation of interface text is disclosed as a
            label on the language itself, not as another notice box above the
            page. The full sentence is the label's description.
          */}
          {messages.machineTranslated ? (
            <span
              className="rounded-full border border-border/70 px-2 py-0.5 text-xs font-medium text-muted-foreground"
              lang={locale.bcp47}
              title={translator.t("language.machineNotice")}
              data-testid="portal-language-machine-label"
            >
              {translator.t("provenance.machine.label")}
              <span className="sr-only">. {translator.t("language.machineNotice")}</span>
            </span>
          ) : null}
          <ChevronDown
            className="ms-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>

        <ul className="mt-1 grid grid-cols-2 gap-1 pb-1 sm:grid-cols-3">
          {PORTAL_LOCALES.map((candidate) => {
            const current = candidate === locale.locale;
            const nativeName = TRANSLATION_LANGUAGE_NATIVE_LABELS[candidate];

            return (
              <li key={candidate}>
                <a
                  href={portalLocaleHref(pathname, search, candidate) + hash}
                  // The language of the LINK TEXT, not of the page — a screen
                  // reader told the page is English will otherwise pronounce
                  // «한국어» as English, which is the one word in the list that
                  // has to be recognisable.
                  lang={portalLocaleBcp47(candidate)}
                  dir={PORTAL_LOCALE_DIRECTION[candidate]}
                  hrefLang={portalLocaleBcp47(candidate)}
                  aria-current={current ? "true" : undefined}
                  // The accessible name says what the link DOES, in the language
                  // the reader is currently being served.
                  aria-label={
                    current
                      ? translator.t("language.current", { language: nativeName })
                      : translator.t("language.switchTo", { language: nativeName })
                  }
                  className={cn(
                    "flex min-h-11 items-center rounded-md border px-3 transition-colors",
                    current
                      ? "border-primary/60 bg-primary/10 font-semibold text-foreground"
                      : "border-border/70 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  )}
                >
                  {nativeName}
                </a>
              </li>
            );
          })}
        </ul>
      </details>
    </nav>
  );
}

/** Each disclosure carries the language and direction of its actual text.
 * The fallback notice itself may be in English. */
export function PortalLanguageNotice({
  locale,
  messages,
  className,
}: {
  locale: ResolvedPortalLocale;
  messages: PortalMessageBundle;
  className?: string;
}) {
  const translator = createPortalTranslator(messages);
  const notices: PortalDisclosureView[] = [];

  // Said first, because it explains why the page is not in the language the
  // link promised — a resident who followed a Somali link and got English is
  // owed that sentence before anything else on the page.
  if (locale.unsupportedRequest) {
    notices.push(
      portalMessageView(translator, "language.unsupportedNotice", {
        requested: locale.unsupportedRequest,
        language: locale.nativeName,
      })
    );
  }

  if (translator.hasFallbacks) {
    notices.push(
      portalMessageView(translator, "language.partialNotice", { language: locale.nativeName })
    );
  }

  if (notices.length === 0) return null;

  return (
    <div
      className={cn(
        "rounded-lg border border-amber-300/70 bg-amber-50/70 px-3 py-2 text-xs text-amber-900",
        "dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100",
        className
      )}
    >
      {notices.map((notice) => (
        <p key={notice.sentence} lang={notice.lang} dir={notice.dir}>
          {notice.sentence}
        </p>
      ))}
    </div>
  );
}

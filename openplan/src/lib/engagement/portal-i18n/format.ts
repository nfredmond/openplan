/**
 * DATES AND NUMBERS IN THE PARTICIPANT'S LOCALE.
 *
 * A Spanish page carrying "3/7/2026, 6:00:00 PM" is half-translated, and worse
 * than that, ambiguous: in most of the world that string names a different day
 * than the one intended. The engage page used a bare `toLocaleString()`, which
 * in a server render means the SERVER's locale — en-US on every deployment this
 * product will ever run on — regardless of who is reading.
 *
 * These helpers exist so no surface has to remember to pass a locale: a call
 * that forgets it does not compile, because the locale is the second required
 * argument. The time zone is required for the same reason: without one, the
 * server prints a comment's UTC day and the browser reprints the phone's.
 *
 * WHAT `Intl` WILL AND WILL NOT DO. For a well-formed tag it has no data for,
 * `Intl` falls back to the runtime's default locale rather than throwing. That
 * is a real limit and it is not hidden anywhere: a Tagalog page may render an
 * en-US date if the deployment's ICU build lacks `fil`. It is still strictly
 * better than never asking, and the failure is a formatting difference rather
 * than a wrong claim.
 */

/**
 * `Intl` throws a `RangeError` on a malformed tag. Every tag this module is
 * given comes from `PORTAL_LOCALES`, so that should be impossible — but a
 * public participant page is the wrong place to discover otherwise, so a bad
 * tag degrades to the runtime default instead of taking the page down.
 */
function safeFormatter<T>(build: (locale: string | undefined) => T, locale: string): T {
  try {
    return build(locale);
  } catch {
    return build(undefined);
  }
}

/**
 * Returns the RAW value when it is not a date — the same choice the page made
 * before, and the right one: an unparseable timestamp shown verbatim is
 * debuggable, while "Invalid Date" on a public page is not.
 */
function formatMoment(
  value: string | number | Date | null | undefined,
  bcp47: string,
  options: Intl.DateTimeFormatOptions
): string {
  if (value === null || value === undefined) return "";
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);

  const format = (settings: Intl.DateTimeFormatOptions) =>
    safeFormatter((locale) => new Intl.DateTimeFormat(locale, settings).format(parsed), bcp47);
  try {
    return format(options);
  } catch {
    // An old phone may not know a zone the server knows. UTC is always known.
    return format({ ...options, timeZone: "UTC" });
  }
}

/** A timestamp as a date and time, with the zone it is read in. */
export function formatPortalDateTime(
  value: string | number | Date | null | undefined,
  bcp47: string,
  timeZone: string
): string {
  return formatMoment(value, bcp47, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  });
}

/**
 * A timestamp as a date alone. `timeZone` is the agency's calendar for
 * anything on the public record, so the server, the browser and every reader
 * name the same day. Pass `undefined` only for a date that belongs to the
 * reader, such as a draft saved on their own phone.
 */
export function formatPortalDate(
  value: string | number | Date | null | undefined,
  bcp47: string,
  timeZone: string | undefined
): string {
  return formatMoment(value, bcp47, { dateStyle: "medium", timeZone });
}

/**
 * A number in the participant's locale — thousands separators and decimal marks
 * included, which differ between the languages in this list and are read wrong
 * when they are wrong.
 */
export function formatPortalNumber(
  value: number | null | undefined,
  bcp47: string,
  options?: Intl.NumberFormatOptions
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  return safeFormatter((locale) => new Intl.NumberFormat(locale, options).format(value), bcp47);
}

/**
 * A byte size in the participant's locale.
 *
 * Here because the portal's photo-upload copy states a limit, and "5 MB"
 * hardcoded into a sentence is both an untranslated unit and a number that
 * silently disagrees with `ENGAGEMENT_PHOTO_MAX_BYTES` the day someone changes
 * it.
 */
export function formatPortalMegabytes(bytes: number, bcp47: string): string {
  const megabytes = bytes / (1024 * 1024);
  const rounded = Number.isInteger(megabytes) ? megabytes : Number(megabytes.toFixed(1));
  return `${formatPortalNumber(rounded, bcp47)} MB`;
}

import { vi, type MockInstance } from "vitest";

/**
 * Put the browser in `zone` for code that asks `Intl` which zone it is in.
 *
 * Only a formatter built without a zone answers `zone`; one built for a named
 * zone stays real, daylight saving rules included, and every formatter still
 * formats as it did. Undo with `vi.restoreAllMocks()` or the returned spy.
 */
export function stubBrowserTimeZone(zone: string): MockInstance {
  const RealDateTimeFormat = Intl.DateTimeFormat;
  return vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (
    locales?: string | string[],
    options?: Intl.DateTimeFormatOptions
  ) {
    const real = new RealDateTimeFormat(locales, options);
    if (options?.timeZone) return real;
    const resolved = real.resolvedOptions();
    real.resolvedOptions = () => ({ ...resolved, timeZone: zone });
    return real;
  } as unknown as typeof Intl.DateTimeFormat);
}

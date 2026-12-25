import { expect } from "vitest";

/**
 * A small strict reader for a calendar file (RFC 5545), for tests.
 *
 * It refuses what Outlook refuses: a bare line feed or carriage return, and a
 * physical line longer than 75 octets. It then unfolds the lines and returns
 * each event's properties, still escaped, keyed by name with any parameters.
 */
export function readCalendarFile(file: string): { lines: string[]; events: Array<Record<string, string>> } {
  expect(file.endsWith("\r\n")).toBe(true);
  const physical = file.slice(0, -2).split("\r\n");
  const encoder = new TextEncoder();
  for (const line of physical) {
    expect(line).not.toMatch(/[\r\n]/);
    expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
  }
  const lines: string[] = [];
  for (const line of physical) {
    if (line.startsWith(" ")) lines[lines.length - 1] += line.slice(1);
    else lines.push(line);
  }
  const events: Array<Record<string, string>> = [];
  let current: Record<string, string> | null = null;
  for (const line of lines) {
    const colon = line.indexOf(":");
    expect(colon).toBeGreaterThan(0);
    if (line === "BEGIN:VEVENT") current = {};
    else if (line === "END:VEVENT" && current) {
      events.push(current);
      current = null;
    } else if (current) current[line.slice(0, colon)] = line.slice(colon + 1);
  }
  expect(current).toBeNull();
  return { lines, events };
}

/** Read a TEXT value back. Fails on a comma, semicolon or backslash that was left unescaped. */
export function readCalendarText(value: string): string {
  expect(value.replace(/\\[\\;,nN]/g, "")).not.toMatch(/[,;\\]/);
  return value.replace(/\\([\\;,nN])/g, (_match, character: string) =>
    character === "n" || character === "N" ? "\n" : character
  );
}

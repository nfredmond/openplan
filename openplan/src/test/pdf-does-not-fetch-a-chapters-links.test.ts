// @vitest-environment node
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The PDF browser never contacts an address a chapter names (security-3).
 *
 * The browser half runs in real Chrome against a counting server on this
 * machine, which stands in for a machine on an agency's own network. Skipped
 * where Chrome is not installed; the request rules below run everywhere.
 */
const fetchPublicUrl = vi.hoisted(() => vi.fn());
vi.mock("@/lib/http/outbound-url", async (original) => {
  const actual = await original<typeof import("@/lib/http/outbound-url")>();
  fetchPublicUrl.mockImplementation(actual.fetchPublicUrl);
  return { ...actual, fetchPublicUrl };
});

import { renderHtmlToPdf } from "@/lib/reports/pdf";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const CHROME = [process.env.CHROME_EXECUTABLE_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));

const pictures = (pdf: Buffer) => pdf.toString("latin1").match(/\/Subtype\s*\/Image/g)?.length ?? 0;

describe.skipIf(!CHROME)("printing a chapter in real Chrome", () => {
  let server: Server;
  let origin: string;
  let hits: string[];

  beforeAll(async () => {
    server = createServer((request, response) => {
      hits.push(request.url ?? "");
      response.writeHead(200, { "content-type": "image/png" }).end(PNG);
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(() => { hits = []; vi.stubEnv("CHROME_EXECUTABLE_PATH", CHROME!); });
  afterEach(() => { vi.unstubAllEnvs(); });
  afterAll(() => { server.close(); });

  it("contacts nothing for a picture, frame, script or stylesheet the text names", async () => {
    const pdf = await renderHtmlToPdf(`<link rel="stylesheet" href="${origin}/s.css"><h1>Chapter</h1>
      <img src="${origin}/chart.png" alt="Chart"><iframe src="${origin}/frame"></iframe><script src="${origin}/x.js"></script>
      <div style="background:url(${origin}/bg.png)">text</div>`);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(hits).toEqual([]);
    // Words stand in for the picture, so the browser's broken-picture mark is not printed.
    expect(pictures(await renderHtmlToPdf(`<img src="${origin}/chart.png" alt="Chart">`))).toBe(0);
  }, 60_000);

  it("still prints a picture inside the document and one on a public address", async () => {
    const inside = await renderHtmlToPdf(`<img src="data:image/png;base64,${PNG.toString("base64")}">`);
    expect(pictures(inside)).toBeGreaterThan(0);
    fetchPublicUrl.mockResolvedValueOnce({ ok: true, response: new Response(PNG), finalUrl: new URL("https://example.org/a.png"), hops: [] });
    const linked = await renderHtmlToPdf(`<img src="https://example.org/a.png">`);
    expect(pictures(linked)).toBeGreaterThan(0);
  }, 60_000);
});

describe("which requests the PDF page may make", () => {
  let handler: (request: unknown) => void;
  const settings: Record<string, boolean> = {};
  const page = {
    setJavaScriptEnabled: async (on: boolean) => { settings.script = on; },
    setRequestInterception: async (on: boolean) => { settings.watched = on; },
    on: (_event: string, listener: typeof handler) => { handler = listener; },
    setContent: async () => {}, $$eval: async () => {}, pdf: async () => new Uint8Array(),
  };

  let print: typeof renderHtmlToPdf;
  beforeAll(async () => {
    vi.resetModules();
    vi.doMock("puppeteer-core", () => ({ default: { launch: async () => ({ newPage: async () => page, close: async () => {} }) } }));
    ({ renderHtmlToPdf: print } = await import("@/lib/reports/pdf"));
  });
  afterAll(() => { vi.doUnmock("puppeteer-core"); vi.resetModules(); });
  // A page of its own for each test: the picture limit counts per page.
  beforeEach(async () => {
    fetchPublicUrl.mockReset();
    await print("<p>x</p>");
  });

  async function ask(url: string, type = "image") {
    const outcome = await new Promise<string | { contentType: string }>((resolve) => handler({
      url: () => url, resourceType: () => type,
      continue: async () => resolve("continued"), abort: async () => resolve("refused"),
      respond: async (reply: { contentType: string }) => resolve({ contentType: reply.contentType }),
    }));
    return outcome;
  }
  const found = (body: BodyInit, status = 200) => ({ ok: true, response: new Response(body, { status }), finalUrl: new URL("https://example.org/"), hops: [] });

  it("turns script off and watches every request", () => {
    expect(settings).toEqual({ script: false, watched: true });
  });

  it("lets the document's own data through and refuses anything that is not a picture", async () => {
    expect(await ask("data:image/png;base64,AA")).toBe("continued");
    expect(await ask("https://example.org/frame", "document")).toBe("refused");
    expect(fetchPublicUrl).not.toHaveBeenCalled();
  });

  it("hands on real picture bytes with a time limit, whatever type the host claims", async () => {
    fetchPublicUrl.mockResolvedValue(found(PNG));
    expect(await ask("https://example.org/a")).toEqual({ contentType: "image/png" });
    expect(fetchPublicUrl.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["a refused address", () => ({ ok: false, code: "private_address", detail: "", hops: [] })],
    ["a missing file", () => found(PNG, 404)],
    ["a web page", () => found("<html></html>")],
    ["a picture over the size limit", () => found(new Uint8Array(8 * 1024 * 1024 + 1).fill(0xff))],
  ])("refuses %s", async (_name, reply) => {
    fetchPublicUrl.mockResolvedValue(reply());
    expect(await ask("https://example.org/a")).toBe("refused");
  });

  it("refuses a picture whose download breaks, and stops after the picture limit", async () => {
    fetchPublicUrl.mockRejectedValueOnce(new Error("broken"));
    expect(await ask("https://example.org/a")).toBe("refused");
    fetchPublicUrl.mockImplementation(async () => found(PNG));
    const answers = [];
    for (let index = 0; index < 30; index += 1) answers.push(await ask(`https://example.org/${index}`));
    expect(answers.at(-1)).toBe("refused");
  });
});

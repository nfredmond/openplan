import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import jsQR from "jsqr";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngagementPublicLinkCompact } from "@/components/engagement/engagement-public-link-compact";
import { EngagementShareControls } from "@/components/engagement/engagement-share-controls";
import { qrCodeModules } from "@/lib/engagement/qr-code";
import { downloadText } from "@/lib/export/download";
import { installJsdomDialogShim } from "./guided-flow-jsdom-dialog-shim";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/export/download", () => ({ downloadText: vi.fn() }));
installJsdomDialogShim();

const TOKEN = "abcdef0123456789abcdef01";

function campaign(overrides: Record<string, unknown> = {}) {
  return {
    id: "c1",
    title: "Downtown listening",
    status: "active",
    share_token: TOKEN,
    public_description: "Tell us about downtown.",
    public_slug: null as string | null,
    allow_public_submissions: true,
    submissions_closed_at: null,
    demographics_enabled: false,
    ...overrides,
  };
}

/** Read a picture the way a phone does. */
function scan(rgba: ArrayLike<number>, size: number) {
  return jsQR(Uint8ClampedArray.from(rgba), size, size)?.data ?? null;
}

async function scanSvg(svg: string) {
  const { data, info } = await sharp(Buffer.from(svg)).resize(600, 600).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return scan(data, info.width);
}

/** A canvas that keeps its pixels: jsdom has none, and the PNG must scan too. */
function fakeCanvas() {
  const created: Array<{ width: number; pixels: Uint8ClampedArray }> = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const canvas = { width: this.width, pixels: new Uint8ClampedArray(this.width * this.height * 4) };
    created.push(canvas);
    const context = {
      fillStyle: "",
      fillRect(x: number, y: number, width: number, height: number) {
        const shade = context.fillStyle === "#fff" ? 255 : 0;
        for (let row = y; row < y + height; row += 1) {
          for (let column = x; column < x + width; column += 1) {
            canvas.pixels.set([shade, shade, shade, 255], (row * canvas.width + column) * 4);
          }
        }
      },
    };
    return context as unknown as CanvasRenderingContext2D;
  } as never);
  return created;
}

async function openCode() {
  fireEvent.click(screen.getByRole("button", { name: "QR code" }));
  await screen.findByRole("img", { name: /^QR code for / });
}

beforeEach(() => vi.mocked(downloadText).mockClear());
afterEach(() => vi.restoreAllMocks());

describe("the campaign QR code", () => {
  it("scans to the saved easy link name, in the chosen language", async () => {
    render(<EngagementPublicLinkCompact campaign={campaign()} publicSlug="oak-street" canManage />);
    await openCode();
    expect(screen.getByText(/Changing the easy link name breaks printed codes/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Download SVG" }));
    fireEvent.change(screen.getByLabelText("Page language"), { target: { value: "es" } });
    fireEvent.click(screen.getByRole("button", { name: "Download SVG" }));

    const [plain, spanish] = vi.mocked(downloadText).mock.calls;
    expect(plain[1]).toBe("qr-code-oak-street.svg");
    expect(await scanSvg(plain[0] as string)).toBe(`${window.location.origin}/engage/oak-street`);
    expect(spanish[1]).toBe("qr-code-oak-street-es.svg");
    expect(await scanSvg(spanish[0] as string)).toBe(`${window.location.origin}/engage/oak-street?lang=es`);
    expect(screen.getByRole("link", { name: `${window.location.origin}/engage/oak-street?lang=es` })).toBeInTheDocument();
  });

  it("uses the share link when no name is saved, and never a name still being typed", async () => {
    render(<EngagementShareControls campaign={campaign()} />);
    fireEvent.change(screen.getByLabelText(/easy link name/i), { target: { value: "not-saved-yet" } });
    await openCode();
    fireEvent.click(screen.getByRole("button", { name: "Download SVG" }));
    expect(await scanSvg(vi.mocked(downloadText).mock.calls[0][0] as string)).toBe(
      `${window.location.origin}/engage/${TOKEN}`
    );
    expect(screen.getByText(/Regenerating the link breaks printed codes/)).toBeInTheDocument();
  });

  it("saves a print-size PNG that scans, and says so when it cannot", async () => {
    const canvases = fakeCanvas();
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob");
    toBlob.mockImplementation((done) => done(new Blob(["png"])));
    render(<EngagementPublicLinkCompact campaign={campaign()} publicSlug="oak-street" canManage />);
    await openCode();

    fireEvent.click(screen.getByRole("button", { name: "Download PNG" }));
    await waitFor(() => expect(downloadText).toHaveBeenCalledWith(expect.any(Blob), "qr-code-oak-street.png", "image/png"));
    expect(canvases[0].width).toBeGreaterThanOrEqual(1200);
    expect(scan(canvases[0].pixels, canvases[0].width)).toBe(`${window.location.origin}/engage/oak-street`);

    vi.mocked(downloadText).mockClear();
    toBlob.mockImplementation((done) => done(null));
    fireEvent.click(screen.getByRole("button", { name: "Download PNG" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Download the SVG instead");
    expect(downloadText).not.toHaveBeenCalled();
  });

  it("keeps the four blank squares scanners need on every side", () => {
    const modules = qrCodeModules("https://plans.example.gov/engage/oak-street");
    const size = modules.length;
    modules.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (Math.min(x, y, size - 1 - x, size - 1 - y) < 4) expect(dark).toBe(false);
      })
    );
    expect(modules[4][4]).toBe(true);
  });

  it.each([["draft"], ["closed"], ["archived"]])("offers no code while the campaign is %s", (status) => {
    render(
      <>
        <EngagementPublicLinkCompact campaign={campaign({ status })} publicSlug="oak-street" canManage />
        <EngagementShareControls campaign={campaign({ status, public_slug: "oak-street" })} />
      </>
    );
    expect(screen.queryByRole("button", { name: "QR code" })).toBeNull();
  });
});

import { APPEARANCE_SCRIPT, DEFAULT_CORNERS } from "@/lib/theme/appearance";
import { DEFAULT_PALETTE, PALETTES, type PaletteId } from "@/lib/theme/palettes";

/**
 * The page an emailed link opens, drawn to match the sign-in pages around it.
 *
 * It is a plain document from a route handler and not an app page, because an
 * app page writes its own address, the one-time token included, into the HTML
 * it sends. So it cannot use the app's stylesheet, whose address is known only
 * to the build, and carries its own copy of the few colours it needs.
 * `auth-link-page.test.ts` fails when a copy differs from globals.css.
 */

type Seeds = { bg: string; panel: string; ink: string; line: string; accent: string; hover: string; focus: string };

export const LINK_PAGE_SEEDS: Record<PaletteId, { light: Seeds; dark: Seeds }> = {
  cartographic: {
    light: { bg: "#f4f1ec", panel: "#ffffff", ink: "#1a1a1a", line: "rgba(0, 0, 0, 0.1)", accent: "#c03f1c", hover: "#154940", focus: "#1f6b5e" },
    dark: { bg: "#111618", panel: "#1c2225", ink: "#f0ede6", line: "rgba(255, 255, 255, 0.1)", accent: "#ff7a58", hover: "#a8d9b8", focus: "#6dc6b5" },
  },
  slate: {
    light: { bg: "#f5f6f7", panel: "#ffffff", ink: "#16191c", line: "rgba(0, 0, 0, 0.1)", accent: "#475569", hover: "#1e293b", focus: "#334155" },
    dark: { bg: "#121417", panel: "#1e2227", ink: "#eceff2", line: "rgba(255, 255, 255, 0.1)", accent: "#94a3b8", hover: "#e2e8f0", focus: "#cbd5e1" },
  },
  harbor: {
    light: { bg: "#f2f5f8", panel: "#ffffff", ink: "#101a24", line: "rgba(12, 32, 52, 0.12)", accent: "#1d4ed8", hover: "#0b4a5c", focus: "#0e7490" },
    dark: { bg: "#0f1520", panel: "#1a2130", ink: "#e9eef5", line: "rgba(190, 214, 240, 0.12)", accent: "#8ab0f9", hover: "#a5f3fc", focus: "#67e8f9" },
  },
  meadow: {
    light: { bg: "#f3f6f1", panel: "#ffffff", ink: "#141a12", line: "rgba(20, 40, 20, 0.12)", accent: "#15803d", hover: "#14532d", focus: "#4d7c0f" },
    dark: { bg: "#101613", panel: "#1a231d", ink: "#eaf1e9", line: "rgba(200, 230, 200, 0.12)", accent: "#86efac", hover: "#bbf7d0", focus: "#bef264" },
  },
  plum: {
    light: { bg: "#f6f3f7", panel: "#ffffff", ink: "#190f1d", line: "rgba(40, 20, 50, 0.12)", accent: "#7e22ce", hover: "#581c87", focus: "#a21caf" },
    dark: { bg: "#15111a", panel: "#201a26", ink: "#f0eaf4", line: "rgba(226, 210, 240, 0.12)", accent: "#d8b4fe", hover: "#e9d5ff", focus: "#f0abfc" },
  },
  signal: {
    light: { bg: "#ededed", panel: "#ededed", ink: "#000000", line: "rgba(0, 0, 0, 0.24)", accent: "#000000", hover: "#000000", focus: "#000000" },
    dark: { bg: "#000000", panel: "#303030", ink: "#ededed", line: "rgba(237, 237, 237, 0.3)", accent: "#ffdf00", hover: "#ffdf00", focus: "#ededed" },
  },
};

const seedRule = (selector: string, seeds: Seeds) =>
  `${selector}{${Object.entries(seeds)
    .map(([name, value]) => `--${name}:${value}`)
    .join(";")}}`;

const STYLE = [
  ...PALETTES.flatMap(({ id }) => [
    seedRule(`[data-palette="${id}"]`, LINK_PAGE_SEEDS[id].light),
    seedRule(`.dark[data-palette="${id}"]`, LINK_PAGE_SEEDS[id].dark),
  ]),
  `:root{--round:1;--on-accent:#ffffff;color-scheme:light}`,
  `:root.dark{--on-accent:#1a1a1a;color-scheme:dark}`,
  `:root[data-corners="square"]{--round:0}`,
  `*{box-sizing:border-box}`,
  `body{margin:0;min-height:100vh;background:var(--bg);color:var(--ink);font-family:"Public Sans",system-ui,sans-serif;font-size:1rem;line-height:1.58}`,
  `a{color:inherit;font-weight:600;text-underline-offset:4px}`,
  `.top{border-bottom:1px solid var(--line)}`,
  `.top>div{display:flex;align-items:center;justify-content:space-between;gap:.75rem;max-width:72rem;margin:0 auto;padding:1rem}`,
  `.top a{text-decoration:none;font-size:.875rem}`,
  `.top a:hover{text-decoration:underline}`,
  `.top svg{display:block}`,
  `.contact{padding:.5rem 0}`,
  `main{max-width:36rem;margin:0 auto;padding:1.5rem 1rem}`,
  `.card{border:1px solid var(--line);border-radius:calc(1.125rem*var(--round));background:var(--panel);box-shadow:0 1px 3px rgba(0,0,0,.1),0 1px 2px -1px rgba(0,0,0,.1)}`,
  `h1{margin:0;padding:1.25rem 1.5rem;border-bottom:1px solid color-mix(in srgb,var(--line) 60%,transparent);font-family:"Space Grotesk","Public Sans",system-ui,sans-serif;font-size:1.5rem;font-weight:600;line-height:1.33;letter-spacing:-.025em}`,
  `.body{padding:1.25rem 1.5rem}`,
  `.body p{margin:1.25rem 0 0;font-size:.875rem;line-height:1.6}`,
  `button{width:100%;min-height:2.75rem;padding:.5rem 1rem;border:1px solid color-mix(in srgb,var(--accent) 12%,transparent);border-radius:0;background:var(--accent);color:var(--on-accent);font:inherit;font-size:.875rem;font-weight:600;cursor:pointer;transition:background-color .2s}`,
  `button:hover{background:var(--hover)}`,
  `button:disabled{opacity:.5;cursor:default}`,
  `:focus-visible{outline:3px solid var(--focus);outline-offset:2px}`,
  `@media(min-width:640px){.top>div{padding:1rem 2rem}main{padding:3rem 1.5rem}h1{padding:1.25rem 1.75rem;font-size:1.875rem;line-height:1.2}.body{padding:1.25rem 1.75rem}}`,
].join("\n");

/**
 * OpenPlanWordmark as a picture. The word is the outline of "OpenPlan" in Space
 * Grotesk Bold at 24px with the header's letter spacing, because this page
 * cannot load the font.
 */
const WORDMARK = `<svg role="img" aria-label="OpenPlan" width="151" height="36" viewBox="0 0 151 36"><g transform="scale(.5625)"><rect width="64" height="64" rx="14" fill="#111618"/><circle cx="32" cy="32" r="17" fill="none" stroke="#ff7a58" stroke-width="8"/><circle cx="32" cy="32" r="5.5" fill="#6dc6b5"/></g><path fill="currentColor" d="M54.11 26.64Q50.94 26.64 49.07 24.9Q47.2 23.16 47.2 19.92V15.89Q47.2 12.65 49.07 10.91Q50.94 9.17 54.11 9.17Q57.28 9.17 59.15 10.91Q61.02 12.65 61.02 15.89V19.92Q61.02 23.16 59.15 24.9Q57.28 26.64 54.11 26.64ZM54.11 23.81Q55.89 23.81 56.87 22.78Q57.86 21.74 57.86 20.02V15.79Q57.86 14.06 56.87 13.03Q55.89 12 54.11 12Q52.36 12 51.36 13.03Q50.37 14.06 50.37 15.79V20.02Q50.37 21.74 51.36 22.78Q52.36 23.81 54.11 23.81ZM63.3 31.1V14.4H66.28V15.84H66.71Q67.12 15.14 67.98 14.6Q68.85 14.06 70.46 14.06Q71.9 14.06 73.12 14.77Q74.34 15.48 75.09 16.85Q75.83 18.22 75.83 20.16V20.54Q75.83 22.49 75.09 23.86Q74.34 25.22 73.12 25.93Q71.9 26.64 70.46 26.64Q69.38 26.64 68.64 26.39Q67.91 26.14 67.47 25.74Q67.02 25.34 66.76 24.94H66.33V31.1ZM69.54 24Q70.96 24 71.88 23.1Q72.81 22.2 72.81 20.47V20.23Q72.81 18.5 71.87 17.6Q70.94 16.7 69.54 16.7Q68.15 16.7 67.22 17.6Q66.28 18.5 66.28 20.23V20.47Q66.28 22.2 67.22 23.1Q68.15 24 69.54 24ZM83.44 26.64Q81.66 26.64 80.31 25.88Q78.95 25.13 78.2 23.75Q77.44 22.37 77.44 20.5V20.21Q77.44 18.34 78.18 16.96Q78.93 15.58 80.27 14.82Q81.62 14.06 83.39 14.06Q85.14 14.06 86.44 14.84Q87.74 15.62 88.46 17Q89.18 18.38 89.18 20.21V21.24H80.51Q80.56 22.46 81.42 23.23Q82.29 24 83.54 24Q84.81 24 85.41 23.45Q86.01 22.9 86.32 22.22L88.79 23.52Q88.46 24.14 87.82 24.88Q87.18 25.61 86.13 26.12Q85.07 26.64 83.44 26.64ZM80.54 18.98H86.1Q86.01 17.95 85.28 17.33Q84.54 16.7 83.37 16.7Q82.14 16.7 81.42 17.33Q80.7 17.95 80.54 18.98ZM91.26 26.3V14.4H94.24V15.96H94.67Q94.96 15.34 95.75 14.77Q96.54 14.21 98.15 14.21Q99.54 14.21 100.59 14.84Q101.63 15.48 102.21 16.6Q102.78 17.71 102.78 19.2V26.3H99.76V19.44Q99.76 18.1 99.1 17.42Q98.44 16.75 97.22 16.75Q95.82 16.75 95.06 17.68Q94.29 18.6 94.29 20.26V26.3ZM105.35 26.3V9.5H112.26Q113.85 9.5 115.06 10.14Q116.27 10.78 116.96 11.93Q117.64 13.08 117.64 14.66V15Q117.64 16.56 116.93 17.72Q116.22 18.89 115.01 19.52Q113.8 20.16 112.26 20.16H108.52V26.3ZM108.52 17.28H111.95Q113.08 17.28 113.78 16.66Q114.47 16.03 114.47 14.95V14.71Q114.47 13.63 113.78 13.01Q113.08 12.38 111.95 12.38H108.52ZM119.34 26.3V9.5H122.37V26.3ZM128.82 26.64Q127.55 26.64 126.54 26.2Q125.54 25.75 124.95 24.9Q124.36 24.05 124.36 22.82Q124.36 21.6 124.95 20.77Q125.54 19.94 126.58 19.52Q127.62 19.1 128.97 19.1H132.23V18.43Q132.23 17.59 131.7 17.05Q131.18 16.51 130.02 16.51Q128.9 16.51 128.34 17.03Q127.79 17.54 127.62 18.36L124.84 17.42Q125.13 16.51 125.76 15.76Q126.4 15 127.47 14.53Q128.54 14.06 130.07 14.06Q132.42 14.06 133.79 15.24Q135.16 16.42 135.16 18.65V23.09Q135.16 23.81 135.83 23.81H136.79V26.3H134.78Q133.89 26.3 133.31 25.87Q132.74 25.44 132.74 24.72V24.7H132.28Q132.18 24.98 131.85 25.45Q131.51 25.92 130.79 26.28Q130.07 26.64 128.82 26.64ZM129.35 24.19Q130.62 24.19 131.43 23.48Q132.23 22.78 132.23 21.6V21.36H129.18Q128.34 21.36 127.86 21.72Q127.38 22.08 127.38 22.73Q127.38 23.38 127.89 23.78Q128.39 24.19 129.35 24.19ZM138.4 26.3V14.4H141.38V15.96H141.81Q142.1 15.34 142.89 14.77Q143.68 14.21 145.29 14.21Q146.68 14.21 147.72 14.84Q148.77 15.48 149.34 16.6Q149.92 17.71 149.92 19.2V26.3H146.9V19.44Q146.9 18.1 146.24 17.42Q145.58 16.75 144.35 16.75Q142.96 16.75 142.19 17.68Q141.42 18.6 141.42 20.26V26.3Z"/></svg>`;

/**
 * For a person who is already signed in, and for Back after the link was used.
 * It goes below the button: the session may be another account's, and the
 * emailed link's own step comes first.
 */
const SIGNED_IN: Record<"dashboard" | "password", string> = {
  dashboard: `<p>You are already signed in. <a href="/dashboard" rel="noreferrer">Go to your dashboard</a></p>`,
  password: `<p>You are already signed in. <a href="/reset-password" rel="noreferrer">Set a new password</a> or <a href="/dashboard" rel="noreferrer">go to your dashboard</a>.</p>`,
};

/**
 * Every value here is one of this file's own or the caller's fixed words.
 * Nothing from the link may be passed in: the form has no action, so the
 * browser posts to the address it is on. The links send no referrer, which would
 * carry that address and its token.
 */
export function authLinkPageHtml({
  title,
  button,
  signedIn,
}: {
  title: string;
  button: string;
  signedIn: keyof typeof SIGNED_IN | null;
}): string {
  return `<!doctype html>
<html lang="en" data-palette="${DEFAULT_PALETTE}" data-corners="${DEFAULT_CORNERS}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} · OpenPlan</title>
<script>${APPEARANCE_SCRIPT}</script>
<style>
${STYLE}
</style>
</head>
<body onpageshow="if (event.persisted) location.reload()">
<header class="top"><div><a href="/" rel="noreferrer">${WORDMARK}</a><a class="contact" href="/contact" rel="noreferrer">Contact</a></div></header>
<main>
<section class="card">
<h1>${title}</h1>
<div class="body">
<form method="post" onsubmit="const b = this.querySelector('button'); b.disabled = true; b.textContent = 'One moment…'">
<button type="submit">${button}</button>
</form>
${signedIn ? SIGNED_IN[signedIn] : ""}
</div>
</section>
</main>
</body>
</html>`;
}

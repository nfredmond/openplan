import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `next build` checks each page and layout against its generated prop types and
 * refuses `function Page({ searchParams }: {...} = {})`: the default makes the
 * whole argument optional. `tsc --noEmit` does not run that check, so the
 * mistake used to surface only in a production build.
 */
const APP = path.join(process.cwd(), "src/app");
const defaultsItsProps = (source: string) =>
  /export default (?:async )?function \w*\s*\((?:[^()]|\([^()]*\))*=\s*\{\s*\}\s*,?\s*\)\s*(?::[^{]+)?\{/.test(source);

describe("a page may not default its props", () => {
  it("catches a default on the props argument and allows one inside it", () => {
    expect(defaultsItsProps("export default async function Page({ searchParams }: {\n  searchParams?: Promise<Search>;\n} = {}) {")).toBe(true);
    expect(defaultsItsProps("export default async function Page({ searchParams }: {\n  searchParams?: Promise<Search>;\n}) {")).toBe(false);
    expect(defaultsItsProps("export default function Page() {\n  const a = (b = {}) => b;\n}")).toBe(false);
  });

  it("finds none among the pages and layouts", () => {
    const files = readdirSync(APP, { recursive: true, encoding: "utf8" }).filter((file) => /(^|[\\/])(page|layout)\.tsx$/.test(file));
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((file) => defaultsItsProps(readFileSync(path.join(APP, file), "utf8")))).toEqual([]);
  });
});

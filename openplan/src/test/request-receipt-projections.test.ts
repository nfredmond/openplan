import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DRAWDOWN_INVOICE_COLUMNS } from "@/lib/invoicing/drawdown-ledger";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";

// Follow literal reads, local projections and their legacy fallbacks. Refuse
// unfamiliar dynamic builders until their projections can be checked too.
function missing(source: string) {
  const failures: string[] = [];
  const constants = new Map([...source.matchAll(/const\s+(\w+)\s*=\s*([\s\S]*?);/g)].map(m => [m[1], m[2]]));
  function check(value: string, depth = 0): boolean {
    if (depth > 5) return false;
    if (/^["'`]/.test(value)) {
      if (value.includes("REQUEST_RECEIPT_COLUMNS")) return true;
      if (value.includes("${columns}")) return check("columns", depth + 1);
      if (value.includes("${INVOICE_SELECT_LEGACY}")) return check("INVOICE_SELECT_LEGACY", depth + 1);
      return !/\b(amount|net_amount|retention_amount)\b|\*|\$\{/.test(value);
    }
    const name = value.split(".")[0];
    if (name === "DRAWDOWN_INVOICE_COLUMNS") return DRAWDOWN_INVOICE_COLUMNS.includes(REQUEST_RECEIPT_COLUMNS);
    if (name === "columns") {
      const calls = [...source.matchAll(/(?:readInvoices|selectAwardInvoices|selectProjectInvoices|guardedUpdate)\((\w+)/g)];
      return calls.length > 0 && calls.every(call => check(call[1], depth + 1));
    }
    const declaration = constants.get(name);
    return Boolean(declaration && check(declaration, depth + 1));
  }
  for (const match of source.matchAll(/(?:\.from\(\s*["']billing_invoice_records["']\s*\)[^;]*?\.select\(\s*|table:\s*["']billing_invoice_records["'],\s*select:\s*)(["'`][^"'`]*["'`]|\w+)/g)) {
    if (!check(match[1])) failures.push(match[1]);
  }
  return failures;
}

it("detects an invoice amount without deposits but permits a date-only read", () => {
  expect(missing('db.from("billing_invoice_records").select("id, due_date")')).toEqual([]);
  expect(missing('db.from("billing_invoice_records").select("id, amount")')).toHaveLength(1);
  expect(missing('const cols = "status, amount"; db.from("billing_invoice_records").select(cols)')).toEqual(["cols"]);
});

it("includes the deposit ledger in every reimbursement money read", () => {
  const failures: string[] = [];
  for (const folder of ["app", "components", "lib"]) {
    const root = join("src", folder);
    for (const file of readdirSync(root, { recursive: true })) {
      if (!/\.tsx?$/.test(String(file))) continue;
      const source = readFileSync(join(root, String(file)), "utf8");
      if (!source.includes("billing_invoice_records")) continue;
      for (const projection of missing(source)) failures.push(`${file} · ${projection}`);
    }
  }
  expect(REQUEST_RECEIPT_COLUMNS).toBe("request_receipts:request_receipt_history");
  expect(failures).toEqual([]);
}, 30000);

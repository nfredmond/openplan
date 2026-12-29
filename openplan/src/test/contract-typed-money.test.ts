import { expect, it } from "vitest";
import { contractCommandSchema } from "@/lib/invoicing/contracts/schema";
import { contractCommandName } from "@/lib/invoicing/contracts/command-name";
import { refusedForm } from "@/lib/programs/work-program/refusals";
import { decimal } from "@/lib/programs/work-program/reporting";

it("reads grouped figures exactly on save and retry", () => {
 const id=crypto.randomUUID();
 const terms={kind:"master_terms" as const,requestId:id,termsId:id,expectedVersion:0,currency:"USD",ceiling:"$9,500.25",startsOn:"2026-01-01",endsOn:"2026-12-31",terms:"Agreement",sourceDocumentId:id};
 expect(contractCommandName(terms)).toContain("$9,500.25");
 expect(contractCommandSchema.parse(terms)).toEqual({...terms,ceiling:"9500.25"});
 expect(decimal.parse(" 7,000.00 ")).toBe("7000.00");
 expect(decimal.parse("999999999999.99")).toBe("999999999999.99");
 for(const bad of ["1,2","-5","1e3","1000000000000","0.000"])expect(decimal.safeParse(bad).success).toBe(false);
 const refused=contractCommandSchema.safeParse({...terms,ceiling:"1.234"});
 expect(refusedForm(refused.error!.issues).error).toBe("Shared limit: Use at most two decimals.");
});

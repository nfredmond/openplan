import { describe, expect, it } from "vitest";
import {
  POSTGREST_NO_ROWS_MATCHED,
  unconfirmedInsertResponse,
  isNoRowsMatchedError,
  isWriteFailure,
  noRowsMatchedBody,
  noRowsMatchedResponse,
  noRowsMatchedStatus,
  writeMatchedNoRows,
  saveFailedResponse,
  saveFailureDetails,
} from "@/lib/http/write-outcome";

/**
 * The two shapes PostgREST uses for "your write matched no rows" are what this
 * module exists to collapse, so every test below is written from the shape
 * rather than from the helper: `.single()` reports it in `error`, and
 * `.maybeSingle()` reports the SAME outcome in `data`. A helper that agreed with
 * one and not the other would leave half the defect in place.
 */

const NO_ROWS_ERROR = {
  code: POSTGREST_NO_ROWS_MATCHED,
  message: "JSON object requested, multiple (or no) rows returned",
  details: "The result contains 0 rows",
};

const REAL_FAILURE = {
  code: "42P01",
  message: 'relation "project_widgets" does not exist',
  details: null,
};

describe("recognising a write that changed nothing", () => {
  it("reads PGRST116 as zero rows, not as a failure", () => {
    expect(isNoRowsMatchedError(NO_ROWS_ERROR)).toBe(true);
    expect(isWriteFailure(NO_ROWS_ERROR)).toBe(false);
  });

  it.each([undefined, null, "The result contains 2 rows", "The result contains 10 rows"])(
    "does not classify unknown or multiple cardinality as zero: %s", (details) => {
      const error = { code: POSTGREST_NO_ROWS_MATCHED, details };
      expect(isNoRowsMatchedError(error)).toBe(false);
      expect(isWriteFailure(error)).toBe(true);
      expect(writeMatchedNoRows({ data: null, error })).toBe(false);
    }
  );

  it("reads any other error as a real failure", () => {
    expect(isNoRowsMatchedError(REAL_FAILURE)).toBe(false);
    expect(isWriteFailure(REAL_FAILURE)).toBe(true);
  });

  it("treats a null error as no failure at all", () => {
    expect(isNoRowsMatchedError(null)).toBe(false);
    expect(isWriteFailure(null)).toBe(false);
  });

  it("does not match the rest of the PGRST1xx family", () => {
    // PGRST100 is a malformed query string and PGRST301 is a bad JWT. Matching
    // by prefix would answer 404 to both.
    expect(isNoRowsMatchedError({ code: "PGRST100" })).toBe(false);
    expect(isNoRowsMatchedError({ code: "PGRST301" })).toBe(false);
    expect(isNoRowsMatchedError({ code: "PGRST1160" })).toBe(false);
  });

  it("sees zero rows through single(), which reports it in the error", () => {
    expect(writeMatchedNoRows({ data: null, error: NO_ROWS_ERROR })).toBe(true);
  });

  it("sees the same zero rows through maybeSingle(), which reports it in the data", () => {
    expect(writeMatchedNoRows({ data: null, error: null })).toBe(true);
    expect(writeMatchedNoRows({ data: undefined, error: null })).toBe(true);
  });

  it("does not call a real failure zero rows", () => {
    // A route that took this branch would answer 404 for a missing table.
    expect(writeMatchedNoRows({ data: null, error: REAL_FAILURE })).toBe(false);
  });

  it("does not call a successful write zero rows", () => {
    expect(writeMatchedNoRows({ data: { id: "row-1" }, error: null })).toBe(false);
  });

  it("does not mistake a falsy row for a missing one", () => {
    // `!data` would. A count aggregate legitimately returns 0, and an empty
    // array is a row set, not the absence of one.
    expect(writeMatchedNoRows<unknown>({ data: 0, error: null })).toBe(false);
    expect(writeMatchedNoRows<unknown>({ data: "", error: null })).toBe(false);
    expect(writeMatchedNoRows<unknown>({ data: [], error: null })).toBe(false);
    expect(writeMatchedNoRows<unknown>({ data: false, error: null })).toBe(false);
  });
});

describe("answering a write that changed nothing", () => {
  it("answers 404 when the route never verified the target", () => {
    expect(noRowsMatchedStatus({ subject: "invoice", targetWasVerified: false })).toBe(404);
  });

  it("answers 500 when the route did verify the target", () => {
    // The application believed the write was allowed and the database refused
    // it. That is this deployment's defect, not the caller's mistake.
    expect(noRowsMatchedStatus({ subject: "invoice", targetWasVerified: true })).toBe(500);
  });

  it("never answers 403, because that would confirm the row exists", () => {
    // Enumeration: a 403 for rows in other workspaces and a 404 for rows that
    // do not exist tells a stranger which ids are real.
    for (const targetWasVerified of [true, false]) {
      expect(noRowsMatchedStatus({ subject: "project", targetWasVerified })).not.toBe(403);
    }
  });

  it("tells an unverified caller to go looking for the record", () => {
    const body = noRowsMatchedBody({ subject: "spend entry", targetWasVerified: false });
    expect(body.error).toBe("No such spend entry");
    expect(body.details).toContain("spend entry");
    expect(body.details).toMatch(/may not exist/i);
    // It must not claim the record is absent — it may simply be someone else's.
    expect(body.details).toMatch(/workspace you are not a member of/i);
  });

  it("tells a planner nothing was saved, in plain words, when the target was verified", () => {
    const body = noRowsMatchedBody({ subject: "RTP link", targetWasVerified: true });
    expect(body.error).toMatch(/not saved/i);
    expect(body.details).toMatch(/not be allowed to make this change/i);
    expect(body.details).toMatch(/nothing was saved/i);
    expect(body.details).not.toMatch(/row-level|policy|database/i);
  });

  it("carries the status onto the response it builds", async () => {
    const missing = noRowsMatchedResponse({ subject: "model", targetWasVerified: false });
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toMatchObject({ error: "No such model" });

    const refused = noRowsMatchedResponse({ subject: "model", targetWasVerified: true });
    expect(refused.status).toBe(500);
  });
});

describe("an insert without a confirmed result", () => {
  it("does not claim creation or instruct a blind retry", async () => {
    const response = unconfirmedInsertResponse({ subject: "narrative draft" });
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).not.toHaveProperty("created");
    expect(body).not.toHaveProperty("record");
    expect(body.error).toBe("Could not confirm creation of the narrative draft");
    expect(body.details).toMatch(/Check the saved state before retrying/);
  });
});

describe("saying why a save failed", () => {
  it("never repeats the database's own text", () => {
    const raw = [
      { code: "42501", message: 'new row violates row-level security policy for table "invoicing_clients"', says: /owner or admin/ },
      { code: "23505", message: 'duplicate key value violates unique constraint "clients_name_key"', says: /already exists/ },
      { code: "23503", message: 'insert violates foreign key constraint "clients_workspace_id_fkey"', says: /was removed/ },
      { code: "23514", message: 'new row for relation "invoicing_clients" violates check constraint "clients_kind_check"', says: /not allowed/ },
      { code: "22P02", message: 'invalid input syntax for type uuid: "x"', says: /not allowed/ },
      { code: "57014", message: "canceling statement due to statement timeout", says: /Try again/ },
    ];
    for (const { says, ...error } of raw) {
      const details = saveFailureDetails(error);
      expect(details, error.code).toMatch(/^Nothing was saved\./);
      expect(details, error.code).toMatch(says);
      expect(details, error.code).not.toMatch(/violates|constraint|relation|policy|uuid|canceling/);
    }
  });

  it("offers a retry only when the same save could go through", () => {
    expect(saveFailureDetails({ code: "40001", message: "could not serialize access" })).toBe("Nothing was saved. Try again.");
    expect(saveFailureDetails({ code: "P0001", message: "Managed model KPI requires an attempt command" })).toBe("Nothing was saved.");
  });

  it("does not claim nothing was saved when the answer never came back", () => {
    for (const error of [null, { message: "TypeError: fetch failed" }, { code: "PGRST116", message: "x" }, { code: "08006", message: "x" }]) {
      expect(saveFailureDetails(error)).toMatch(/could not confirm/i);
    }
  });

  it("keeps a sentence OpenPlan's own trigger wrote", () => {
    const message = "A reimbursement request is created as a draft";
    expect(saveFailureDetails({ code: "23514", message })).toBe(message);
  });

  it("answers a closed period or contract as a conflict that says what to do", async () => {
    const closed = saveFailedResponse({ code: "PT409", message: "This accounting period is closed. Record authorized reopening" }, "Failed");
    expect(closed.status).toBe(409);
    await expect(closed.json()).resolves.toEqual({ error: "This entry is in a closed accounting period. Reopen the period to change it." });
    const other = saveFailedResponse({ code: "23505", message: "raw" }, "Failed to create client");
    expect(other.status).toBe(500);
    await expect(other.json()).resolves.toEqual({ error: "Failed to create client", details: expect.stringMatching(/already exists/) });
  });
});

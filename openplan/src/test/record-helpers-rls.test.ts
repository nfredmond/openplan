import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { LIVE_RLS } from "./local-supabase-env";

/**
 * The checks every add-only record shares (20261230000100): who may save, what
 * counts as an amount, and what counts as a day. Nobody can call them directly,
 * so they are read as the database owner. Everything rolls back.
 */
const live = LIVE_RLS ? describe : describe.skip;

const NOT_FOUND = "PT404 Record not found";
const AMOUNT = "22023 Enter an amount with at most two decimal places and no commas";
const ids = { owner: randomUUID(), admin: randomUUID(), member: randomUUID(), viewer: randomUUID(), stranger: randomUUID(), workspace: randomUUID() };
const literal = (value: string | null) => (value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`);

live("the checks every add-only record shares", () => {
  let container: string;
  beforeAll(() => {
    container = resolveLocalDbContainer();
  });

  /** One answer per call: the value, or the code and message it was refused with. */
  function answers(calls: string[], timeZone: string | null = null): string[] {
    const input = `BEGIN;
      INSERT INTO auth.users(id,email) SELECT id::uuid, id||'@example.test'
        FROM unnest(ARRAY['${ids.owner}','${ids.admin}','${ids.member}','${ids.viewer}','${ids.stranger}']) id;
      INSERT INTO public.workspaces(id,name,slug,time_zone) VALUES('${ids.workspace}','Synthetic records','${ids.workspace}',${literal(timeZone)});
      INSERT INTO public.workspace_members(workspace_id,user_id,role)
        VALUES('${ids.workspace}','${ids.owner}','owner'),('${ids.workspace}','${ids.admin}','admin'),
              ('${ids.workspace}','${ids.member}','member'),('${ids.workspace}','${ids.viewer}','viewer');
      CREATE FUNCTION pg_temp.answer(person text, call text) RETURNS text LANGUAGE plpgsql AS $$
        DECLARE value text;
        BEGIN
          PERFORM set_config('request.jwt.claims', CASE WHEN person IS NULL THEN '' ELSE json_build_object('sub',person)::text END, true);
          EXECUTE 'SELECT ('||call||')::text' INTO value;
          RETURN 'saved '||coalesce(value,'nothing');
        EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE||' '||SQLERRM;
        END $$;
      ${calls.map((call) => `SELECT 'answer '||pg_temp.answer(${call});`).join("\n")}
      ROLLBACK;`;
    const output = execFileSync(
      "docker",
      ["exec", "-i", container, "psql", "-X", "-q", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"],
      { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
    );
    return output.split(/\r?\n/).filter((line) => line.startsWith("answer ")).map((line) => line.slice(7));
  }

  const writer = (person: string | null, finance: string, workspace = ids.workspace) =>
    `${literal(person)}, $q$public.record_writer('${workspace}',${finance})$q$`;

  it("lets owners and admins save money records, and members the rest", () => {
    const saved = expect.stringMatching(/^saved \d{4}-\d{2}-\d{2}$/);
    expect(
      answers([
        writer(ids.owner, "true"),
        writer(ids.admin, "true"),
        writer(ids.member, "true"),
        writer(ids.member, "false"),
        writer(ids.viewer, "false"),
        writer(ids.stranger, "false"),
        writer(null, "false"),
        writer(ids.owner, "false", randomUUID()),
        // An unset flag must never open money records to a member.
        writer(ids.member, "NULL"),
      ])
    ).toEqual([saved, saved, NOT_FOUND, saved, NOT_FOUND, NOT_FOUND, NOT_FOUND, NOT_FOUND, NOT_FOUND]);
  });

  it("counts today where the workspace is, and any day already begun while its place is unknown", () => {
    // These two places are 25 hours apart, so they never share a date.
    const isToday = (zone: string) =>
      `${literal(ids.owner)}, $q$public.record_writer('${ids.workspace}',true) = (clock_timestamp() AT TIME ZONE '${zone}')::date$q$`;
    const first = isToday("Pacific/Kiritimati");
    const last = isToday("Pacific/Pago_Pago");
    expect(answers([first, last])).toEqual(["saved true", "saved false"]);
    expect(answers([first, last], "Pacific/Pago_Pago")).toEqual(["saved false", "saved true"]);
  });

  it("reads an amount exactly or refuses it", () => {
    const amount = (value: string | null) => `NULL, $q$public.record_money(${literal(value)})$q$`;
    expect(answers(["0", "1.5", "9999999999.99"].map(amount))).toEqual(["saved 0", "saved 1.5", "saved 9999999999.99"]);
    const refused = ["1,000", "-1", "1.234", "1e5", " 1", "1\n", "", "NaN", "10000000000", null];
    expect(answers(refused.map(amount))).toEqual(refused.map(() => AMOUNT));
  });

  it("takes only a real day that has already come", () => {
    const day = (value: string | null, today = "DATE '2026-12-29'") => `NULL, $q$public.record_day(${literal(value)},${today})$q$`;
    expect(
      answers([
        day("2026-12-29"),
        day("2024-02-29"),
        day("2026-12-30"),
        day("2026-02-29"),
        day("2026-13-01"),
        day("0000-01-01"),
        day("1899-12-31"),
        day("12/29/2026"),
        day("2026-12-29\n"),
        day(null),
        day("2026-12-29", "NULL"),
      ])
    ).toEqual([
      "saved 2026-12-29",
      "saved 2024-02-29",
      "22023 The date cannot be in the future",
      "22023 Enter a real calendar date",
      "22023 Enter a real calendar date",
      "22023 Enter a real calendar date",
      "22023 Check the year",
      "22023 Enter a date",
      "22023 Enter a date",
      "22023 Enter a date",
      "22023 The date cannot be in the future",
    ]);
  });

  it("cannot be called by anyone directly", () => {
    const roles = ["anon", "authenticated", "service_role"];
    const functions = ["record_writer(uuid,boolean)", "record_money(text)", "record_day(text,date)"];
    const calls = roles.flatMap((role) => functions.map((name) => `NULL, $q$has_function_privilege('${role}','public.${name}','EXECUTE')$q$`));
    expect(answers(calls)).toEqual(calls.map(() => "saved false"));
  });
});

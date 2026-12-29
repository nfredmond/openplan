import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { LIVE_RLS } from "./local-supabase-env";

/**
 * Finding crashes by place, as a signed-in member (20261229030000 and
 * 20261229030100). With 91,000 crashes the first versions read every crash for
 * every comment or tract, and the campaign page ran out of time.
 *
 * Speed is checked on the plan, not on a clock: the bounds of each place must be
 * index conditions. A PostGIS operator can never be one under row security.
 * Every case runs in one transaction that rolls back.
 */
const live = LIVE_RLS ? describe : describe.skip;

/** Pins and shapes where the bounds are easiest to get wrong. */
const PLACES = [
  { type: "Point", coordinates: [0, 0] },
  { type: "Point", coordinates: [-121.49, 38.58] },
  { type: "Point", coordinates: [-147.72, 64.84] },
  // Beside 180 degrees and beside a pole.
  { type: "Point", coordinates: [179.9995, 51.9] },
  { type: "Point", coordinates: [-180, -17] },
  { type: "Point", coordinates: [10, 89.6] },
  // Its middle is 11 km north of the straight line between its ends.
  { type: "LineString", coordinates: [[-100, 45], [-94, 45]] },
  // Runs west along the equator, through 180 degrees.
  { type: "LineString", coordinates: [[-100, 0], [100, 0]] },
  { type: "Polygon", coordinates: [[[-90, 30], [-89, 30], [-89, 31], [-90, 30]]] },
];

live("crashes near a place", () => {
  let container: string;
  beforeAll(() => {
    if (process.env.GITHUB_ACTIONS !== "true" && !isAbsolute(process.env.OPENPLAN_SUPABASE_WORKDIR ?? "")) {
      throw new Error("Crash place fixtures require an explicit absolute OPENPLAN_SUPABASE_WORKDIR for an isolated stack.");
    }
    container = resolveLocalDbContainer();
  });

  function run(body: string): string[] {
    const ids = { viewer: randomUUID(), workspace: randomUUID(), campaign: randomUUID(), ingest: randomUUID() };
    const sql = `BEGIN;
      SET LOCAL search_path = public, pg_catalog;
      INSERT INTO auth.users(id,email) VALUES('@viewer','@viewer@example.test');
      INSERT INTO workspaces(id,name,slug) VALUES('@workspace','Synthetic crash places','@workspace');
      INSERT INTO workspace_members(workspace_id,user_id,role) VALUES('@workspace','@viewer','viewer');
      INSERT INTO engagement_campaigns(id,workspace_id,title) VALUES('@campaign','@workspace','Synthetic crash places');
      INSERT INTO safety_crash_ingests(id,workspace_id,min_lon,min_lat,max_lon,max_lat,source_id,source_label,attribution,coverage_state,status)
        VALUES('@ingest','@workspace',-180,-90,180,90,'ccrs-ca','Synthetic','Synthetic','ccrs_ca_statewide','ready');
      -- The rows are what matters here, not the paths that write them.
      SET LOCAL session_replication_role = replica;
      INSERT INTO engagement_items(campaign_id,body,status,geometry)
        SELECT '@campaign','Synthetic','approved',value FROM jsonb_array_elements('${JSON.stringify(PLACES)}');
      -- Just inside and just outside each circle, all the way round, and spread along each side.
      INSERT INTO safety_crashes(workspace_id,ingest_id,source_id,external_id,collision_year,severity,latitude,longitude)
        SELECT '@workspace','@ingest','ccrs-ca',gen_random_uuid(),2024,'fatal',ST_Y(spot),ST_X(spot)
        FROM engagement_items i,
          LATERAL ST_SetSRID(ST_GeomFromGeoJSON(i.geometry::text),4326) shape,
          LATERAL ST_DumpPoints(ST_Segmentize((CASE GeometryType(shape) WHEN 'POLYGON' THEN ST_ExteriorRing(shape) ELSE shape END)::geography,40000)::geometry) p,
          unnest(ARRAY[0,0.999999,1.0001]) share, generate_series(0,330,30) bearing,
          LATERAL (SELECT ST_Project(p.geom::geography,1000*share,radians(bearing))::geometry AS spot) q
        WHERE i.campaign_id='@campaign';
      INSERT INTO safety_crashes(workspace_id,ingest_id,source_id,external_id,collision_year,severity,latitude,longitude)
        SELECT '@workspace','@ingest','ccrs-ca','spread-'||g,2024,'fatal',24+(g%50)*0.5,-120+(g/50)*0.5 FROM generate_series(0,4999) g;
      SET LOCAL session_replication_role = origin;
      ANALYZE safety_crashes;
      ${body}
      ROLLBACK;`.replace(/@(viewer|workspace|campaign|ingest)\b/g, (_, key: keyof typeof ids) => ids[key]);
    const output = execFileSync(
      "docker",
      ["exec", "-i", container, "psql", "-X", "-q", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"],
      { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
    );
    return output.split(/\r?\n/).filter(Boolean);
  }

  it("reads only the crashes between the bounds of each place", () => {
    // The function's own text, planned once for any arguments, as a function is.
    const plan = (name: string, args: string) => `
      SELECT format('PREPARE %I(%s) AS %s','${name}',
          (SELECT string_agg(t::regtype::text,',' ORDER BY n) FROM unnest(proargtypes::oid[]) WITH ORDINALITY a(t,n)),
          (SELECT string_agg(coalesce('$'||array_position(proargnames[1:pronargs],word[1]),word[1]),'' ORDER BY n)
             FROM regexp_matches(prosrc,'\\w+|\\W+','g') WITH ORDINALITY m(word,n)))
        FROM pg_proc WHERE oid='public.${name}'::regproc \\gexec
      EXPLAIN EXECUTE ${name}(${args});`;
    const lines = run(`
      SELECT set_config('request.jwt.claims',json_build_object('sub','@viewer','role','authenticated')::text,true);
      SET LOCAL ROLE authenticated;
      SET LOCAL plan_cache_mode = force_generic_plan;
      SET LOCAL enable_seqscan = off;
      ${plan("engagement_items_with_nearby_crashes", "'@workspace','@campaign',100,NULL,NULL")}
      ${plan("safety_ksi_tract_burden_for_ingests", "'@workspace',ARRAY['@ingest']::uuid[],-122,38,-119,40,NULL,ARRAY['fatal'],10")}
      ${plan("safety_ksi_tract_burden", "'@workspace',-122,38,-119,40,NULL,ARRAY['fatal'],10")}`);
    const bounded = lines.filter((line) =>
      ["south", "north", "west", "east"].every((side) => new RegExp(`Index Cond: .*\\.${side}\\b`).test(line))
    );
    expect(bounded, lines.join("\n")).toHaveLength(3);
  });

  it("finds every crash the distance test alone would find, at every radius", () => {
    const lines = run(`
      DO $$ DECLARE whole text := pg_get_functiondef('public.engagement_items_with_nearby_crashes'::regproc);
        exact text := regexp_replace(whole,'[^\\n]*sc\\.(latitude|longitude) BETWEEN[^\\n]*\\n','','g');
      BEGIN
        IF exact = whole THEN RAISE EXCEPTION 'The bounds were not found'; END IF;
        EXECUTE replace(exact,'public.engagement_items_with_nearby_crashes','pg_temp.exact');
      END $$;
      SELECT r, sum(n.crash_total), count(*) FILTER (WHERE n.crash_total > 0),
          count(*) FILTER (WHERE to_jsonb(n) IS DISTINCT FROM to_jsonb(e))
        FROM unnest(ARRAY[0,100,1000,50000]::float8[]) r,
          LATERAL engagement_items_with_nearby_crashes('@workspace','@campaign',r) n
          JOIN LATERAL pg_temp.exact('@workspace','@campaign',r) e USING (id)
        GROUP BY r ORDER BY r;`);
    const rows = lines.map((line) => line.split("|").map(Number));
    expect(rows.map(([radius]) => radius)).toEqual([0, 100, 1000, 50000]);
    for (const [, crashes, places, different] of rows) {
      expect(crashes).toBeGreaterThan(0);
      expect(places).toBe(PLACES.length);
      expect(different).toBe(0);
    }
  });
});

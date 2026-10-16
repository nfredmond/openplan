-- Temporary helpers inspect only explicitly supplied owned fixture calls.
CREATE FUNCTION pg_temp.assert_true(value boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN IF value IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'a0-assert:%',label USING ERRCODE='P0001'; END IF; END $$;
CREATE FUNCTION pg_temp.expect_state(statement text, expected text, label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE observed text;
BEGIN
  BEGIN EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS observed=RETURNED_SQLSTATE; END;
  IF observed IS DISTINCT FROM expected THEN RAISE EXCEPTION 'a0-expect-state:%:%',label,coalesce(observed,'accepted') USING ERRCODE='P0001'; END IF;
END $$;

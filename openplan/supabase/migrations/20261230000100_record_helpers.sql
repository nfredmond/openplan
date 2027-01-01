-- Shared checks for records that are only ever added to: submittal steps, report
-- deliveries, yearly observations, match contributions, request costs and receipts,
-- and local measure retention payments. Each save function calls these first.
-- Nobody can call them directly, so they add no way to read or write a record.

-- Checks the caller's role, holds it until the save commits, and returns today's
-- date where the workspace is. A person without the role gets the same answer as
-- for a record that does not exist.
CREATE FUNCTION public.record_writer(p_workspace uuid, p_finance boolean)
RETURNS date
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  zone text;
BEGIN
  PERFORM FROM public.workspace_members m
    WHERE m.workspace_id = p_workspace AND m.user_id = auth.uid()
      AND (m.role IN ('owner', 'admin') OR (p_finance IS FALSE AND m.role = 'member'))
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Record not found' USING ERRCODE = 'PT404';
  END IF;
  -- With no saved time zone, and a country that has several, the answer is UTC.
  -- Guam starts its day ten hours before that, so allow any day that has begun
  -- somewhere rather than refuse a true date.
  zone := public.reimbursement_workspace_zone(p_workspace);
  IF zone = 'UTC' AND EXISTS (SELECT FROM public.workspaces w WHERE w.id = p_workspace AND w.time_zone IS NULL) THEN
    zone := 'Etc/GMT-14';
  END IF;
  RETURN (clock_timestamp() AT TIME ZONE zone)::date;
END;
$$;

-- Money arrives as text and never passes through a float.
CREATE FUNCTION public.record_money(p text)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p IS NULL OR p !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' THEN
    RAISE EXCEPTION 'Enter an amount with at most two decimal places and no commas' USING ERRCODE = '22023';
  END IF;
  RETURN p::numeric;
END;
$$;

-- The day something happened: a real date, not later than today in the workspace.
CREATE FUNCTION public.record_day(p text, p_today date)
RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  d date;
BEGIN
  IF p IS NULL OR p !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'Enter a date' USING ERRCODE = '22023';
  END IF;
  BEGIN
    d := make_date(left(p, 4)::integer, substr(p, 6, 2)::integer, right(p, 2)::integer);
  EXCEPTION WHEN datetime_field_overflow THEN
    RAISE EXCEPTION 'Enter a real calendar date' USING ERRCODE = '22023';
  END;
  IF d < DATE '1900-01-01' THEN
    RAISE EXCEPTION 'Check the year' USING ERRCODE = '22023';
  END IF;
  IF p_today IS NULL OR d > p_today THEN
    RAISE EXCEPTION 'The date cannot be in the future' USING ERRCODE = '22023';
  END IF;
  RETURN d;
END;
$$;

REVOKE ALL ON FUNCTION public.record_writer(uuid, boolean), public.record_money(text), public.record_day(text, date)
  FROM PUBLIC, anon, authenticated, service_role;

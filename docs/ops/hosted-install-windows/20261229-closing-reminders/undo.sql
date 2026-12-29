-- Stops new application closing reminders and keeps every reminder stored so far.
-- The old key stays away: it cannot hold two kinds on one day.
CREATE OR REPLACE FUNCTION public.work_notification_kind_activation()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT false;
$$;

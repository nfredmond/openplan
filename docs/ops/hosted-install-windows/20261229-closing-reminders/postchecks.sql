DO $check$
DECLARE f regprocedure := 'public.work_notification_kind_activation()'::regprocedure;
BEGIN
  IF NOT public.work_notification_kind_activation() THEN RAISE EXCEPTION 'Application closing reminders are off'; END IF;
  IF to_regclass('public.ux_work_notifications_subject_recipient') IS NOT NULL
    OR NOT EXISTS (SELECT FROM pg_index WHERE indexrelid = to_regclass('public.ux_work_notifications_subject_recipient_kind')
      AND indrelid = 'public.work_notifications'::regclass AND indisunique AND indisvalid AND indisready)
  THEN RAISE EXCEPTION 'The reminder keys differ'; END IF;
  IF NOT has_function_privilege('service_role', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
    OR has_function_privilege('anon', f, 'EXECUTE')
  THEN RAISE EXCEPTION 'Permissions on % differ', f; END IF;
END
$check$;

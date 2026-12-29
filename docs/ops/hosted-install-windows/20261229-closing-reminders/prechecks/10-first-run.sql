-- Read only. Reminders the first daily check after installation would add, and
-- how many digest emails it could send. An upper bound: it counts a day either
-- side of the workspace's own calendar. Counts only.
WITH calls AS (
  SELECT o.workspace_id, o.created_by AS person, 'closing' AS kind, o.closes_at AS due
  FROM public.funding_opportunities o
  WHERE o.decision_state = 'pursue' AND o.opportunity_status NOT IN ('archived', 'awarded')
    AND NOT o.has_source_backed_issuance AND o.closes_at >= o.created_at
    AND NOT EXISTS (SELECT FROM public.funding_awards a WHERE a.funding_opportunity_id = o.id)
), award_dates AS (
  -- The old key kept one reminder when an award's two dates fall on one day.
  SELECT a.workspace_id, a.created_by, 'second award date', a.obligation_due_at
  FROM public.funding_awards a
  WHERE a.current_handoff_revision_id IS NULL
    AND (a.obligation_due_at AT TIME ZONE 'UTC')::date = (a.expenditure_deadline_at AT TIME ZONE 'UTC')::date
    AND a.spending_status <> 'fully_spent' AND a.obligated_on IS NULL
    AND (SELECT count(DISTINCT n.kind) FROM public.work_notifications n
      WHERE n.subject_table = 'funding_awards' AND n.subject_id = a.id AND n.recipient_user_id = a.created_by
        AND n.due_on = (a.obligation_due_at AT TIME ZONE 'UTC')::date) < 2
), due AS (
  SELECT d.*, COALESCE(p.email_digest_enabled, true) AS email
  FROM (SELECT * FROM calls UNION ALL SELECT * FROM award_dates) d
  JOIN public.workspace_members m ON m.workspace_id = d.workspace_id AND m.user_id = d.person
  LEFT JOIN public.workspace_reminder_preferences p ON p.workspace_id = d.workspace_id
  WHERE d.due < now() + make_interval(days => COALESCE(p.advance_days, 7) + 1)
)
SELECT count(*) FILTER (WHERE kind = 'closing') AS closing_reminders,
  count(*) FILTER (WHERE kind = 'closing' AND due < now()) AS of_them_already_closed,
  count(*) FILTER (WHERE kind <> 'closing') AS second_award_dates,
  count(DISTINCT (workspace_id, person)) AS people,
  count(DISTINCT (workspace_id, person)) FILTER (WHERE email) AS emails_at_most
FROM due;
-- How many rows the migration holds its lock over. It reads none of them.
SELECT count(*) AS stored_reminders FROM public.work_notifications;

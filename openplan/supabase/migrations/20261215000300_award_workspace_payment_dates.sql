-- Use the agency's calendar for reimbursement and financial closeout.
-- Applied histories, previous decisions, paid dates and milestones stay unchanged.
--
-- Match resolveWorkspaceTimeZone in the application. The saved IANA name wins.
-- The fallback list comes from Node 24.22.1 Intl.Locale.getTimeZones, Unicode
-- CLDR 48.0, tzdata 2026e. Keep only single-zone results for two-letter regions.
-- The application test compares every entry. Do not infer a US zone from a place.
-- Read the workspace under a shared lock so a setting change cannot replace
-- the calendar between checking a payment and recording the decision.
CREATE OR REPLACE FUNCTION public.reimbursement_workspace_zone(p_workspace uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  saved_zone text;
  country text;
  country_zones constant jsonb := '{
    "AD":"Europe/Andorra", "AE":"Asia/Dubai", "AF":"Asia/Kabul",
    "AG":"America/Antigua", "AI":"America/Anguilla", "AL":"Europe/Tirane",
    "AM":"Asia/Yerevan", "AN":"America/Curacao", "AO":"Africa/Luanda",
    "AS":"Pacific/Pago_Pago", "AT":"Europe/Vienna", "AW":"America/Aruba",
    "AX":"Europe/Mariehamn", "AZ":"Asia/Baku", "BA":"Europe/Sarajevo",
    "BB":"America/Barbados", "BD":"Asia/Dhaka", "BE":"Europe/Brussels",
    "BF":"Africa/Ouagadougou", "BG":"Europe/Sofia", "BH":"Asia/Bahrain",
    "BI":"Africa/Bujumbura", "BJ":"Africa/Porto-Novo", "BL":"America/St_Barthelemy",
    "BM":"Atlantic/Bermuda", "BN":"Asia/Brunei", "BO":"America/La_Paz",
    "BQ":"America/Kralendijk", "BS":"America/Nassau", "BT":"Asia/Thimphu",
    "BU":"Asia/Rangoon", "BW":"Africa/Gaborone", "BY":"Europe/Minsk",
    "BZ":"America/Belize", "CC":"Indian/Cocos", "CF":"Africa/Bangui",
    "CG":"Africa/Brazzaville", "CH":"Europe/Zurich", "CI":"Africa/Abidjan",
    "CK":"Pacific/Rarotonga", "CM":"Africa/Douala", "CO":"America/Bogota",
    "CR":"America/Costa_Rica", "CS":"Europe/Belgrade", "CU":"America/Havana",
    "CV":"Atlantic/Cape_Verde", "CW":"America/Curacao", "CX":"Indian/Christmas",
    "CZ":"Europe/Prague", "DJ":"Africa/Djibouti", "DK":"Europe/Copenhagen",
    "DM":"America/Dominica", "DO":"America/Santo_Domingo", "DY":"Africa/Porto-Novo",
    "DZ":"Africa/Algiers", "EE":"Europe/Tallinn", "EG":"Africa/Cairo",
    "EH":"Africa/El_Aaiun", "ER":"Africa/Asmera", "ET":"Africa/Addis_Ababa",
    "FI":"Europe/Helsinki", "FJ":"Pacific/Fiji", "FK":"Atlantic/Stanley",
    "FO":"Atlantic/Faeroe", "FR":"Europe/Paris", "FX":"Europe/Paris",
    "GA":"Africa/Libreville", "GB":"Europe/London", "GD":"America/Grenada",
    "GE":"Asia/Tbilisi", "GF":"America/Cayenne", "GG":"Europe/Guernsey",
    "GH":"Africa/Accra", "GI":"Europe/Gibraltar", "GM":"Africa/Banjul",
    "GN":"Africa/Conakry", "GP":"America/Guadeloupe", "GQ":"Africa/Malabo",
    "GR":"Europe/Athens", "GS":"Atlantic/South_Georgia", "GT":"America/Guatemala",
    "GU":"Pacific/Guam", "GW":"Africa/Bissau", "GY":"America/Guyana",
    "HK":"Asia/Hong_Kong", "HN":"America/Tegucigalpa", "HR":"Europe/Zagreb",
    "HT":"America/Port-au-Prince", "HU":"Europe/Budapest", "HV":"Africa/Ouagadougou",
    "IE":"Europe/Dublin", "IL":"Asia/Jerusalem", "IM":"Europe/Isle_of_Man",
    "IN":"Asia/Calcutta", "IO":"Indian/Chagos", "IQ":"Asia/Baghdad",
    "IR":"Asia/Tehran", "IS":"Atlantic/Reykjavik", "IT":"Europe/Rome",
    "JE":"Europe/Jersey", "JM":"America/Jamaica", "JO":"Asia/Amman",
    "JP":"Asia/Tokyo", "KE":"Africa/Nairobi", "KG":"Asia/Bishkek",
    "KH":"Asia/Phnom_Penh", "KM":"Indian/Comoro", "KN":"America/St_Kitts",
    "KP":"Asia/Pyongyang", "KR":"Asia/Seoul", "KW":"Asia/Kuwait",
    "KY":"America/Cayman", "LA":"Asia/Vientiane", "LB":"Asia/Beirut",
    "LC":"America/St_Lucia", "LI":"Europe/Vaduz", "LK":"Asia/Colombo",
    "LR":"Africa/Monrovia", "LS":"Africa/Maseru", "LT":"Europe/Vilnius",
    "LU":"Europe/Luxembourg", "LV":"Europe/Riga", "LY":"Africa/Tripoli",
    "MA":"Africa/Casablanca", "MC":"Europe/Monaco", "MD":"Europe/Chisinau",
    "ME":"Europe/Podgorica", "MF":"America/Marigot", "MG":"Indian/Antananarivo",
    "MK":"Europe/Skopje", "ML":"Africa/Bamako", "MM":"Asia/Rangoon",
    "MO":"Asia/Macau", "MP":"Pacific/Saipan", "MQ":"America/Martinique",
    "MR":"Africa/Nouakchott", "MS":"America/Montserrat", "MT":"Europe/Malta",
    "MU":"Indian/Mauritius", "MV":"Indian/Maldives", "MW":"Africa/Blantyre",
    "MZ":"Africa/Maputo", "NA":"Africa/Windhoek", "NC":"Pacific/Noumea",
    "NE":"Africa/Niamey", "NF":"Pacific/Norfolk", "NG":"Africa/Lagos",
    "NH":"Pacific/Efate", "NI":"America/Managua", "NL":"Europe/Amsterdam",
    "NO":"Europe/Oslo", "NP":"Asia/Katmandu", "NR":"Pacific/Nauru",
    "NT":"Asia/Riyadh", "NU":"Pacific/Niue", "OM":"Asia/Muscat",
    "PA":"America/Panama", "PE":"America/Lima", "PH":"Asia/Manila",
    "PK":"Asia/Karachi", "PL":"Europe/Warsaw", "PM":"America/Miquelon",
    "PN":"Pacific/Pitcairn", "PR":"America/Puerto_Rico", "PW":"Pacific/Palau",
    "PY":"America/Asuncion", "PZ":"America/Panama", "QA":"Asia/Qatar",
    "RE":"Indian/Reunion", "RH":"Africa/Harare", "RO":"Europe/Bucharest",
    "RS":"Europe/Belgrade", "RW":"Africa/Kigali", "SA":"Asia/Riyadh",
    "SB":"Pacific/Guadalcanal", "SC":"Indian/Mahe", "SD":"Africa/Khartoum",
    "SE":"Europe/Stockholm", "SG":"Asia/Singapore", "SH":"Atlantic/St_Helena",
    "SI":"Europe/Ljubljana", "SJ":"Arctic/Longyearbyen", "SK":"Europe/Bratislava",
    "SL":"Africa/Freetown", "SM":"Europe/San_Marino", "SN":"Africa/Dakar",
    "SO":"Africa/Mogadishu", "SR":"America/Paramaribo", "SS":"Africa/Juba",
    "ST":"Africa/Sao_Tome", "SV":"America/El_Salvador", "SX":"America/Lower_Princes",
    "SY":"Asia/Damascus", "SZ":"Africa/Mbabane", "TC":"America/Grand_Turk",
    "TD":"Africa/Ndjamena", "TF":"Indian/Kerguelen", "TG":"Africa/Lome",
    "TH":"Asia/Bangkok", "TJ":"Asia/Dushanbe", "TK":"Pacific/Fakaofo",
    "TL":"Asia/Dili", "TM":"Asia/Ashgabat", "TN":"Africa/Tunis",
    "TO":"Pacific/Tongatapu", "TP":"Asia/Dili", "TR":"Europe/Istanbul",
    "TT":"America/Port_of_Spain", "TV":"Pacific/Funafuti", "TW":"Asia/Taipei",
    "TZ":"Africa/Dar_es_Salaam", "UG":"Africa/Kampala", "UK":"Europe/London",
    "UY":"America/Montevideo", "VA":"Europe/Vatican", "VC":"America/St_Vincent",
    "VD":"Asia/Saigon", "VE":"America/Caracas", "VG":"America/Tortola",
    "VI":"America/St_Thomas", "VN":"Asia/Saigon", "VU":"Pacific/Efate",
    "WF":"Pacific/Wallis", "WS":"Pacific/Apia", "YD":"Asia/Aden",
    "YE":"Asia/Aden", "YT":"Indian/Mayotte", "YU":"Europe/Belgrade",
    "ZA":"Africa/Johannesburg", "ZM":"Africa/Lusaka", "ZW":"Africa/Harare"
  }';
BEGIN
  SELECT w.time_zone, w.home_country_code INTO saved_zone, country
    FROM public.workspaces w WHERE w.id = p_workspace FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Could not verify the workspace calendar' USING ERRCODE = '23514';
  END IF;
  IF saved_zone IS NOT NULL THEN
    IF saved_zone IN ('posixrules', 'localtime', 'Factory')
       OR saved_zone LIKE 'posix/%' OR saved_zone LIKE 'right/%'
       OR NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names z WHERE z.name = saved_zone) THEN
      RAISE EXCEPTION 'Check the saved workspace time zone' USING ERRCODE = '23514';
    END IF;
    RETURN saved_zone;
  END IF;
  RETURN coalesce(country_zones ->> upper(country), 'UTC');
END $$;
REVOKE ALL ON FUNCTION public.reimbursement_workspace_zone(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reimbursement_workspace_zone(uuid) TO service_role;

-- Both server commands already hold the award and linked request locks.
-- A historical payment without a date remains unknown. Do not manufacture one.
CREATE OR REPLACE FUNCTION public.check_award_payment_dates(p_award uuid, p_day date)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public.billing_invoice_records i
    WHERE i.funding_award_id = p_award AND i.status = 'paid' AND i.paid_date IS NOT NULL
      AND (NOT isfinite(i.paid_date) OR i.paid_date < DATE '0001-01-01' OR i.paid_date > p_day
        OR NOT isfinite(i.invoice_date) OR i.invoice_date < DATE '0001-01-01'
        OR i.paid_date < i.invoice_date)
  ) THEN
    RAISE EXCEPTION 'Check payment and invoice dates before closing this award' USING ERRCODE = '23514';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.check_award_payment_dates(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_award_payment_dates(uuid, date) TO service_role;

-- Replace the existing trigger function without replacing the trigger or its grants.
CREATE OR REPLACE FUNCTION public.guard_reimbursement_request_status() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  replaced public.billing_invoice_records;
  old_rank integer;
  new_rank integer;
  payment_zone text;
  ranks constant jsonb := '{"draft":0,"internal_review":1,"submitted":2,"approved_for_payment":3,"paid":4}';
BEGIN
  -- Validate new dates and edits without blocking an unrelated clerical
  -- change or the rejection of a request with incomplete historical data.
  IF TG_OP = 'INSERT' OR ROW(NEW.invoice_date, NEW.period_start, NEW.period_end, NEW.due_date)
      IS DISTINCT FROM ROW(OLD.invoice_date, OLD.period_start, OLD.period_end, OLD.due_date) THEN
    IF NEW.period_start > NEW.period_end THEN
      RAISE EXCEPTION 'The billing period cannot end before it starts' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT FROM unnest(ARRAY[NEW.invoice_date, NEW.period_start, NEW.period_end, NEW.due_date]) AS d(value)
               WHERE d.value NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31') THEN
      RAISE EXCEPTION 'Use a valid calendar date for each request date' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'paid' AND NEW.invoice_date > NEW.paid_date THEN
      RAISE EXCEPTION 'The invoice date cannot follow payment' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'A reimbursement request is created as a draft' USING ERRCODE = '23514';
    END IF;
    IF NEW.resubmits_invoice_id IS NOT NULL THEN
      SELECT * INTO replaced FROM public.billing_invoice_records WHERE id = NEW.resubmits_invoice_id;
      IF replaced.id IS NULL OR replaced.workspace_id <> NEW.workspace_id
         OR replaced.funding_award_id IS NULL OR replaced.funding_award_id IS DISTINCT FROM NEW.funding_award_id THEN
        RAISE EXCEPTION 'A resubmission names a request on the same award in this workspace' USING ERRCODE = '23514';
      END IF;
      IF replaced.status <> 'rejected' THEN
        RAISE EXCEPTION 'Only a rejected request can be resubmitted' USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.resubmits_invoice_id IS DISTINCT FROM OLD.resubmits_invoice_id THEN
    RAISE EXCEPTION 'The request a resubmission replaces is set when it is created' USING ERRCODE = '23514';
  END IF;

  IF OLD.status <> 'draft'
     AND ROW(NEW.amount, NEW.retention_percent, NEW.retention_amount, NEW.net_amount)
         IS DISTINCT FROM ROW(OLD.amount, OLD.retention_percent, OLD.retention_amount, OLD.net_amount) THEN
    RAISE EXCEPTION 'A % request''s amount and retention are fixed once it leaves draft', OLD.status USING ERRCODE = '23514';
  END IF;

  -- A resubmission and the request it replaces stay on one award. The
  -- award's ON DELETE SET NULL may still clear the link when the award is
  -- deleted.
  IF NEW.funding_award_id IS DISTINCT FROM OLD.funding_award_id
     AND NOT (NEW.funding_award_id IS NULL AND NOT EXISTS (SELECT FROM public.funding_awards f WHERE f.id = OLD.funding_award_id))
     AND (OLD.resubmits_invoice_id IS NOT NULL
          OR EXISTS (SELECT FROM public.billing_invoice_records r WHERE r.resubmits_invoice_id = OLD.id)) THEN
    RAISE EXCEPTION 'A resubmission and the request it replaces stay on one award' USING ERRCODE = '23514';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('paid', 'rejected') THEN
      RAISE EXCEPTION 'A % request is final; it cannot move to %', OLD.status, NEW.status USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'rejected' THEN
      IF OLD.status NOT IN ('submitted', 'approved_for_payment') THEN
        RAISE EXCEPTION 'Only a submitted or approved request can be marked rejected' USING ERRCODE = '23514';
      END IF;
      IF NEW.rejection_reason IS NULL OR length(btrim(NEW.rejection_reason)) = 0 THEN
        RAISE EXCEPTION 'Marking a request rejected needs the reason' USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.status = 'paid' THEN
      IF OLD.status <> 'approved_for_payment' THEN
        RAISE EXCEPTION 'A request is marked paid only after it is approved for payment' USING ERRCODE = '23514';
      END IF;
      IF NEW.paid_date IS NULL THEN
        RAISE EXCEPTION 'Marking a request paid needs the payment date' USING ERRCODE = '23514';
      END IF;
      IF NOT isfinite(NEW.paid_date) OR NEW.paid_date < DATE '0001-01-01'
          OR NOT isfinite(NEW.invoice_date) OR NEW.invoice_date < DATE '0001-01-01'
          OR NEW.paid_date < NEW.invoice_date THEN
        RAISE EXCEPTION 'Check the invoice and payment dates. Payment cannot precede the invoice' USING ERRCODE = '23514';
      END IF;
      payment_zone := public.reimbursement_workspace_zone(NEW.workspace_id);
      IF NEW.paid_date > (clock_timestamp() AT TIME ZONE payment_zone)::date THEN
        RAISE EXCEPTION 'The payment date cannot be in the future' USING ERRCODE = '23514';
      END IF;
    ELSE
      old_rank := (ranks ->> OLD.status)::integer;
      new_rank := (ranks ->> NEW.status)::integer;
      IF old_rank IS NULL OR new_rank IS NULL OR new_rank <= old_rank THEN
        RAISE EXCEPTION 'A request moves forward only; it cannot move from % to %', OLD.status, NEW.status USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF NEW.paid_date IS DISTINCT FROM OLD.paid_date AND NOT (NEW.status = 'paid' AND OLD.status <> 'paid') THEN
    RAISE EXCEPTION 'The payment date is recorded only when a request is marked paid' USING ERRCODE = '23514';
  END IF;
  IF NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason AND NOT (NEW.status = 'rejected' AND OLD.status <> 'rejected') THEN
    RAISE EXCEPTION 'The rejection reason is recorded only when a request is marked rejected' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

-- Retain ordinary import, reopen and already-closed behavior.
CREATE OR REPLACE FUNCTION public.funding_award_closeout_command(
  p_actor uuid,
  p_award uuid,
  p_event text,
  p_note text,
  p_calendar_date date,
  p_reopen_spending_status text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  a public.funding_awards;
  note text := nullif(btrim(coalesce(p_note, '')), '');
  paid numeric := 0;
  open_count integer := 0;
  open_statuses jsonb;
  released numeric;
  basis jsonb;
  milestone_filed boolean := false;
  stamp timestamptz;
  closure_zone text;
  closure_day date;
BEGIN
  IF current_user NOT IN ('service_role', 'postgres') OR p_actor IS NULL THEN
    RAISE EXCEPTION 'Server actor required' USING ERRCODE = '42501';
  END IF;
  IF p_event IS NULL OR p_event NOT IN ('earned_coverage', 'reconciled_with_balance', 'recorded_on_import', 'reopen') THEN
    RAISE EXCEPTION 'Unknown close-out event' USING ERRCODE = '22023';
  END IF;
  IF p_calendar_date IS NULL OR NOT isfinite(p_calendar_date)
     OR (p_event IN ('reopen', 'recorded_on_import') AND
         p_calendar_date NOT BETWEEN (now() AT TIME ZONE 'UTC')::date - 1 AND (now() AT TIME ZONE 'UTC')::date + 1) THEN
    RAISE EXCEPTION 'Close-out date must be the workspace''s current calendar day' USING ERRCODE = '22023';
  END IF;
  IF p_reopen_spending_status IS NOT NULL AND p_event <> 'reopen' THEN
    RAISE EXCEPTION 'Reopen destination belongs only to reopen' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(713, 1);
  SELECT * INTO a FROM public.funding_awards WHERE id = p_award;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Funding award not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM FROM public.workspace_members
   WHERE workspace_id = a.workspace_id AND user_id = p_actor AND role IN ('owner', 'admin', 'member')
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Current programs writer required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO STRICT a FROM public.funding_awards WHERE id = p_award FOR UPDATE;
  IF a.latest_handoff_revision_id IS NOT NULL THEN
    RAISE EXCEPTION 'This award has award conditions; close or reopen it through the version-bound close-out' USING ERRCODE = 'PT409';
  END IF;

  PERFORM FROM public.billing_invoice_records WHERE funding_award_id = a.id ORDER BY id FOR UPDATE;
  SELECT
    coalesce(sum(public.reimbursement_request_net(i.amount, i.retention_amount, i.retention_percent)) FILTER (WHERE i.status = 'paid'), 0),
    count(*) FILTER (WHERE i.status IN ('draft', 'internal_review', 'submitted', 'approved_for_payment'))
  INTO paid, open_count
  FROM public.billing_invoice_records i WHERE i.funding_award_id = a.id;
  SELECT coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) INTO open_statuses
  FROM (SELECT i.status, count(*) AS n FROM public.billing_invoice_records i
         WHERE i.funding_award_id = a.id AND i.status IN ('draft', 'internal_review', 'submitted', 'approved_for_payment')
         GROUP BY i.status) s;

  basis := jsonb_build_object(
    'previousClosure', jsonb_build_object('basis', a.closure_basis, 'closedAt', a.closed_at, 'note', a.closure_note),
    'expectedCurrent', NULL,
    'note', note,
    'ceiling', a.awarded_amount::text,
    'paid', paid::text,
    'openRequests', open_count
  );

  IF p_event = 'reopen' THEN
    IF a.spending_status <> 'fully_spent' THEN
      RAISE EXCEPTION 'This award is not closed' USING ERRCODE = 'PT409';
    END IF;
    IF note IS NULL THEN
      RAISE EXCEPTION 'Reopening needs a written reason' USING ERRCODE = '22023';
    END IF;
    IF coalesce(p_reopen_spending_status, '') NOT IN ('not_started', 'active', 'delayed') THEN
      RAISE EXCEPTION 'Reopen destination must be not_started, active or delayed' USING ERRCODE = '22023';
    END IF;
    basis := basis || jsonb_build_object('reopenSpendingStatus', p_reopen_spending_status);
  ELSE
    IF a.spending_status = 'fully_spent' THEN
      RETURN jsonb_build_object('status', 'already_closed', 'awardId', a.id, 'closureBasis', a.closure_basis,
        'paid', paid::text, 'ceiling', a.awarded_amount::text);
    END IF;
    IF open_count > 0 THEN
      RAISE EXCEPTION 'Close-out needs every linked request paid or rejected; % still open', open_count
        USING ERRCODE = '22023', DETAIL = open_statuses::text;
    END IF;
    IF p_event = 'earned_coverage' THEN
      IF a.awarded_amount <= 0 THEN
        RAISE EXCEPTION 'Paid coverage is unassessed: record a positive award ceiling first' USING ERRCODE = '22023';
      END IF;
      IF paid < a.awarded_amount THEN
        RAISE EXCEPTION 'Paid requests are below the award ceiling' USING ERRCODE = '22023';
      END IF;
      IF paid > a.awarded_amount AND note IS NULL THEN
        RAISE EXCEPTION 'Paid requests exceed the award ceiling; state the basis (for example, an amendment) in the close-out note' USING ERRCODE = '22023';
      END IF;
    ELSIF p_event = 'reconciled_with_balance' THEN
      IF a.awarded_amount <= 0 THEN
        RAISE EXCEPTION 'A reconciled close-out needs a positive award ceiling' USING ERRCODE = '22023';
      END IF;
      IF paid >= a.awarded_amount THEN
        RAISE EXCEPTION 'Paid requests reach the ceiling; use the earned close-out' USING ERRCODE = '22023';
      END IF;
      IF note IS NULL THEN
        RAISE EXCEPTION 'A reconciled close-out needs a written note' USING ERRCODE = '22023';
      END IF;
      released := a.awarded_amount - paid;
      basis := basis || jsonb_build_object('released', released::text);
    ELSE
      IF note IS NULL THEN
        RAISE EXCEPTION 'A closure recorded on import needs a written basis' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  IF p_event IN ('earned_coverage', 'reconciled_with_balance') THEN
    closure_zone := public.reimbursement_workspace_zone(a.workspace_id);
    stamp := clock_timestamp();
    closure_day := (stamp AT TIME ZONE closure_zone)::date;
    IF p_calendar_date IS DISTINCT FROM closure_day THEN
      RAISE EXCEPTION 'The workspace day changed. Review the closeout again' USING ERRCODE = 'PT409';
    END IF;
    PERFORM public.check_award_payment_dates(a.id, closure_day);
  ELSE
    stamp := clock_timestamp();
  END IF;
  PERFORM set_config('openplan.award_closure_command', a.id::text, true);

  IF p_event = 'reopen' THEN
    UPDATE public.funding_awards
       SET spending_status = p_reopen_spending_status, closure_basis = NULL, closed_at = NULL, closed_by = NULL,
           closure_note = NULL, closure_released_amount = NULL,
           reopened_at = stamp, reopened_by = p_actor, reopen_reason = note
     WHERE id = a.id;
  ELSE
    UPDATE public.funding_awards
       SET spending_status = 'fully_spent', closure_basis = p_event, closed_at = stamp, closed_by = p_actor,
           closure_note = note, closure_released_amount = released
     WHERE id = a.id;
    -- An award closed, reopened and closed again keeps the milestone from its
    -- first close-out, as recordEarnedFundingAwardCloseout always did. An
    -- imported closure files none: nobody performed that sign-off here.
    IF p_event IN ('earned_coverage', 'reconciled_with_balance')
       AND NOT EXISTS (SELECT FROM public.project_milestones
                        WHERE project_id = a.project_id AND funding_award_id = a.id AND milestone_type = 'closeout') THEN
      INSERT INTO public.project_milestones(project_id, funding_award_id, title, summary, milestone_type, phase_code,
                                            status, target_date, actual_date, created_by)
      VALUES (a.project_id, a.id, 'Closeout: ' || a.title,
              coalesce(note, 'Close-out on paid requests covering the award ceiling.'),
              'closeout', 'closeout', 'complete', closure_day, closure_day, p_actor);
      milestone_filed := true;
    END IF;
  END IF;

  -- Invalidate the cached posture in the transaction; the route rebuilds it.
  UPDATE public.projects SET rtp_posture = NULL, rtp_posture_updated_at = NULL WHERE id = a.project_id;

  RETURN jsonb_build_object(
    'status', CASE WHEN p_event = 'reopen' THEN 'reopened' ELSE 'closed' END,
    'awardId', a.id,
    'closureBasis', CASE WHEN p_event = 'reopen' THEN NULL ELSE p_event END,
    'priorClosureBasis', a.closure_basis,
    'closedAt', CASE WHEN p_event = 'reopen' THEN NULL ELSE stamp END,
    'reopenedAt', CASE WHEN p_event = 'reopen' THEN stamp END,
    'spendingStatus', CASE WHEN p_event = 'reopen' THEN p_reopen_spending_status ELSE 'fully_spent' END,
    'ceiling', a.awarded_amount::text,
    'paid', paid::text,
    'released', released::text,
    'basis', basis,
    'milestoneFiled', milestone_filed
  );
END $$;

-- The five-argument managed wrapper continues to call this function.
CREATE OR REPLACE FUNCTION public.managed_award_closeout(p_actor uuid,p_award uuid,p_expected uuid,p_event text,p_note text,p_reopen_spending_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE a public.funding_awards; paid numeric:=0; basis jsonb; result jsonb; closure_id uuid:=gen_random_uuid(); reopen_status text:=coalesce(p_reopen_spending_status,'active');
 closure_zone text; closure_day date; stamp timestamptz;
BEGIN
 IF current_user NOT IN ('service_role','postgres') OR p_actor IS NULL THEN RAISE EXCEPTION 'Server actor required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(713,1);
 SELECT * INTO STRICT a FROM public.funding_awards WHERE id=p_award;
 PERFORM FROM public.workspace_members WHERE workspace_id=a.workspace_id AND user_id=p_actor AND role IN ('owner','admin','member') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Current programs writer required' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT a FROM public.funding_awards WHERE id=p_award FOR UPDATE;
 IF (p_event<>'reopen' AND a.current_handoff_revision_id IS NULL) OR a.current_handoff_revision_id IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'Review current effective terms before closing or reopening' USING ERRCODE='PT409'; END IF;
 PERFORM FROM public.billing_invoice_records WHERE funding_award_id=a.id ORDER BY id FOR UPDATE;
 basis:=jsonb_build_object('previousClosure',jsonb_build_object('basis',a.closure_basis,'closedAt',a.closed_at,'note',a.closure_note),'expectedCurrent',p_expected,'note',p_note);
 IF p_reopen_spending_status IS NOT NULL AND p_event IS DISTINCT FROM 'reopen' THEN RAISE EXCEPTION 'Reopen destination belongs only to reopen' USING ERRCODE='22023'; END IF;
 IF p_event='earned_coverage' THEN
  IF a.spending_status='fully_spent' THEN RETURN jsonb_build_object('status','already_closed','awardId',a.id,'revisionId',p_expected,'closureBasis',a.closure_basis); END IF;
  IF a.awarded_amount<=0 OR a.currency_code IS NULL OR EXISTS(SELECT FROM public.billing_invoice_records i WHERE i.funding_award_id=a.id AND i.status='paid' AND (i.currency_code IS DISTINCT FROM a.currency_code OR i.award_handoff_revision_id IS NULL OR i.retention_amount>i.amount OR i.net_amount IS DISTINCT FROM i.amount-i.retention_amount OR NOT coalesce((i.award_handoff_revision_id=p_expected OR i.handoff_applicable_revision_id=p_expected),false))) THEN RAISE EXCEPTION 'Paid coverage is unassessed: require positive recorded ceiling, known matching currency and applicable version for every paid row' USING ERRCODE='22023'; END IF;
  SELECT coalesce(sum(net_amount),0) INTO paid FROM public.billing_invoice_records WHERE funding_award_id=a.id AND status='paid';
  IF paid<a.awarded_amount THEN RAISE EXCEPTION 'Paid coverage is below the recorded award ceiling' USING ERRCODE='22023'; END IF;
  closure_zone:=public.reimbursement_workspace_zone(a.workspace_id);
  stamp:=clock_timestamp();
  closure_day:=(stamp AT TIME ZONE closure_zone)::date;
  PERFORM public.check_award_payment_dates(a.id, closure_day);
  basis:=basis||jsonb_build_object('ceiling',a.awarded_amount::text,'paid',paid::text,'currency',a.currency_code,'invoices',coalesce((SELECT jsonb_agg(to_jsonb(i)||jsonb_build_object('amount',i.amount::text,'net_amount',i.net_amount::text) ORDER BY i.id) FROM public.billing_invoice_records i WHERE i.funding_award_id=a.id AND i.status='paid'),'[]'));
 ELSIF p_event='reopen' THEN
  IF reopen_status NOT IN ('not_started','active','delayed') THEN RAISE EXCEPTION 'Reopen destination must be not_started, active or delayed' USING ERRCODE='22023'; END IF;
  basis:=basis||jsonb_build_object('reopenSpendingStatus',reopen_status);
  IF a.spending_status<>'fully_spent' OR coalesce(length(trim(p_note)),0)=0 THEN RAISE EXCEPTION 'Reopen requires a closed award and reason' USING ERRCODE='22023'; END IF;
 ELSE RAISE EXCEPTION 'Managed awards support earned closeout or explicit reopen' USING ERRCODE='22023'; END IF;
 INSERT INTO public.funding_award_closure_receipts(id,award_id,workspace_id,revision_id,event,basis,actor_id) VALUES(closure_id,a.id,a.workspace_id,p_expected,p_event,basis,p_actor);
 PERFORM set_config('openplan.award_closure_command',a.id::text,true);
 IF p_event='earned_coverage' THEN
  UPDATE public.funding_awards SET spending_status='fully_spent',closure_basis='earned_coverage',closed_at=stamp,closed_by=p_actor,closure_note=p_note WHERE id=a.id;
  INSERT INTO public.project_milestones(project_id,title,milestone_type,status,actual_date,created_by,funding_award_id) VALUES(a.project_id,'Paid coverage against recorded award ceiling','closeout','complete',closure_day,p_actor,a.id);
 ELSE
  UPDATE public.funding_awards SET spending_status=reopen_status,closure_basis=NULL,closed_at=NULL,closed_by=NULL,closure_note=NULL,reopened_at=clock_timestamp(),reopened_by=p_actor,reopen_reason=p_note WHERE id=a.id;
 END IF;
 UPDATE public.projects SET rtp_posture=NULL,rtp_posture_updated_at=NULL WHERE id=a.project_id;
 result:=jsonb_build_object('awardId',a.id,'revisionId',p_expected,'closureReceiptId',closure_id,'status',CASE WHEN p_event='reopen' THEN 'reopened' ELSE 'closed' END,'paid',paid::text,'closedAt',CASE WHEN p_event='earned_coverage' THEN stamp END,'priorClosureBasis',a.closure_basis);
 IF p_event='reopen' THEN result:=result||jsonb_build_object('spendingStatus',reopen_status); END IF;
 RETURN result;
END $$;

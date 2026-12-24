-- Kit read mode only. Require exactly 20 passing rows. Read mode does not
-- abort on a returned fail. Later aggregates are context, never repairs.
-- Function hashes normalize CRLF only. CHECK deparsing collapses whitespace only.
WITH fallback(zones) AS (
  VALUES ($zones${"AD":"Europe/Andorra","AE":"Asia/Dubai","AF":"Asia/Kabul","AG":"America/Antigua","AI":"America/Anguilla","AL":"Europe/Tirane","AM":"Asia/Yerevan","AN":"America/Curacao","AO":"Africa/Luanda","AS":"Pacific/Pago_Pago","AT":"Europe/Vienna","AW":"America/Aruba","AX":"Europe/Mariehamn","AZ":"Asia/Baku","BA":"Europe/Sarajevo","BB":"America/Barbados","BD":"Asia/Dhaka","BE":"Europe/Brussels","BF":"Africa/Ouagadougou","BG":"Europe/Sofia","BH":"Asia/Bahrain","BI":"Africa/Bujumbura","BJ":"Africa/Porto-Novo","BL":"America/St_Barthelemy","BM":"Atlantic/Bermuda","BN":"Asia/Brunei","BO":"America/La_Paz","BQ":"America/Kralendijk","BS":"America/Nassau","BT":"Asia/Thimphu","BU":"Asia/Rangoon","BW":"Africa/Gaborone","BY":"Europe/Minsk","BZ":"America/Belize","CC":"Indian/Cocos","CF":"Africa/Bangui","CG":"Africa/Brazzaville","CH":"Europe/Zurich","CI":"Africa/Abidjan","CK":"Pacific/Rarotonga","CM":"Africa/Douala","CO":"America/Bogota","CR":"America/Costa_Rica","CS":"Europe/Belgrade","CU":"America/Havana","CV":"Atlantic/Cape_Verde","CW":"America/Curacao","CX":"Indian/Christmas","CZ":"Europe/Prague","DJ":"Africa/Djibouti","DK":"Europe/Copenhagen","DM":"America/Dominica","DO":"America/Santo_Domingo","DY":"Africa/Porto-Novo","DZ":"Africa/Algiers","EE":"Europe/Tallinn","EG":"Africa/Cairo","EH":"Africa/El_Aaiun","ER":"Africa/Asmera","ET":"Africa/Addis_Ababa","FI":"Europe/Helsinki","FJ":"Pacific/Fiji","FK":"Atlantic/Stanley","FO":"Atlantic/Faeroe","FR":"Europe/Paris","FX":"Europe/Paris","GA":"Africa/Libreville","GB":"Europe/London","GD":"America/Grenada","GE":"Asia/Tbilisi","GF":"America/Cayenne","GG":"Europe/Guernsey","GH":"Africa/Accra","GI":"Europe/Gibraltar","GM":"Africa/Banjul","GN":"Africa/Conakry","GP":"America/Guadeloupe","GQ":"Africa/Malabo","GR":"Europe/Athens","GS":"Atlantic/South_Georgia","GT":"America/Guatemala","GU":"Pacific/Guam","GW":"Africa/Bissau","GY":"America/Guyana","HK":"Asia/Hong_Kong","HN":"America/Tegucigalpa","HR":"Europe/Zagreb","HT":"America/Port-au-Prince","HU":"Europe/Budapest","HV":"Africa/Ouagadougou","IE":"Europe/Dublin","IL":"Asia/Jerusalem","IM":"Europe/Isle_of_Man","IN":"Asia/Calcutta","IO":"Indian/Chagos","IQ":"Asia/Baghdad","IR":"Asia/Tehran","IS":"Atlantic/Reykjavik","IT":"Europe/Rome","JE":"Europe/Jersey","JM":"America/Jamaica","JO":"Asia/Amman","JP":"Asia/Tokyo","KE":"Africa/Nairobi","KG":"Asia/Bishkek","KH":"Asia/Phnom_Penh","KM":"Indian/Comoro","KN":"America/St_Kitts","KP":"Asia/Pyongyang","KR":"Asia/Seoul","KW":"Asia/Kuwait","KY":"America/Cayman","LA":"Asia/Vientiane","LB":"Asia/Beirut","LC":"America/St_Lucia","LI":"Europe/Vaduz","LK":"Asia/Colombo","LR":"Africa/Monrovia","LS":"Africa/Maseru","LT":"Europe/Vilnius","LU":"Europe/Luxembourg","LV":"Europe/Riga","LY":"Africa/Tripoli","MA":"Africa/Casablanca","MC":"Europe/Monaco","MD":"Europe/Chisinau","ME":"Europe/Podgorica","MF":"America/Marigot","MG":"Indian/Antananarivo","MK":"Europe/Skopje","ML":"Africa/Bamako","MM":"Asia/Rangoon","MO":"Asia/Macau","MP":"Pacific/Saipan","MQ":"America/Martinique","MR":"Africa/Nouakchott","MS":"America/Montserrat","MT":"Europe/Malta","MU":"Indian/Mauritius","MV":"Indian/Maldives","MW":"Africa/Blantyre","MZ":"Africa/Maputo","NA":"Africa/Windhoek","NC":"Pacific/Noumea","NE":"Africa/Niamey","NF":"Pacific/Norfolk","NG":"Africa/Lagos","NH":"Pacific/Efate","NI":"America/Managua","NL":"Europe/Amsterdam","NO":"Europe/Oslo","NP":"Asia/Katmandu","NR":"Pacific/Nauru","NT":"Asia/Riyadh","NU":"Pacific/Niue","OM":"Asia/Muscat","PA":"America/Panama","PE":"America/Lima","PH":"Asia/Manila","PK":"Asia/Karachi","PL":"Europe/Warsaw","PM":"America/Miquelon","PN":"Pacific/Pitcairn","PR":"America/Puerto_Rico","PW":"Pacific/Palau","PY":"America/Asuncion","PZ":"America/Panama","QA":"Asia/Qatar","RE":"Indian/Reunion","RH":"Africa/Harare","RO":"Europe/Bucharest","RS":"Europe/Belgrade","RW":"Africa/Kigali","SA":"Asia/Riyadh","SB":"Pacific/Guadalcanal","SC":"Indian/Mahe","SD":"Africa/Khartoum","SE":"Europe/Stockholm","SG":"Asia/Singapore","SH":"Atlantic/St_Helena","SI":"Europe/Ljubljana","SJ":"Arctic/Longyearbyen","SK":"Europe/Bratislava","SL":"Africa/Freetown","SM":"Europe/San_Marino","SN":"Africa/Dakar","SO":"Africa/Mogadishu","SR":"America/Paramaribo","SS":"Africa/Juba","ST":"Africa/Sao_Tome","SV":"America/El_Salvador","SX":"America/Lower_Princes","SY":"Asia/Damascus","SZ":"Africa/Mbabane","TC":"America/Grand_Turk","TD":"Africa/Ndjamena","TF":"Indian/Kerguelen","TG":"Africa/Lome","TH":"Asia/Bangkok","TJ":"Asia/Dushanbe","TK":"Pacific/Fakaofo","TL":"Asia/Dili","TM":"Asia/Ashgabat","TN":"Africa/Tunis","TO":"Pacific/Tongatapu","TP":"Asia/Dili","TR":"Europe/Istanbul","TT":"America/Port_of_Spain","TV":"Pacific/Funafuti","TW":"Asia/Taipei","TZ":"Africa/Dar_es_Salaam","UG":"Africa/Kampala","UK":"Europe/London","UY":"America/Montevideo","VA":"Europe/Vatican","VC":"America/St_Vincent","VD":"Asia/Saigon","VE":"America/Caracas","VG":"America/Tortola","VI":"America/St_Thomas","VN":"Asia/Saigon","VU":"Pacific/Efate","WF":"Pacific/Wallis","WS":"Pacific/Apia","YD":"Asia/Aden","YE":"Asia/Aden","YT":"Indian/Mayotte","YU":"Europe/Belgrade","ZA":"Africa/Johannesburg","ZM":"Africa/Lusaka","ZW":"Africa/Harare"}$zones$::jsonb)
), expected_functions(signature,lang,definer,volatility,result_type,argnames,default_count,default_expr,body_md5,service_execute,authenticated_execute) AS (VALUES
    ('public.funding_award_closeout_command(uuid,uuid,text,text,date,text)','plpgsql',false,'v','jsonb',ARRAY['p_actor','p_award','p_event','p_note','p_calendar_date','p_reopen_spending_status']::text[],1,'NULL::text','5f93d697afe9f68a13ba24ac0e0aae9a',true,false),
    ('public.guard_financial_closeout_retention()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'e158df443471282b9ca18ca88fa71d9b',false,false),
    ('public.guard_funding_award_closure()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'49b1e276e4e4f98ec86befe23b364051',false,false),
    ('public.guard_handoff_award()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'faa4de561feffc7a3b7431c8b88fe386',true,false),
    ('public.guard_handoff_invoice()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'27db84e977c8cb7300b144c73b5e2078',true,false),
    ('public.guard_reimbursement_request_status()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'12269b6d58698af05784521a615d48a9',false,false),
    ('public.guard_reimbursement_request_terms()','plpgsql',true,'v','trigger',NULL::text[],0,NULL::text,'021000159ac33f58a1e43771d0a06500',false,false),
    ('public.handoff_statement_lock()','plpgsql',false,'v','trigger',NULL::text[],0,NULL::text,'eedbffc4f609bd8e7ff3ec5d52819009',true,false),
    ('public.managed_award_closeout(uuid,uuid,uuid,text,text)','sql',false,'v','jsonb',ARRAY['p_actor','p_award','p_expected','p_event','p_note']::text[],0,NULL::text,'6fea13c21c702cf1691e0c203ee58608',true,false),
    ('public.managed_award_closeout(uuid,uuid,uuid,text,text,text)','plpgsql',false,'v','jsonb',ARRAY['p_actor','p_award','p_expected','p_event','p_note','p_reopen_spending_status']::text[],0,NULL::text,'8e74c63758da740c1cfb1c19a054fb59',true,false),
    ('public.reimbursement_request_net(numeric,numeric,numeric)','sql',false,'i','numeric',ARRAY['p_amount','p_retention_amount','p_retention_percent']::text[],0,NULL::text,'0c174f15043c5ab026a6772b18235fff',true,false),
    ('public.set_workspace_time_zone(uuid,text)','plpgsql',true,'v','text',ARRAY['p_workspace_id','p_time_zone']::text[],0,NULL::text,'32564761e29eaf67c274f8dbbd96b353',true,true),
    ('public.workspaces_require_iana_time_zone()','plpgsql',false,'v','trigger',NULL::text[],0,NULL::text,'6ab49f38dd93514aeec54e3875063d31',true,false)
), actual_functions AS (
  SELECT e.*, p.oid, p.proname, p.proowner, p.proacl,
    ROW(p.prolang, p.prosecdef, p.provolatile::text, p.prorettype, p.proargnames,
        p.pronargdefaults::integer, pg_catalog.pg_get_expr(p.proargdefaults,0),
        md5(replace(p.prosrc,E'\r\n',E'\n')),p.proconfig,p.prokind::text,p.proretset,
        p.proisstrict,p.proleakproof,p.proparallel::text,p.proargmodes,p.proallargtypes)
    IS DISTINCT FROM
    ROW((SELECT oid FROM pg_catalog.pg_language WHERE lanname=e.lang),e.definer,e.volatility,
        to_regtype(e.result_type),e.argnames,e.default_count,e.default_expr,e.body_md5,
        ARRAY['search_path=""']::text[],'f'::text,false,false,false,'u'::text,NULL::"char"[],NULL::oid[])
    OR p.proowner IS DISTINCT FROM 'postgres'::regrole AS metadata_differs
  FROM expected_functions e LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(e.signature)
), function_acl_differences AS (
  SELECT f.signature FROM actual_functions f
  WHERE f.oid IS NULL
    OR (SELECT count(*) FROM pg_catalog.aclexplode(coalesce(f.proacl,pg_catalog.acldefault('f',f.proowner))))
         <> 1 + f.service_execute::integer + f.authenticated_execute::integer
    OR EXISTS (SELECT FROM pg_catalog.aclexplode(coalesce(f.proacl,pg_catalog.acldefault('f',f.proowner))) a
      WHERE a.grantor <> 'postgres'::regrole OR a.is_grantable OR a.privilege_type<>'EXECUTE'
        OR NOT (a.grantee='postgres'::regrole
           OR (f.service_execute AND a.grantee='service_role'::regrole)
           OR (f.authenticated_execute AND a.grantee='authenticated'::regrole)))
    OR has_function_privilege('anon',f.oid,'EXECUTE')
    OR has_function_privilege('authenticated',f.oid,'EXECUTE') IS DISTINCT FROM f.authenticated_execute
    OR has_function_privilege('service_role',f.oid,'EXECUTE') IS DISTINCT FROM f.service_execute
), expected_triggers(rel,name,kind,fn,cols) AS (VALUES
  ('public.billing_invoice_records','aaa_handoff_statement',30,'public.handoff_statement_lock()',''),
  ('public.funding_awards','aaa_handoff_statement',30,'public.handoff_statement_lock()',''),
  ('public.billing_invoice_records','handoff_invoice_guard',31,'public.guard_handoff_invoice()',''),
  ('public.billing_invoice_records','reimbursement_request_status_custody',23,'public.guard_reimbursement_request_status()',''),
  ('public.billing_invoice_records','reimbursement_request_terms_custody',31,'public.guard_reimbursement_request_terms()',''),
  ('public.funding_awards','funding_award_closure_custody',23,'public.guard_funding_award_closure()',''),
  ('public.funding_awards','funding_award_retention_custody',23,'public.guard_financial_closeout_retention()',''),
  ('public.funding_awards','handoff_award_guard',31,'public.guard_handoff_award()',''),
  ('public.workspaces','workspaces_time_zone_is_iana',23,'public.workspaces_require_iana_time_zone()','time_zone')
), trigger_differences AS (
  SELECT e.name FROM expected_triggers e LEFT JOIN pg_catalog.pg_trigger t
    ON t.tgrelid=e.rel::regclass AND t.tgname=e.name
  WHERE t.oid IS NULL OR t.tgisinternal OR t.tgenabled<>'O' OR t.tgtype<>e.kind
    OR t.tgfoid IS DISTINCT FROM to_regprocedure(e.fn) OR t.tgnargs<>0 OR t.tgqual IS NOT NULL
    OR t.tgargs<>''::bytea OR t.tgconstraint<>0 OR t.tgdeferrable OR t.tginitdeferred
    OR t.tgoldtable IS NOT NULL OR t.tgnewtable IS NOT NULL
    OR coalesce((SELECT string_agg(a.attname,',' ORDER BY k.ord)
      FROM unnest(t.tgattr::smallint[]) WITH ORDINALITY k(num,ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=k.num),'')<>e.cols
), expected_constraints(rel,name,expression) AS (VALUES
  ('public.billing_invoice_records','billing_invoice_records_paid_date_only_when_paid','((paid_date IS NULL) OR (status = ''paid''::text))'),
  ('public.billing_invoice_records','billing_invoice_records_rejection_reason_when_rejected','((rejection_reason IS NULL) OR ((status = ''rejected''::text) AND (length(btrim(rejection_reason)) > 0)))'),
  ('public.billing_invoice_records','billing_invoice_records_resubmits_another','(resubmits_invoice_id IS DISTINCT FROM id)'),
  ('public.billing_invoice_records','reimbursement_explanation_consumed','(over_ceiling_input IS NULL)'),
  ('public.funding_awards','funding_awards_closure_basis_known','((closure_basis IS NULL) OR (closure_basis = ANY (ARRAY[''earned_coverage''::text, ''reconciled_with_balance''::text, ''recorded_on_import''::text, ''unrecorded_legacy''::text])))'),
  ('public.funding_awards','funding_awards_released_amount_matches_basis','(((NOT (closure_basis IS DISTINCT FROM ''reconciled_with_balance''::text)) = (closure_released_amount IS NOT NULL)) AND ((closure_released_amount IS NULL) OR (closure_released_amount > (0)::numeric)))'),
  ('public.funding_awards','funding_awards_reconciled_closure_states_its_basis','((closure_basis IS DISTINCT FROM ''reconciled_with_balance''::text) OR ((closure_note IS NOT NULL) AND (length(btrim(closure_note)) > 0)))'),
  ('public.workspaces','workspaces_time_zone_shape','((time_zone IS NULL) OR ((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64) AND (time_zone ~ ''^[A-Za-z][A-Za-z0-9_+/-]*$''::text)))'),
  ('public.workspaces','workspaces_home_country_code_iso','((home_country_code IS NULL) OR (home_country_code ~ ''^[A-Z]{2}$''::text))')
), constraint_differences AS (
  SELECT e.name FROM expected_constraints e LEFT JOIN pg_catalog.pg_constraint c
    ON c.conrelid=e.rel::regclass AND c.conname=e.name
  WHERE c.oid IS NULL OR c.contype<>'c' OR NOT c.convalidated OR c.condeferrable OR c.condeferred
    OR c.connoinherit OR NOT c.conislocal OR c.coninhcount<>0
    OR (regexp_replace(pg_catalog.pg_get_expr(c.conbin,c.conrelid,false),'[[:space:]]+',' ','g')
       IS DISTINCT FROM e.expression
      AND (e.name<>'workspaces_time_zone_shape' OR regexp_replace(pg_catalog.pg_get_expr(c.conbin,c.conrelid,false),'[[:space:]]+',' ','g')
       IS DISTINCT FROM '((time_zone IS NULL) OR (((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64)) AND (time_zone ~ ''^[A-Za-z][A-Za-z0-9_+/-]*$''::text)))'))
), checks AS (
  SELECT 'history count' AS check_name, '461'::text AS expected,
    (SELECT count(*)::text FROM supabase_migrations.schema_migrations) AS actual
  UNION ALL SELECT 'history newest','20261215000200',(SELECT max(version) FROM supabase_migrations.schema_migrations)
  UNION ALL SELECT 'all version and name pairs','f088b78cdfead078c657ed3f1644f953',
    (SELECT md5(string_agg(version || '_' || coalesce(name,''),E'\n' ORDER BY version)) FROM supabase_migrations.schema_migrations)
  UNION ALL SELECT 'function metadata and complete bodies','0',(SELECT count(*)::text FROM actual_functions WHERE metadata_differs)
  UNION ALL SELECT 'function direct and inherited EXECUTE ACL differences','0',(SELECT count(*)::text FROM function_acl_differences)
  UNION ALL SELECT 'all overload census','13',(SELECT count(*)::text FROM pg_catalog.pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN (SELECT split_part(split_part(signature,'.',2),'(',1) FROM expected_functions))
  UNION ALL SELECT 'new helper name census','0',(SELECT count(*)::text FROM pg_catalog.pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('reimbursement_workspace_zone','check_award_payment_dates'))
  UNION ALL SELECT 'enabled prior trigger definitions','0',(SELECT count(*)::text FROM trigger_differences)
  UNION ALL SELECT 'prior CHECK expressions and enforcement','0',(SELECT count(*)::text FROM constraint_differences)
  UNION ALL SELECT 'seven tables retain enabled unforced RLS','7',(SELECT count(*)::text FROM pg_catalog.pg_class
    WHERE oid IN ('public.workspaces'::regclass,'public.workspace_members'::regclass,'public.billing_invoice_records'::regclass,
      'public.funding_awards'::regclass,'public.projects'::regclass,'public.project_milestones'::regclass,
      'public.funding_award_closure_receipts'::regclass) AND relrowsecurity AND NOT relforcerowsecurity)
  UNION ALL SELECT 'API roles and trusted service bypass','4',(SELECT count(*)::text FROM pg_catalog.pg_roles
    WHERE NOT rolsuper AND ((rolname IN ('anon','authenticated') AND NOT rolbypassrls)
       OR rolname='postgres' OR (rolname='service_role' AND rolbypassrls)))
  UNION ALL SELECT 'operator session and current user','true',(session_user='postgres' AND current_user='postgres')::text
  UNION ALL SELECT 'replication role','origin',current_setting('session_replication_role')
  UNION ALL SELECT 'isolation','read committed',current_setting('transaction_isolation')
  UNION ALL SELECT 'row security setting','on',current_setting('row_security')
  UNION ALL SELECT 'closure command GUC empty','',coalesce(current_setting('openplan.award_closure_command',true),'')
  UNION ALL SELECT 'country fallback entries','231',(SELECT count(*)::text FROM fallback f,jsonb_each_text(f.zones))
  UNION ALL SELECT 'distinct fallback names','216',(SELECT count(DISTINCT z.value)::text FROM fallback f,jsonb_each_text(f.zones) z)
  UNION ALL SELECT 'complete country fallback map','3d3726e1720098239c99b8550151c657',(SELECT md5(zones::text) FROM fallback)
  UNION ALL SELECT 'PostgreSQL missing fallback names including UTC','0',(SELECT count(*)::text FROM (
    SELECT z.value FROM fallback f,jsonb_each_text(f.zones) z UNION SELECT 'UTC') required
    WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names t WHERE t.name=required.value))
)
SELECT check_name,expected,actual,
  CASE WHEN actual IS NOT DISTINCT FROM expected THEN 'pass' ELSE 'fail' END AS result
FROM checks ORDER BY check_name;

-- Bounded result, whole-table scans. No row identities, dates or notes leave SQL.
WITH fallback(zones) AS (VALUES ($zones${"AD":"Europe/Andorra","AE":"Asia/Dubai","AF":"Asia/Kabul","AG":"America/Antigua","AI":"America/Anguilla","AL":"Europe/Tirane","AM":"Asia/Yerevan","AN":"America/Curacao","AO":"Africa/Luanda","AS":"Pacific/Pago_Pago","AT":"Europe/Vienna","AW":"America/Aruba","AX":"Europe/Mariehamn","AZ":"Asia/Baku","BA":"Europe/Sarajevo","BB":"America/Barbados","BD":"Asia/Dhaka","BE":"Europe/Brussels","BF":"Africa/Ouagadougou","BG":"Europe/Sofia","BH":"Asia/Bahrain","BI":"Africa/Bujumbura","BJ":"Africa/Porto-Novo","BL":"America/St_Barthelemy","BM":"Atlantic/Bermuda","BN":"Asia/Brunei","BO":"America/La_Paz","BQ":"America/Kralendijk","BS":"America/Nassau","BT":"Asia/Thimphu","BU":"Asia/Rangoon","BW":"Africa/Gaborone","BY":"Europe/Minsk","BZ":"America/Belize","CC":"Indian/Cocos","CF":"Africa/Bangui","CG":"Africa/Brazzaville","CH":"Europe/Zurich","CI":"Africa/Abidjan","CK":"Pacific/Rarotonga","CM":"Africa/Douala","CO":"America/Bogota","CR":"America/Costa_Rica","CS":"Europe/Belgrade","CU":"America/Havana","CV":"Atlantic/Cape_Verde","CW":"America/Curacao","CX":"Indian/Christmas","CZ":"Europe/Prague","DJ":"Africa/Djibouti","DK":"Europe/Copenhagen","DM":"America/Dominica","DO":"America/Santo_Domingo","DY":"Africa/Porto-Novo","DZ":"Africa/Algiers","EE":"Europe/Tallinn","EG":"Africa/Cairo","EH":"Africa/El_Aaiun","ER":"Africa/Asmera","ET":"Africa/Addis_Ababa","FI":"Europe/Helsinki","FJ":"Pacific/Fiji","FK":"Atlantic/Stanley","FO":"Atlantic/Faeroe","FR":"Europe/Paris","FX":"Europe/Paris","GA":"Africa/Libreville","GB":"Europe/London","GD":"America/Grenada","GE":"Asia/Tbilisi","GF":"America/Cayenne","GG":"Europe/Guernsey","GH":"Africa/Accra","GI":"Europe/Gibraltar","GM":"Africa/Banjul","GN":"Africa/Conakry","GP":"America/Guadeloupe","GQ":"Africa/Malabo","GR":"Europe/Athens","GS":"Atlantic/South_Georgia","GT":"America/Guatemala","GU":"Pacific/Guam","GW":"Africa/Bissau","GY":"America/Guyana","HK":"Asia/Hong_Kong","HN":"America/Tegucigalpa","HR":"Europe/Zagreb","HT":"America/Port-au-Prince","HU":"Europe/Budapest","HV":"Africa/Ouagadougou","IE":"Europe/Dublin","IL":"Asia/Jerusalem","IM":"Europe/Isle_of_Man","IN":"Asia/Calcutta","IO":"Indian/Chagos","IQ":"Asia/Baghdad","IR":"Asia/Tehran","IS":"Atlantic/Reykjavik","IT":"Europe/Rome","JE":"Europe/Jersey","JM":"America/Jamaica","JO":"Asia/Amman","JP":"Asia/Tokyo","KE":"Africa/Nairobi","KG":"Asia/Bishkek","KH":"Asia/Phnom_Penh","KM":"Indian/Comoro","KN":"America/St_Kitts","KP":"Asia/Pyongyang","KR":"Asia/Seoul","KW":"Asia/Kuwait","KY":"America/Cayman","LA":"Asia/Vientiane","LB":"Asia/Beirut","LC":"America/St_Lucia","LI":"Europe/Vaduz","LK":"Asia/Colombo","LR":"Africa/Monrovia","LS":"Africa/Maseru","LT":"Europe/Vilnius","LU":"Europe/Luxembourg","LV":"Europe/Riga","LY":"Africa/Tripoli","MA":"Africa/Casablanca","MC":"Europe/Monaco","MD":"Europe/Chisinau","ME":"Europe/Podgorica","MF":"America/Marigot","MG":"Indian/Antananarivo","MK":"Europe/Skopje","ML":"Africa/Bamako","MM":"Asia/Rangoon","MO":"Asia/Macau","MP":"Pacific/Saipan","MQ":"America/Martinique","MR":"Africa/Nouakchott","MS":"America/Montserrat","MT":"Europe/Malta","MU":"Indian/Mauritius","MV":"Indian/Maldives","MW":"Africa/Blantyre","MZ":"Africa/Maputo","NA":"Africa/Windhoek","NC":"Pacific/Noumea","NE":"Africa/Niamey","NF":"Pacific/Norfolk","NG":"Africa/Lagos","NH":"Pacific/Efate","NI":"America/Managua","NL":"Europe/Amsterdam","NO":"Europe/Oslo","NP":"Asia/Katmandu","NR":"Pacific/Nauru","NT":"Asia/Riyadh","NU":"Pacific/Niue","OM":"Asia/Muscat","PA":"America/Panama","PE":"America/Lima","PH":"Asia/Manila","PK":"Asia/Karachi","PL":"Europe/Warsaw","PM":"America/Miquelon","PN":"Pacific/Pitcairn","PR":"America/Puerto_Rico","PW":"Pacific/Palau","PY":"America/Asuncion","PZ":"America/Panama","QA":"Asia/Qatar","RE":"Indian/Reunion","RH":"Africa/Harare","RO":"Europe/Bucharest","RS":"Europe/Belgrade","RW":"Africa/Kigali","SA":"Asia/Riyadh","SB":"Pacific/Guadalcanal","SC":"Indian/Mahe","SD":"Africa/Khartoum","SE":"Europe/Stockholm","SG":"Asia/Singapore","SH":"Atlantic/St_Helena","SI":"Europe/Ljubljana","SJ":"Arctic/Longyearbyen","SK":"Europe/Bratislava","SL":"Africa/Freetown","SM":"Europe/San_Marino","SN":"Africa/Dakar","SO":"Africa/Mogadishu","SR":"America/Paramaribo","SS":"Africa/Juba","ST":"Africa/Sao_Tome","SV":"America/El_Salvador","SX":"America/Lower_Princes","SY":"Asia/Damascus","SZ":"Africa/Mbabane","TC":"America/Grand_Turk","TD":"Africa/Ndjamena","TF":"Indian/Kerguelen","TG":"Africa/Lome","TH":"Asia/Bangkok","TJ":"Asia/Dushanbe","TK":"Pacific/Fakaofo","TL":"Asia/Dili","TM":"Asia/Ashgabat","TN":"Africa/Tunis","TO":"Pacific/Tongatapu","TP":"Asia/Dili","TR":"Europe/Istanbul","TT":"America/Port_of_Spain","TV":"Pacific/Funafuti","TW":"Asia/Taipei","TZ":"Africa/Dar_es_Salaam","UG":"Africa/Kampala","UK":"Europe/London","UY":"America/Montevideo","VA":"Europe/Vatican","VC":"America/St_Vincent","VD":"Asia/Saigon","VE":"America/Caracas","VG":"America/Tortola","VI":"America/St_Thomas","VN":"Asia/Saigon","VU":"Pacific/Efate","WF":"Pacific/Wallis","WS":"Pacific/Apia","YD":"Asia/Aden","YE":"Asia/Aden","YT":"Indian/Mayotte","YU":"Europe/Belgrade","ZA":"Africa/Johannesburg","ZM":"Africa/Lusaka","ZW":"Africa/Harare"}$zones$::jsonb)), calendars AS (
  SELECT w.id,
    CASE WHEN w.time_zone IS NULL THEN coalesce(f.zones->>upper(w.home_country_code),'UTC')
      WHEN w.time_zone NOT IN ('posixrules','localtime','Factory')
       AND w.time_zone NOT LIKE 'posix/%' AND w.time_zone NOT LIKE 'right/%'
       AND EXISTS (SELECT FROM pg_catalog.pg_timezone_names z WHERE z.name=w.time_zone)
      THEN w.time_zone END AS zone
  FROM public.workspaces w CROSS JOIN fallback f
)
SELECT 'historical context only' AS scope,
  (SELECT count(*) FROM calendars) AS workspaces,
  (SELECT count(*) FROM calendars WHERE zone IS NULL) AS invalid_saved_calendars,
  (SELECT count(*) FROM public.workspaces WHERE time_zone IS NULL) AS workspaces_using_fallback,
  count(*) FILTER (WHERE i.status='paid') AS paid_requests,
  count(*) FILTER (WHERE i.status='paid' AND i.paid_date IS NULL) AS paid_dates_unknown,
  count(*) FILTER (WHERE i.status='paid' AND i.paid_date IS NOT NULL AND
    (NOT isfinite(i.paid_date) OR i.paid_date<DATE '0001-01-01' OR NOT isfinite(i.invoice_date)
      OR i.invoice_date<DATE '0001-01-01' OR i.paid_date<i.invoice_date)) AS recorded_payment_chronology_errors,
  count(*) FILTER (WHERE i.status='paid' AND i.paid_date IS NOT NULL AND i.paid_date >
    CASE WHEN c.zone IS NOT NULL THEN (clock_timestamp() AT TIME ZONE c.zone)::date END) AS recorded_payments_after_workspace_day,
  count(*) FILTER (WHERE i.period_start>i.period_end) AS inverted_periods,
  count(*) FILTER (WHERE EXISTS (SELECT FROM unnest(ARRAY[i.invoice_date,i.period_start,i.period_end,i.due_date]) d(value)
    WHERE d.value NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31')) AS request_dates_outside_supported_range,
  count(*) FILTER (WHERE c.id IS NULL OR c.zone IS NULL) AS requests_without_usable_calendar,
  (SELECT count(*) FROM public.funding_awards WHERE spending_status='fully_spent') AS prior_closed_awards,
  (SELECT count(*) FROM public.project_milestones WHERE milestone_type='closeout') AS prior_closeout_milestones,
  (SELECT count(*) FROM public.funding_award_closure_receipts) AS prior_closure_receipts
FROM public.billing_invoice_records i LEFT JOIN calendars c ON c.id=i.workspace_id;

-- Format hints only. One element does not establish whole-file history.
SELECT version,name,coalesce(array_length(statements,1),0) AS statement_count,
  CASE WHEN array_length(statements,1)=1 THEN md5(statements[1]) END AS single_element_md5
FROM supabase_migrations.schema_migrations
WHERE version IN ('20261212022752','20261215000100','20261215000200') ORDER BY version;

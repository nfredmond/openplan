-- Serialize cap-increasing writes before row locks. DELETE only decreases the
-- running take, so it needs no mutex, including parent cascades. The RPC takes
-- the same mutex before locking its period or deleting any child rows.
-- One transaction-wide lock serializes these writes across all funds and
-- workspaces, including multi-fund statements. Readers are not blocked.
CREATE FUNCTION public.measure_allocation_cap_write_lock()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(74621, 150002);
  RETURN NULL;
END;
$$;

CREATE TRIGGER aaa_measure_cap_take_lock
BEFORE INSERT OR UPDATE OF id, workspace_id, measure_fund_id, period_id, off_the_top_id,
  amount, uncapped_amount, cap_amount, cap_basis, cap_status, allocation_rule_id
ON public.measure_period_off_the_top
FOR EACH STATEMENT EXECUTE FUNCTION public.measure_allocation_cap_write_lock();
CREATE TRIGGER aaa_measure_cap_period_lock
BEFORE INSERT OR UPDATE OF id, workspace_id, measure_fund_id, period_start, fiscal_year_label
ON public.measure_fund_periods
FOR EACH STATEMENT EXECUTE FUNCTION public.measure_allocation_cap_write_lock();
CREATE TRIGGER aaa_measure_cap_rule_lock
BEFORE INSERT OR UPDATE OF id, workspace_id, measure_fund_id, effective_from, rule
ON public.measure_allocation_rules
FOR EACH STATEMENT EXECUTE FUNCTION public.measure_allocation_cap_write_lock();

-- These functions read all takes, including any rows hidden from a caller's
-- SELECT policy. They return only NEW or a generic refusal, never other rows.
-- Trigger invocation does not require granting direct function execution.
CREATE FUNCTION public.measure_allocation_cap_parent_guard()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Allocation custody requires a fresh READ COMMITTED transaction'
      USING ERRCODE = '40001';
  END IF;
  IF TG_TABLE_NAME = 'measure_fund_periods' THEN
    IF (NEW.id, NEW.workspace_id, NEW.measure_fund_id, NEW.period_start, NEW.fiscal_year_label)
       IS DISTINCT FROM
       (OLD.id, OLD.workspace_id, OLD.measure_fund_id, OLD.period_start, OLD.fiscal_year_label)
       AND EXISTS (SELECT 1 FROM public.measure_period_off_the_top WHERE period_id = OLD.id) THEN
      RAISE EXCEPTION 'Recorded deductions retain their period, fund and fiscal year; clear the allocation before changing its cap window'
        USING ERRCODE = 'P0CAP', CONSTRAINT = 'measure_allocation_cap_custody';
    END IF;
  ELSE
    IF (NEW.id, NEW.workspace_id, NEW.measure_fund_id, NEW.effective_from, NEW.rule)
       IS DISTINCT FROM
       (OLD.id, OLD.workspace_id, OLD.measure_fund_id, OLD.effective_from, OLD.rule)
       AND EXISTS (SELECT 1 FROM public.measure_period_off_the_top WHERE allocation_rule_id = OLD.id) THEN
      RAISE EXCEPTION 'A rule with recorded deductions is immutable; record an effective-dated amendment'
        USING ERRCODE = 'P0CAP', CONSTRAINT = 'measure_allocation_cap_custody';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER measure_cap_period_identity
BEFORE UPDATE OF id, workspace_id, measure_fund_id, period_start, fiscal_year_label ON public.measure_fund_periods
FOR EACH ROW EXECUTE FUNCTION public.measure_allocation_cap_parent_guard();
CREATE TRIGGER measure_cap_rule_identity
BEFORE UPDATE OF id, workspace_id, measure_fund_id, effective_from, rule ON public.measure_allocation_rules
FOR EACH ROW EXECUTE FUNCTION public.measure_allocation_cap_parent_guard();

CREATE FUNCTION public.measure_allocation_cap_take_guard()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_period public.measure_fund_periods%ROWTYPE;
  v_rule public.measure_allocation_rules%ROWTYPE;
  v_clause jsonb;
  v_count bigint;
  v_cap numeric;
  v_basis text;
  v_replaced_id uuid;
BEGIN
  -- Auth's ON DELETE SET NULL and other attribution-only changes must remain
  -- possible even for historic records that predate cap custody.
  IF TG_OP = 'UPDATE' AND
     (NEW.id, NEW.workspace_id, NEW.measure_fund_id, NEW.period_id, NEW.off_the_top_id,
      NEW.amount, NEW.uncapped_amount, NEW.cap_amount, NEW.cap_basis, NEW.cap_status, NEW.allocation_rule_id)
     IS NOT DISTINCT FROM
     (OLD.id, OLD.workspace_id, OLD.measure_fund_id, OLD.period_id, OLD.off_the_top_id,
      OLD.amount, OLD.uncapped_amount, OLD.cap_amount, OLD.cap_basis, OLD.cap_status, OLD.allocation_rule_id) THEN
    RETURN NEW;
  END IF;

  -- VOLATILE queries at READ COMMITTED see the writer that committed while
  -- the statement-level mutex waited. A fixed transaction snapshot cannot.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Allocation custody requires a fresh READ COMMITTED transaction'
      USING ERRCODE = '40001';
  END IF;
  SELECT * INTO v_period FROM public.measure_fund_periods
   WHERE (id, measure_fund_id, workspace_id) = (NEW.period_id, NEW.measure_fund_id, NEW.workspace_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The deduction period does not belong to this fund'
      USING ERRCODE = '23503';
  END IF;
  SELECT * INTO v_rule FROM public.measure_allocation_rules
   WHERE measure_fund_id = NEW.measure_fund_id AND workspace_id = NEW.workspace_id
     AND effective_from <= v_period.period_start
   ORDER BY effective_from DESC LIMIT 1;
  IF NOT FOUND OR NEW.allocation_rule_id IS DISTINCT FROM v_rule.id
     OR coalesce(v_rule.rule->>'kind', 'descriptor') <> 'descriptor'
     OR jsonb_typeof(v_rule.rule->'offTheTop') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The deduction must name the recorded rule in force at the period start'
      USING ERRCODE = 'P0CAP', CONSTRAINT = 'measure_allocation_cap_custody';
  END IF;
  SELECT count(*) INTO v_count FROM jsonb_array_elements(v_rule.rule->'offTheTop') clause
   WHERE clause->>'id' = NEW.off_the_top_id;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'The deduction must name one clause of the governing rule'
      USING ERRCODE = 'P0CAP', CONSTRAINT = 'measure_allocation_cap_custody';
  END IF;
  SELECT clause INTO v_clause FROM jsonb_array_elements(v_rule.rule->'offTheTop') clause
   WHERE clause->>'id' = NEW.off_the_top_id;
  IF (v_clause ? 'capAmount' AND jsonb_typeof(v_clause->'capAmount') IS DISTINCT FROM 'number')
     OR (v_clause ? 'capBasis' AND jsonb_typeof(v_clause->'capBasis') IS DISTINCT FROM 'string') THEN
    RAISE EXCEPTION 'The governing cap must have a numeric amount and supported window'
      USING ERRCODE = 'P0CAP', CONSTRAINT = 'measure_allocation_cap_custody';
  END IF;
  v_cap := round((v_clause->>'capAmount')::numeric, 2);
  v_basis := v_clause->>'capBasis';
  IF (v_cap IS NULL) <> (v_basis IS NULL)
     OR (v_basis IS NOT NULL AND v_basis NOT IN ('per_period', 'fiscal_year'))
     OR v_cap < 0
     OR NEW.cap_amount IS DISTINCT FROM v_cap OR NEW.cap_basis IS DISTINCT FROM v_basis
     OR NEW.amount > NEW.uncapped_amount THEN
    RAISE EXCEPTION 'The deduction cap must match its governing rule'
      USING ERRCODE = 'P0CAP', CONSTRAINT = 'measure_allocation_cap_custody';
  END IF;
  IF v_cap IS NOT NULL AND (NEW.amount > v_cap OR NEW.cap_status = 'not_evaluable') THEN
    RAISE EXCEPTION 'The deduction must fit its recorded limit'
      USING ERRCODE = 'P0CAP', CONSTRAINT = 'measure_allocation_cap_custody';
  END IF;

  -- Check the running year at the changed period and every later recorded
  -- annual limit. A lower amendment may bind even when its own take was zero.
  -- A later increase never expands the room available on an earlier date.
  -- The replacement RPC has already removed this period's old rows. A direct
  -- update still has its OLD row, which must not be counted a second time.
  IF TG_OP = 'UPDATE' THEN
    v_replaced_id := OLD.id;
  END IF;
  IF EXISTS (
    WITH recorded AS (
      SELECT p.period_start, t.amount, t.cap_basis, t.cap_amount
        FROM public.measure_period_off_the_top t
        JOIN public.measure_fund_periods p ON p.id = t.period_id
       WHERE t.measure_fund_id = NEW.measure_fund_id
         AND p.measure_fund_id = NEW.measure_fund_id
         AND p.fiscal_year_label = v_period.fiscal_year_label
         AND t.off_the_top_id = NEW.off_the_top_id
         AND t.id IS DISTINCT FROM v_replaced_id
      UNION ALL
      SELECT v_period.period_start, NEW.amount, v_basis, v_cap
    ), yearly AS (
      SELECT period_start, cap_basis, cap_amount,
             sum(amount) OVER (ORDER BY period_start RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS taken
        FROM recorded
    )
    SELECT 1 FROM yearly
     WHERE period_start >= v_period.period_start AND cap_basis = 'fiscal_year'
       AND (cap_amount IS NULL OR taken > cap_amount)
  ) THEN
    RAISE EXCEPTION 'The deduction would exceed an annual limit in this or a later recorded period'
      USING ERRCODE = 'P0CAP', CONSTRAINT = 'measure_allocation_cap_custody';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER measure_cap_take_custody
BEFORE INSERT OR UPDATE OF id, workspace_id, measure_fund_id, period_id, off_the_top_id,
  amount, uncapped_amount, cap_amount, cap_basis, cap_status, allocation_rule_id
ON public.measure_period_off_the_top
FOR EACH ROW EXECUTE FUNCTION public.measure_allocation_cap_take_guard();

REVOKE ALL ON FUNCTION public.measure_allocation_cap_write_lock() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.measure_allocation_cap_parent_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.measure_allocation_cap_take_guard() FROM PUBLIC, anon, authenticated, service_role;


-- Same signature, default, invoker security and ACL. CREATE OR REPLACE keeps grants.
CREATE OR REPLACE FUNCTION public.replace_measure_period_allocation(
  p_measure_fund_id uuid,
  p_period_id       uuid,
  p_allocations     jsonb,
  p_off_the_top     jsonb,
  p_reserves        jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_replaced_allocations integer;
  v_replaced_off_the_top integer;
  v_replaced_reserves    integer;
  v_allocations          jsonb;
BEGIN
  -- Acquire cap custody before the period and child rows, including empty replacements.
  PERFORM pg_advisory_xact_lock(74621, 150002);
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Allocation custody requires a fresh READ COMMITTED transaction'
      USING ERRCODE = '40001';
  END IF;
  -- Serialize replacements on the actual visible parent, including empty sets.
  PERFORM 1 FROM public.measure_fund_periods
   WHERE id = p_period_id AND measure_fund_id = p_measure_fund_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The allocation period does not belong to this fund or is unavailable'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF p_allocations IS NULL OR p_off_the_top IS NULL OR p_reserves IS NULL
     OR jsonb_typeof(p_allocations) <> 'array'
     OR jsonb_typeof(p_off_the_top) <> 'array'
     OR jsonb_typeof(p_reserves) <> 'array' THEN
    RAISE EXCEPTION 'replace_measure_period_allocation: every row set must be a JSON array'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- THE SCOPE CHECK, now over three arrays. Every row must belong to the period
  -- being replaced. Without it a caller could smuggle rows for a period the
  -- DELETEs below do not clear, and they would be added BESIDE that period's
  -- existing figures , the every-line-appears-twice outcome the wholesale
  -- replacement exists to prevent. RLS cannot see this: the rows are in the
  -- caller's own workspace either way.
  IF EXISTS (
    SELECT 1
      FROM jsonb_array_elements(p_allocations) AS entry
     WHERE (entry->>'period_id')::uuid IS DISTINCT FROM p_period_id
        OR (entry->>'measure_fund_id')::uuid IS DISTINCT FROM p_measure_fund_id
  ) OR EXISTS (
    SELECT 1
      FROM jsonb_array_elements(p_off_the_top) AS entry
     WHERE (entry->>'period_id')::uuid IS DISTINCT FROM p_period_id
        OR (entry->>'measure_fund_id')::uuid IS DISTINCT FROM p_measure_fund_id
  ) OR EXISTS (
    SELECT 1
      FROM jsonb_array_elements(p_reserves) AS entry
     WHERE (entry->>'period_id')::uuid IS DISTINCT FROM p_period_id
        OR (entry->>'measure_fund_id')::uuid IS DISTINCT FROM p_measure_fund_id
  ) THEN
    RAISE EXCEPTION
      'replace_measure_period_allocation: every row must name period % of fund %',
      p_period_id, p_measure_fund_id
      USING ERRCODE = 'check_violation';
  END IF;

  -- The counts are returned for the reason the route's own comment gives: a
  -- recompute that replaced 12 lines and one that replaced 0 are different
  -- events, and only the first is a correction of something a person saw.
  WITH removed AS (
    DELETE FROM public.measure_allocations
     WHERE period_id = p_period_id
       AND measure_fund_id = p_measure_fund_id
    RETURNING id
  )
  SELECT count(*)::integer INTO v_replaced_allocations FROM removed;

  WITH removed AS (
    DELETE FROM public.measure_period_off_the_top
     WHERE period_id = p_period_id
       AND measure_fund_id = p_measure_fund_id
    RETURNING id
  )
  SELECT count(*)::integer INTO v_replaced_off_the_top FROM removed;

  WITH removed AS (
    DELETE FROM public.measure_period_reserve
     WHERE period_id = p_period_id
       AND measure_fund_id = p_measure_fund_id
    RETURNING id
  )
  SELECT count(*)::integer INTO v_replaced_reserves FROM removed;

  WITH added AS (
    INSERT INTO public.measure_allocations (
      workspace_id, measure_fund_id, period_id, category_id, recipient_id,
      allocation_rule_id, amount, computation_basis, rationale, stated_by, stated_on
    )
    SELECT
      (entry->>'workspace_id')::uuid,
      (entry->>'measure_fund_id')::uuid,
      (entry->>'period_id')::uuid,
      entry->>'category_id',
      (entry->>'recipient_id')::uuid,
      (entry->>'allocation_rule_id')::uuid,
      (entry->>'amount')::numeric,
      entry->>'computation_basis',
      entry->>'rationale',
      (entry->>'stated_by')::uuid,
      (entry->>'stated_on')::date
    FROM jsonb_array_elements(p_allocations) AS entry
    RETURNING id, measure_fund_id, period_id, category_id, recipient_id,
              allocation_rule_id, amount, computation_basis, rationale, stated_by, stated_on
  )
  SELECT coalesce(jsonb_agg(to_jsonb(added)), '[]'::jsonb) INTO v_allocations FROM added;

  INSERT INTO public.measure_period_off_the_top (
    workspace_id, measure_fund_id, period_id, off_the_top_id, label,
    amount, uncapped_amount, cap_amount, cap_basis, cap_status,
    allocation_rule_id, stated_by, stated_on
  )
  SELECT
    (entry->>'workspace_id')::uuid,
    (entry->>'measure_fund_id')::uuid,
    (entry->>'period_id')::uuid,
    entry->>'off_the_top_id',
    entry->>'label',
    (entry->>'amount')::numeric,
    (entry->>'uncapped_amount')::numeric,
    (entry->>'cap_amount')::numeric,
    entry->>'cap_basis',
    entry->>'cap_status',
    (entry->>'allocation_rule_id')::uuid,
    (entry->>'stated_by')::uuid,
    (entry->>'stated_on')::date
  FROM jsonb_array_elements(p_off_the_top) AS entry;

  INSERT INTO public.measure_period_reserve (
    workspace_id, measure_fund_id, period_id, reserve_id, label,
    basis_kind, basis_category_id, basis_category_label, basis_amount,
    percent, amount, computed_amount,
    allocation_rule_id, stated_by, stated_on
  )
  SELECT
    (entry->>'workspace_id')::uuid,
    (entry->>'measure_fund_id')::uuid,
    (entry->>'period_id')::uuid,
    entry->>'reserve_id',
    entry->>'label',
    entry->>'basis_kind',
    entry->>'basis_category_id',
    entry->>'basis_category_label',
    (entry->>'basis_amount')::numeric,
    (entry->>'percent')::numeric,
    (entry->>'amount')::numeric,
    (entry->>'computed_amount')::numeric,
    (entry->>'allocation_rule_id')::uuid,
    (entry->>'stated_by')::uuid,
    (entry->>'stated_on')::date
  FROM jsonb_array_elements(p_reserves) AS entry;

  RETURN jsonb_build_object(
    'replaced_allocation_count', v_replaced_allocations,
    'replaced_off_the_top_count', v_replaced_off_the_top,
    'replaced_reserve_count', v_replaced_reserves,
    'allocations', v_allocations
  );
END;
$$;

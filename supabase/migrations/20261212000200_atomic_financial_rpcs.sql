-- Phase 2 Migration 2: Timezone Helpers & Atomic SECURITY INVOKER Financial RPCs
-- All RPCs run as SECURITY INVOKER with SET search_path = '' so Postgres RLS enforces
-- auth.uid() = user_id on every single statement. Every monetary figure is exact BIGINT IDR.

-- ============================================================================
-- 1. ASIA/JAKARTA (WIB) DATE & BUDGET CYCLE HELPERS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_wib_today()
RETURNS DATE
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date;
$$;

CREATE OR REPLACE FUNCTION public.get_budget_cycle_bounds(
  p_date DATE,
  p_cycle_start_day SMALLINT DEFAULT 1
)
RETURNS TABLE (
  cycle_key TEXT,
  cycle_start_date DATE,
  cycle_end_date DATE
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_start_day SMALLINT := LEAST(28, GREATEST(1, COALESCE(p_cycle_start_day, 1)));
  v_year INTEGER := EXTRACT(YEAR FROM p_date)::integer;
  v_month INTEGER := EXTRACT(MONTH FROM p_date)::integer;
  v_day INTEGER := EXTRACT(DAY FROM p_date)::integer;
  v_anchor DATE;
  v_start DATE;
  v_end DATE;
BEGIN
  IF v_day >= v_start_day THEN
    v_start := make_date(v_year, v_month, v_start_day);
  ELSE
    v_anchor := (make_date(v_year, v_month, 1) - INTERVAL '1 month')::date;
    v_start := make_date(
      EXTRACT(YEAR FROM v_anchor)::integer,
      EXTRACT(MONTH FROM v_anchor)::integer,
      v_start_day
    );
  END IF;

  v_end := ((v_start + INTERVAL '1 month') - INTERVAL '1 day')::date;

  RETURN QUERY
  SELECT
    pg_catalog.to_char(v_start, 'YYYY-MM'),
    v_start,
    v_end;
END;
$$;

-- Helper: concrete due_date for a recurring_bill inside [p_cycle_start, p_cycle_end]
CREATE OR REPLACE FUNCTION public.resolve_bill_due_date(
  p_billing_day SMALLINT,
  p_cycle_start DATE,
  p_cycle_end DATE
)
RETURNS DATE
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_m1_last INTEGER;
  v_m2_last INTEGER;
  v_cand1 DATE;
  v_cand2 DATE;
BEGIN
  v_m1_last := EXTRACT(
    DAY FROM ((date_trunc('month', p_cycle_start)::date + INTERVAL '1 month') - INTERVAL '1 day')
  )::integer;
  v_cand1 := make_date(
    EXTRACT(YEAR FROM p_cycle_start)::integer,
    EXTRACT(MONTH FROM p_cycle_start)::integer,
    LEAST(p_billing_day::integer, v_m1_last)
  );

  IF v_cand1 BETWEEN p_cycle_start AND p_cycle_end THEN
    RETURN v_cand1;
  END IF;

  v_m2_last := EXTRACT(
    DAY FROM ((date_trunc('month', p_cycle_end)::date + INTERVAL '1 month') - INTERVAL '1 day')
  )::integer;
  v_cand2 := make_date(
    EXTRACT(YEAR FROM p_cycle_end)::integer,
    EXTRACT(MONTH FROM p_cycle_end)::integer,
    LEAST(p_billing_day::integer, v_m2_last)
  );

  RETURN v_cand2;
END;
$$;

-- ============================================================================
-- 2. IDEMPOTENT USER BOOTSTRAP (for users created before trigger or safety net)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.ensure_user_bootstrap()
RETURNS public.user_settings
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_settings public.user_settings;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.user_settings (user_id, timezone, cycle_start_day, bill_variance_sweep_mode)
  VALUES (v_user_id, 'Asia/Jakarta', 1, 'RINGFENCE')
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.categories (user_id, name, default_spend_layer, is_system, icon)
  VALUES
    (v_user_id, 'Daily Meals', 'BASE_NEED', true, 'utensils'),
    (v_user_id, 'Coffee & Snacks', 'CONVENIENCE_LEAK', true, 'coffee'),
    (v_user_id, 'Delivery & Convenience', 'CONVENIENCE_LEAK', true, 'bike'),
    (v_user_id, 'Utilities & Bills', 'BASE_NEED', true, 'receipt'),
    (v_user_id, 'Water, Toiletries & Restocks', 'BASE_NEED', true, 'droplets'),
    (v_user_id, 'Spontaneous Hangouts', 'CONVENIENCE_LEAK', true, 'users'),
    (v_user_id, 'Transport', 'BASE_NEED', true, 'car'),
    (v_user_id, 'Income', NULL, true, 'wallet'),
    (v_user_id, 'Uncounted Restock / Micro-Leak', 'CONVENIENCE_LEAK', true, 'scale')
  ON CONFLICT DO NOTHING;

  SELECT * INTO v_settings
  FROM public.user_settings
  WHERE user_id = v_user_id;

  RETURN v_settings;
END;
$$;

-- ============================================================================
-- 3. ENSURE DAILY SNAPSHOT (Midnight-Locked WIB + Mid-Day Recalculation Support)
-- ============================================================================
-- When p_force_recalculate = false:
--   Locks today's WIB snapshot once anchored strictly to today 00:00:00+07.
-- When p_force_recalculate = true (e.g., mid-day payday):
--   Includes today's INCOME and current bill/envelope/ring-fence reserves in
--   start_liquid_cash while adding back only today's affects_daily_meter expenses
--   so Layer 2 (remaining_today = daily_allowance - spent_today) stays exact.
CREATE OR REPLACE FUNCTION public.ensure_daily_snapshot(
  p_force_recalculate BOOLEAN DEFAULT false
)
RETURNS public.daily_snapshots
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_settings public.user_settings;
  v_today DATE := public.get_wib_today();
  v_midnight_ts TIMESTAMPTZ := (v_today::timestamp AT TIME ZONE 'Asia/Jakarta');
  v_next_day_ts TIMESTAMPTZ := ((v_today + 1)::timestamp AT TIME ZONE 'Asia/Jakarta');
  v_cycle_key TEXT;
  v_cycle_start DATE;
  v_cycle_end DATE;
  v_cycle_start_ts TIMESTAMPTZ;
  v_existing public.daily_snapshots;
  v_bill RECORD;
  v_due_date DATE;
  v_current_liquid_cash BIGINT := 0;
  v_liquid_delta_today BIGINT := 0;
  v_spent_today_meter BIGINT := 0;
  v_start_liquid_cash BIGINT := 0;
  v_unpaid_bills_reserve BIGINT := 0;
  v_envelopes_reserve BIGINT := 0;
  v_ringfenced_savings BIGINT := 0;
  v_free_pool BIGINT := 0;
  v_days_remaining INTEGER := 1;
  v_daily_allowance BIGINT := 0;
  v_result public.daily_snapshots;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  v_settings := public.ensure_user_bootstrap();

  SELECT b.cycle_key, b.cycle_start_date, b.cycle_end_date
    INTO v_cycle_key, v_cycle_start, v_cycle_end
  FROM public.get_budget_cycle_bounds(v_today, v_settings.cycle_start_day) AS b;

  v_cycle_start_ts := (v_cycle_start::timestamp AT TIME ZONE 'Asia/Jakarta');

  -- Materialize active recurring bills for this cycle (strictly respecting start_date & end_date)
  FOR v_bill IN
    SELECT rb.id, rb.ceiling_amount, rb.billing_day, rb.start_date, rb.end_date
    FROM public.recurring_bills rb
    WHERE rb.user_id = v_user_id
      AND rb.is_active = true
  LOOP
    v_due_date := public.resolve_bill_due_date(v_bill.billing_day, v_cycle_start, v_cycle_end);

    IF v_due_date >= v_bill.start_date
       AND (v_bill.end_date IS NULL OR v_due_date <= v_bill.end_date) THEN
      INSERT INTO public.bill_instances (
        user_id, recurring_bill_id, cycle_key, due_date, ceiling_amount, status
      )
      VALUES (
        v_user_id, v_bill.id, v_cycle_key, v_due_date, v_bill.ceiling_amount, 'UPCOMING'
      )
      ON CONFLICT (recurring_bill_id, cycle_key) DO NOTHING;
    END IF;
  END LOOP;

  -- If already locked for today and not forcing recalculation, return immutable snapshot
  IF NOT COALESCE(p_force_recalculate, false) THEN
    SELECT * INTO v_existing
    FROM public.daily_snapshots ds
    WHERE ds.user_id = v_user_id
      AND ds.snapshot_date = v_today;

    IF FOUND THEN
      RETURN v_existing;
    END IF;
  END IF;

  -- Active non-vault Liquid Cash right now
  SELECT COALESCE(SUM(w.current_balance), 0)::bigint
    INTO v_current_liquid_cash
  FROM public.wallets w
  WHERE w.user_id = v_user_id
    AND w.is_archived = false
    AND w.is_savings_vault = false;

  IF COALESCE(p_force_recalculate, false) THEN
    -- Mid-day recalculation: include today's INCOME + current bill/envelope/ring-fence reserves,
    -- while adding back only today's affects_daily_meter expenses so Layer 2 subtracts spent_today cleanly.
    SELECT COALESCE(SUM(t.amount + t.fee_amount), 0)::bigint
      INTO v_spent_today_meter
    FROM public.transactions t
    JOIN public.wallets w ON w.id = t.wallet_id
    WHERE t.user_id = v_user_id
      AND t.type = 'EXPENSE'
      AND t.affects_daily_meter = true
      AND w.is_archived = false
      AND w.is_savings_vault = false
      AND t.occurred_at >= v_midnight_ts
      AND t.occurred_at < v_next_day_ts;

    v_start_liquid_cash := v_current_liquid_cash + v_spent_today_meter;

    SELECT COALESCE(SUM(bi.ceiling_amount), 0)::bigint
      INTO v_unpaid_bills_reserve
    FROM public.bill_instances bi
    WHERE bi.user_id = v_user_id
      AND bi.cycle_key = v_cycle_key
      AND bi.status = 'UPCOMING';

    SELECT COALESCE(SUM(
      GREATEST(0::bigint, e.monthly_allocation - COALESCE(es.spent, 0::bigint))
    ), 0)::bigint
      INTO v_envelopes_reserve
    FROM public.envelopes e
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(t.amount + t.fee_amount), 0)::bigint AS spent
      FROM public.transactions t
      WHERE t.user_id = v_user_id
        AND t.type = 'EXPENSE'
        AND t.envelope_id = e.id
        AND t.occurred_at >= v_cycle_start_ts
        AND t.occurred_at < v_next_day_ts
    ) es ON true
    WHERE e.user_id = v_user_id
      AND e.is_active = true;

    SELECT COALESCE(SUM(ss.amount), 0)::bigint
      INTO v_ringfenced_savings
    FROM public.savings_sweeps ss
    WHERE ss.user_id = v_user_id
      AND ss.status = 'RINGFENCED';
  ELSE
    -- Standard midnight lock anchored strictly to today 00:00:00+07 (Asia/Jakarta)
    SELECT COALESCE(SUM(
      CASE
        WHEN t.type = 'INCOME' AND NOT w_src.is_archived AND NOT w_src.is_savings_vault
          THEN t.amount
        WHEN t.type = 'EXPENSE' AND NOT w_src.is_archived AND NOT w_src.is_savings_vault
          THEN -(t.amount + t.fee_amount)
        WHEN t.type = 'TRANSFER' THEN
          (CASE WHEN NOT w_src.is_archived AND NOT w_src.is_savings_vault
                THEN -(t.amount + t.transfer_fee) ELSE 0::bigint END)
          +
          (CASE WHEN w_dst.id IS NOT NULL AND NOT w_dst.is_archived AND NOT w_dst.is_savings_vault
                THEN t.amount ELSE 0::bigint END)
        ELSE 0::bigint
      END
    ), 0)::bigint
      INTO v_liquid_delta_today
    FROM public.transactions t
    JOIN public.wallets w_src ON w_src.id = t.wallet_id
    LEFT JOIN public.wallets w_dst ON w_dst.id = t.destination_wallet_id
    WHERE t.user_id = v_user_id
      AND t.occurred_at >= v_midnight_ts;

    v_start_liquid_cash := v_current_liquid_cash - v_liquid_delta_today;

    SELECT COALESCE(SUM(bi.ceiling_amount), 0)::bigint
      INTO v_unpaid_bills_reserve
    FROM public.bill_instances bi
    WHERE bi.user_id = v_user_id
      AND bi.cycle_key = v_cycle_key
      AND (
        bi.status = 'UPCOMING'
        OR (bi.status = 'PAID' AND bi.paid_at >= v_midnight_ts)
      );

    SELECT COALESCE(SUM(
      GREATEST(0::bigint, e.monthly_allocation - COALESCE(es.spent, 0::bigint))
    ), 0)::bigint
      INTO v_envelopes_reserve
    FROM public.envelopes e
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(t.amount + t.fee_amount), 0)::bigint AS spent
      FROM public.transactions t
      WHERE t.user_id = v_user_id
        AND t.type = 'EXPENSE'
        AND t.envelope_id = e.id
        AND t.occurred_at >= v_cycle_start_ts
        AND t.occurred_at < v_midnight_ts
    ) es ON true
    WHERE e.user_id = v_user_id
      AND e.is_active = true;

    SELECT COALESCE(SUM(ss.amount), 0)::bigint
      INTO v_ringfenced_savings
    FROM public.savings_sweeps ss
    WHERE ss.user_id = v_user_id
      AND ss.created_at < v_midnight_ts
      AND (
        ss.status = 'RINGFENCED'
        OR (ss.status = 'TRANSFERRED' AND ss.transferred_at >= v_midnight_ts)
      );
  END IF;

  v_free_pool := v_start_liquid_cash
               - v_unpaid_bills_reserve
               - v_envelopes_reserve
               - v_ringfenced_savings;

  v_days_remaining := GREATEST(1, (v_cycle_end - v_today) + 1);

  -- Pure BIGINT integer floor division (zero floating-point arithmetic)
  IF v_free_pool <= 0 THEN
    v_daily_allowance := 0;
  ELSE
    v_daily_allowance := v_free_pool / v_days_remaining;
  END IF;

  INSERT INTO public.daily_snapshots (
    user_id,
    snapshot_date,
    cycle_key,
    cycle_end_date,
    start_liquid_cash,
    start_unpaid_bills_reserve,
    start_envelopes_reserve,
    start_ringfenced_savings,
    start_of_day_free_pool,
    days_remaining,
    daily_allowance
  )
  VALUES (
    v_user_id,
    v_today,
    v_cycle_key,
    v_cycle_end,
    v_start_liquid_cash,
    v_unpaid_bills_reserve,
    v_envelopes_reserve,
    v_ringfenced_savings,
    v_free_pool,
    v_days_remaining,
    v_daily_allowance
  )
  ON CONFLICT (user_id, snapshot_date)
  DO UPDATE SET
    cycle_key = EXCLUDED.cycle_key,
    cycle_end_date = EXCLUDED.cycle_end_date,
    start_liquid_cash = EXCLUDED.start_liquid_cash,
    start_unpaid_bills_reserve = EXCLUDED.start_unpaid_bills_reserve,
    start_envelopes_reserve = EXCLUDED.start_envelopes_reserve,
    start_ringfenced_savings = EXCLUDED.start_ringfenced_savings,
    start_of_day_free_pool = EXCLUDED.start_of_day_free_pool,
    days_remaining = EXCLUDED.days_remaining,
    daily_allowance = EXCLUDED.daily_allowance,
    updated_at = pg_catalog.now()
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

-- ============================================================================
-- 4. CREATE TRANSACTION ATOMIC (INCOME, EXPENSE, TRANSFER + Idempotency)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_transaction_atomic(
  p_type TEXT,
  p_wallet_id UUID,
  p_amount BIGINT,
  p_destination_wallet_id UUID DEFAULT NULL,
  p_fee_amount BIGINT DEFAULT 0,
  p_transfer_fee BIGINT DEFAULT 0,
  p_spend_layer TEXT DEFAULT NULL,
  p_category_id UUID DEFAULT NULL,
  p_envelope_id UUID DEFAULT NULL,
  p_note TEXT DEFAULT NULL,
  p_occurred_at TIMESTAMPTZ DEFAULT now(),
  p_client_mutation_id UUID DEFAULT NULL,
  p_affects_daily_meter BOOLEAN DEFAULT NULL
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_existing public.transactions;
  v_src_wallet public.wallets;
  v_dst_wallet public.wallets;
  v_locked_count INTEGER;
  v_fee BIGINT := COALESCE(p_fee_amount, 0);
  v_transfer_fee BIGINT := COALESCE(p_transfer_fee, 0);
  v_spend_layer TEXT := p_spend_layer;
  v_affects_daily_meter BOOLEAN;
  v_tx public.transactions;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Offline idempotency guard
  IF p_client_mutation_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.transactions t
    WHERE t.user_id = v_user_id
      AND t.client_mutation_id = p_client_mutation_id;

    IF FOUND THEN
      RETURN v_existing;
    END IF;
  END IF;

  IF p_type NOT IN ('INCOME', 'EXPENSE', 'TRANSFER') THEN
    RAISE EXCEPTION 'Invalid transaction type: %', p_type USING ERRCODE = '22023';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be a positive integer in IDR' USING ERRCODE = '22023';
  END IF;

  IF v_fee < 0 OR v_transfer_fee < 0 THEN
    RAISE EXCEPTION 'Fees cannot be negative' USING ERRCODE = '22023';
  END IF;

  -- Validate optional FK ownership explicitly
  IF p_category_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = p_category_id AND c.user_id = v_user_id
    ) THEN
      RAISE EXCEPTION 'Category not found or access denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_envelope_id IS NOT NULL THEN
    IF p_type <> 'EXPENSE' THEN
      RAISE EXCEPTION 'Envelopes can only be linked to EXPENSE transactions' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.envelopes e
      WHERE e.id = p_envelope_id AND e.user_id = v_user_id AND e.is_active = true
    ) THEN
      RAISE EXCEPTION 'Envelope not found, inactive, or access denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Deterministic row locking order to prevent deadlocks
  IF p_type = 'TRANSFER' THEN
    IF p_destination_wallet_id IS NULL OR p_destination_wallet_id = p_wallet_id THEN
      RAISE EXCEPTION 'Transfers require two distinct wallets' USING ERRCODE = '22023';
    END IF;

    IF v_fee <> 0 THEN
      RAISE EXCEPTION 'Use transfer_fee (not fee_amount) for TRANSFER transactions' USING ERRCODE = '22023';
    END IF;

    SELECT COUNT(*) INTO v_locked_count
    FROM (
      SELECT w.id
      FROM public.wallets w
      WHERE w.user_id = v_user_id
        AND w.is_archived = false
        AND w.id IN (p_wallet_id, p_destination_wallet_id)
      ORDER BY w.id
      FOR UPDATE
    ) locked;

    IF v_locked_count <> 2 THEN
      RAISE EXCEPTION 'Source or destination wallet not found, archived, or access denied' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_src_wallet FROM public.wallets WHERE id = p_wallet_id AND user_id = v_user_id;
    SELECT * INTO v_dst_wallet FROM public.wallets WHERE id = p_destination_wallet_id AND user_id = v_user_id;

    v_spend_layer := NULL;
    v_affects_daily_meter := false;
  ELSE
    IF p_destination_wallet_id IS NOT NULL THEN
      RAISE EXCEPTION 'destination_wallet_id is only allowed for TRANSFER transactions' USING ERRCODE = '22023';
    END IF;

    IF v_transfer_fee <> 0 THEN
      RAISE EXCEPTION 'transfer_fee is only allowed for TRANSFER transactions' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_src_wallet
    FROM public.wallets w
    WHERE w.id = p_wallet_id
      AND w.user_id = v_user_id
      AND w.is_archived = false
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Wallet not found, archived, or access denied' USING ERRCODE = '42501';
    END IF;

    IF p_type = 'INCOME' THEN
      IF v_fee <> 0 THEN
        RAISE EXCEPTION 'fee_amount is only allowed for EXPENSE transactions' USING ERRCODE = '22023';
      END IF;
      v_spend_layer := NULL;
      v_affects_daily_meter := false;
    ELSE
      -- EXPENSE
      v_spend_layer := COALESCE(v_spend_layer, 'BASE_NEED');
      IF v_spend_layer NOT IN ('BASE_NEED', 'CONVENIENCE_LEAK') THEN
        RAISE EXCEPTION 'Invalid spend_layer: %', v_spend_layer USING ERRCODE = '22023';
      END IF;

      IF p_envelope_id IS NOT NULL OR v_src_wallet.is_savings_vault THEN
        v_affects_daily_meter := false;
      ELSE
        v_affects_daily_meter := COALESCE(p_affects_daily_meter, true);
      END IF;
    END IF;
  END IF;

  -- Insert ledger entry
  INSERT INTO public.transactions (
    user_id,
    client_mutation_id,
    type,
    wallet_id,
    destination_wallet_id,
    amount,
    fee_amount,
    transfer_fee,
    spend_layer,
    category_id,
    envelope_id,
    bill_instance_id,
    is_reconciliation,
    affects_daily_meter,
    note,
    occurred_at
  )
  VALUES (
    v_user_id,
    p_client_mutation_id,
    p_type,
    p_wallet_id,
    p_destination_wallet_id,
    p_amount,
    v_fee,
    v_transfer_fee,
    v_spend_layer,
    p_category_id,
    p_envelope_id,
    NULL,
    false,
    v_affects_daily_meter,
    p_note,
    COALESCE(p_occurred_at, pg_catalog.now())
  )
  RETURNING * INTO v_tx;

  -- Update wallet balance(s) atomically
  IF p_type = 'INCOME' THEN
    UPDATE public.wallets
    SET current_balance = current_balance + p_amount
    WHERE id = p_wallet_id AND user_id = v_user_id;
  ELSIF p_type = 'EXPENSE' THEN
    UPDATE public.wallets
    SET current_balance = current_balance - (p_amount + v_fee)
    WHERE id = p_wallet_id AND user_id = v_user_id;
  ELSIF p_type = 'TRANSFER' THEN
    UPDATE public.wallets
    SET current_balance = current_balance - (p_amount + v_transfer_fee)
    WHERE id = p_wallet_id AND user_id = v_user_id;

    UPDATE public.wallets
    SET current_balance = current_balance + p_amount
    WHERE id = p_destination_wallet_id AND user_id = v_user_id;
  END IF;

  -- Ensure today's midnight snapshot exists (anchored strictly to 00:00:00 WIB)
  PERFORM public.ensure_daily_snapshot(false);

  RETURN v_tx;
END;
$$;

-- ============================================================================
-- 5. PAY RECURRING BILL ATOMIC (Zero Double-Subtraction + Variance Sweep)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.pay_recurring_bill_atomic(
  p_bill_instance_id UUID,
  p_wallet_id UUID,
  p_actual_paid BIGINT,
  p_fee_amount BIGINT DEFAULT 0,
  p_category_id UUID DEFAULT NULL,
  p_sweep_mode TEXT DEFAULT NULL,
  p_vault_wallet_id UUID DEFAULT NULL,
  p_note TEXT DEFAULT NULL,
  p_occurred_at TIMESTAMPTZ DEFAULT now(),
  p_client_mutation_id UUID DEFAULT NULL
)
RETURNS public.bill_instances
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_existing_tx public.transactions;
  v_existing_instance public.bill_instances;
  v_instance public.bill_instances;
  v_template public.recurring_bills;
  v_settings public.user_settings;
  v_fee BIGINT := COALESCE(p_fee_amount, 0);
  v_total_outflow BIGINT;
  v_variance BIGINT;
  v_category_id UUID;
  v_sweep_mode TEXT;
  v_vault_id UUID;
  v_src_wallet public.wallets;
  v_vault_wallet public.wallets;
  v_locked_count INTEGER;
  v_tx_id UUID;
  v_sweep_tx_id UUID;
  v_occurred TIMESTAMPTZ := COALESCE(p_occurred_at, pg_catalog.now());
  v_updated public.bill_instances;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Idempotency guard
  IF p_client_mutation_id IS NOT NULL THEN
    SELECT * INTO v_existing_tx
    FROM public.transactions t
    WHERE t.user_id = v_user_id
      AND t.client_mutation_id = p_client_mutation_id;

    IF FOUND AND v_existing_tx.bill_instance_id IS NOT NULL THEN
      SELECT * INTO v_existing_instance
      FROM public.bill_instances bi
      WHERE bi.id = v_existing_tx.bill_instance_id
        AND bi.user_id = v_user_id;
      IF FOUND THEN
        RETURN v_existing_instance;
      END IF;
    END IF;
  END IF;

  IF p_actual_paid IS NULL OR p_actual_paid <= 0 THEN
    RAISE EXCEPTION 'actual_paid must be a positive integer in IDR' USING ERRCODE = '22023';
  END IF;

  IF v_fee < 0 THEN
    RAISE EXCEPTION 'fee_amount cannot be negative' USING ERRCODE = '22023';
  END IF;

  -- Lock bill instance and validate ownership
  SELECT * INTO v_instance
  FROM public.bill_instances bi
  WHERE bi.id = p_bill_instance_id
    AND bi.user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bill instance not found or access denied' USING ERRCODE = '42501';
  END IF;

  IF v_instance.status <> 'UPCOMING' THEN
    RAISE EXCEPTION 'Bill instance is already %', v_instance.status USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_template
  FROM public.recurring_bills rb
  WHERE rb.id = v_instance.recurring_bill_id
    AND rb.user_id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recurring bill template not found or access denied' USING ERRCODE = '42501';
  END IF;

  v_settings := public.ensure_user_bootstrap();

  -- Explicit category ownership validation
  v_category_id := COALESCE(p_category_id, v_template.category_id);
  IF v_category_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = v_category_id AND c.user_id = v_user_id
    ) THEN
      RAISE EXCEPTION 'Category not found or access denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Exact fee + variance calculation in BIGINT IDR
  v_total_outflow := p_actual_paid + v_fee;
  v_variance := GREATEST(0::bigint, v_instance.ceiling_amount - v_total_outflow);

  v_sweep_mode := COALESCE(p_sweep_mode, v_settings.bill_variance_sweep_mode, 'RINGFENCE');
  IF v_sweep_mode NOT IN ('RINGFENCE', 'INSTANT_VAULT') THEN
    RAISE EXCEPTION 'Invalid sweep mode: %', v_sweep_mode USING ERRCODE = '22023';
  END IF;

  v_vault_id := COALESCE(p_vault_wallet_id, v_settings.default_savings_vault_id);

  -- Lock wallet(s) in deterministic order and explicitly validate ownership
  IF v_variance > 0 AND v_sweep_mode = 'INSTANT_VAULT' THEN
    IF v_vault_id IS NULL OR v_vault_id = p_wallet_id THEN
      RAISE EXCEPTION 'INSTANT_VAULT sweep requires a valid Savings Vault wallet distinct from source wallet'
        USING ERRCODE = '22023';
    END IF;

    SELECT COUNT(*) INTO v_locked_count
    FROM (
      SELECT w.id
      FROM public.wallets w
      WHERE w.user_id = v_user_id
        AND w.is_archived = false
        AND w.id IN (p_wallet_id, v_vault_id)
      ORDER BY w.id
      FOR UPDATE
    ) locked;

    IF v_locked_count <> 2 THEN
      RAISE EXCEPTION 'Source wallet or Savings Vault wallet not found, archived, or access denied'
        USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_src_wallet FROM public.wallets WHERE id = p_wallet_id AND user_id = v_user_id;
    SELECT * INTO v_vault_wallet FROM public.wallets WHERE id = v_vault_id AND user_id = v_user_id;

    IF v_src_wallet.is_savings_vault THEN
      RAISE EXCEPTION 'Bill payment source wallet must be a liquid wallet, not a Savings Vault'
        USING ERRCODE = '22023';
    END IF;

    IF NOT v_vault_wallet.is_savings_vault THEN
      RAISE EXCEPTION 'Target sweep wallet must have is_savings_vault = true'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT * INTO v_src_wallet
    FROM public.wallets w
    WHERE w.id = p_wallet_id
      AND w.user_id = v_user_id
      AND w.is_archived = false
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Source wallet not found, archived, or access denied' USING ERRCODE = '42501';
    END IF;

    IF v_src_wallet.is_savings_vault THEN
      RAISE EXCEPTION 'Bill payment source wallet must be a liquid wallet, not a Savings Vault'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Ensure today's snapshot exists prior to mutating (anchored at 00:00:00 WIB)
  PERFORM public.ensure_daily_snapshot(false);

  -- 1. Insert linked EXPENSE transaction (storing fee in fee_amount, excluded from daily meal meter)
  INSERT INTO public.transactions (
    user_id,
    client_mutation_id,
    type,
    wallet_id,
    amount,
    fee_amount,
    transfer_fee,
    spend_layer,
    category_id,
    bill_instance_id,
    is_reconciliation,
    affects_daily_meter,
    note,
    occurred_at
  )
  VALUES (
    v_user_id,
    p_client_mutation_id,
    'EXPENSE',
    p_wallet_id,
    p_actual_paid,
    v_fee,
    0,
    'BASE_NEED',
    v_category_id,
    p_bill_instance_id,
    false,
    false,
    COALESCE(p_note, v_template.name),
    v_occurred
  )
  RETURNING id INTO v_tx_id;

  -- 2. Deduct actual_paid + fee_amount from source liquid wallet
  UPDATE public.wallets
  SET current_balance = current_balance - v_total_outflow
  WHERE id = p_wallet_id AND user_id = v_user_id;

  -- 3. Mark bill instance PAID atomically
  UPDATE public.bill_instances
  SET
    status = 'PAID',
    actual_paid = v_total_outflow,
    variance_amount = v_variance,
    paid_transaction_id = v_tx_id,
    paid_at = v_occurred
  WHERE id = p_bill_instance_id AND user_id = v_user_id
  RETURNING * INTO v_updated;

  -- 4. Route unused ceiling variance to Savings (never into Daily Safe-to-Spend)
  IF v_variance > 0 THEN
    IF v_sweep_mode = 'INSTANT_VAULT' THEN
      INSERT INTO public.transactions (
        user_id,
        type,
        wallet_id,
        destination_wallet_id,
        amount,
        fee_amount,
        transfer_fee,
        is_reconciliation,
        affects_daily_meter,
        note,
        occurred_at
      )
      VALUES (
        v_user_id,
        'TRANSFER',
        p_wallet_id,
        v_vault_id,
        v_variance,
        0,
        0,
        false,
        false,
        'Bill variance sweep: ' || v_template.name,
        v_occurred
      )
      RETURNING id INTO v_sweep_tx_id;

      UPDATE public.wallets
      SET current_balance = current_balance - v_variance
      WHERE id = p_wallet_id AND user_id = v_user_id;

      UPDATE public.wallets
      SET current_balance = current_balance + v_variance
      WHERE id = v_vault_id AND user_id = v_user_id;

      INSERT INTO public.savings_sweeps (
        user_id,
        bill_instance_id,
        amount,
        status,
        transfer_transaction_id,
        transferred_at
      )
      VALUES (
        v_user_id,
        p_bill_instance_id,
        v_variance,
        'TRANSFERRED',
        v_sweep_tx_id,
        v_occurred
      );
    ELSE
      INSERT INTO public.savings_sweeps (
        user_id,
        bill_instance_id,
        amount,
        status
      )
      VALUES (
        v_user_id,
        p_bill_instance_id,
        v_variance,
        'RINGFENCED'
      );
    END IF;
  END IF;

  RETURN v_updated;
END;
$$;

-- ============================================================================
-- 6. CONFIRM SAVINGS SWEEP ATOMIC (1-Tap Move Ring-Fenced Cash to Vault)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.confirm_savings_sweep_atomic(
  p_sweep_id UUID,
  p_source_wallet_id UUID,
  p_vault_wallet_id UUID,
  p_transfer_fee BIGINT DEFAULT 0,
  p_occurred_at TIMESTAMPTZ DEFAULT now(),
  p_client_mutation_id UUID DEFAULT NULL
)
RETURNS public.savings_sweeps
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_sweep public.savings_sweeps;
  v_src_wallet public.wallets;
  v_vault_wallet public.wallets;
  v_locked_count INTEGER;
  v_fee BIGINT := COALESCE(p_transfer_fee, 0);
  v_occurred TIMESTAMPTZ := COALESCE(p_occurred_at, pg_catalog.now());
  v_tx_id UUID;
  v_updated public.savings_sweeps;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF v_fee < 0 THEN
    RAISE EXCEPTION 'transfer_fee cannot be negative' USING ERRCODE = '22023';
  END IF;

  IF p_source_wallet_id IS NULL OR p_vault_wallet_id IS NULL OR p_source_wallet_id = p_vault_wallet_id THEN
    RAISE EXCEPTION 'Source liquid wallet and target Savings Vault must be distinct' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_sweep
  FROM public.savings_sweeps ss
  WHERE ss.id = p_sweep_id
    AND ss.user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Savings sweep not found or access denied' USING ERRCODE = '42501';
  END IF;

  IF v_sweep.status <> 'RINGFENCED' THEN
    RAISE EXCEPTION 'Savings sweep is already %', v_sweep.status USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*) INTO v_locked_count
  FROM (
    SELECT w.id
    FROM public.wallets w
    WHERE w.user_id = v_user_id
      AND w.is_archived = false
      AND w.id IN (p_source_wallet_id, p_vault_wallet_id)
    ORDER BY w.id
    FOR UPDATE
  ) locked;

  IF v_locked_count <> 2 THEN
    RAISE EXCEPTION 'Source wallet or Savings Vault not found, archived, or access denied' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_src_wallet FROM public.wallets WHERE id = p_source_wallet_id AND user_id = v_user_id;
  SELECT * INTO v_vault_wallet FROM public.wallets WHERE id = p_vault_wallet_id AND user_id = v_user_id;

  IF v_src_wallet.is_savings_vault THEN
    RAISE EXCEPTION 'Source wallet must be a liquid wallet' USING ERRCODE = '22023';
  END IF;

  IF NOT v_vault_wallet.is_savings_vault THEN
    RAISE EXCEPTION 'Target wallet must have is_savings_vault = true' USING ERRCODE = '22023';
  END IF;

  PERFORM public.ensure_daily_snapshot(false);

  INSERT INTO public.transactions (
    user_id,
    client_mutation_id,
    type,
    wallet_id,
    destination_wallet_id,
    amount,
    fee_amount,
    transfer_fee,
    is_reconciliation,
    affects_daily_meter,
    note,
    occurred_at
  )
  VALUES (
    v_user_id,
    p_client_mutation_id,
    'TRANSFER',
    p_source_wallet_id,
    p_vault_wallet_id,
    v_sweep.amount,
    0,
    v_fee,
    false,
    false,
    'Savings sweep transfer to vault',
    v_occurred
  )
  RETURNING id INTO v_tx_id;

  UPDATE public.wallets
  SET current_balance = current_balance - (v_sweep.amount + v_fee)
  WHERE id = p_source_wallet_id AND user_id = v_user_id;

  UPDATE public.wallets
  SET current_balance = current_balance + v_sweep.amount
  WHERE id = p_vault_wallet_id AND user_id = v_user_id;

  UPDATE public.savings_sweeps
  SET
    status = 'TRANSFERRED',
    transfer_transaction_id = v_tx_id,
    transferred_at = v_occurred
  WHERE id = p_sweep_id AND user_id = v_user_id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

-- ============================================================================
-- 7. RECONCILE WALLET ATOMIC (1-Tap Quick Sync + Optional Envelope Assignment)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.reconcile_wallet_atomic(
  p_wallet_id UUID,
  p_actual_balance BIGINT,
  p_affects_daily_meter BOOLEAN DEFAULT false,
  p_envelope_id UUID DEFAULT NULL,
  p_note TEXT DEFAULT NULL,
  p_occurred_at TIMESTAMPTZ DEFAULT now(),
  p_client_mutation_id UUID DEFAULT NULL
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_existing public.transactions;
  v_wallet public.wallets;
  v_delta BIGINT;
  v_cat_id UUID;
  v_affects_meter BOOLEAN;
  v_spend_layer TEXT;
  v_tx public.transactions;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_client_mutation_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.transactions t
    WHERE t.user_id = v_user_id
      AND t.client_mutation_id = p_client_mutation_id;

    IF FOUND THEN
      RETURN v_existing;
    END IF;
  END IF;

  IF p_actual_balance IS NULL THEN
    RAISE EXCEPTION 'actual_balance is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_wallet
  FROM public.wallets w
  WHERE w.id = p_wallet_id
    AND w.user_id = v_user_id
    AND w.is_archived = false
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Wallet not found, archived, or access denied' USING ERRCODE = '42501';
  END IF;

  v_delta := p_actual_balance - v_wallet.current_balance;

  -- Already in sync; no ledger entry needed
  IF v_delta = 0 THEN
    RETURN NULL;
  END IF;

  -- Locate system reconciliation category if present
  SELECT c.id INTO v_cat_id
  FROM public.categories c
  WHERE c.user_id = v_user_id
    AND lower(btrim(c.name)) = 'uncounted restock / micro-leak'
  LIMIT 1;

  IF v_delta < 0 THEN
    -- Validate optional envelope ownership for unlogged restocks (e.g., Water & Toiletries)
    IF p_envelope_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.envelopes e
        WHERE e.id = p_envelope_id
          AND e.user_id = v_user_id
          AND e.is_active = true
      ) THEN
        RAISE EXCEPTION 'Envelope not found, inactive, or access denied' USING ERRCODE = '42501';
      END IF;

      -- Assigned to an envelope -> never double-penalizes daily meter or Free Pool
      v_affects_meter := false;
      v_spend_layer := 'BASE_NEED';
    ELSE
      IF v_wallet.is_savings_vault THEN
        v_affects_meter := false;
      ELSE
        v_affects_meter := COALESCE(p_affects_daily_meter, false);
      END IF;
      v_spend_layer := 'CONVENIENCE_LEAK';
    END IF;

    INSERT INTO public.transactions (
      user_id,
      client_mutation_id,
      type,
      wallet_id,
      amount,
      fee_amount,
      transfer_fee,
      spend_layer,
      category_id,
      envelope_id,
      is_reconciliation,
      affects_daily_meter,
      note,
      occurred_at
    )
    VALUES (
      v_user_id,
      p_client_mutation_id,
      'EXPENSE',
      p_wallet_id,
      ABS(v_delta),
      0,
      0,
      v_spend_layer,
      v_cat_id,
      p_envelope_id,
      true,
      v_affects_meter,
      COALESCE(p_note, 'Quick Sync: Uncounted Restock / Micro-Leak'),
      COALESCE(p_occurred_at, pg_catalog.now())
    )
    RETURNING * INTO v_tx;
  ELSE
    -- Positive discrepancy (actual > tracked)
    IF p_envelope_id IS NOT NULL THEN
      RAISE EXCEPTION 'Envelope assignment is only allowed for negative Quick Sync adjustments'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.transactions (
      user_id,
      client_mutation_id,
      type,
      wallet_id,
      amount,
      fee_amount,
      transfer_fee,
      spend_layer,
      category_id,
      envelope_id,
      is_reconciliation,
      affects_daily_meter,
      note,
      occurred_at
    )
    VALUES (
      v_user_id,
      p_client_mutation_id,
      'INCOME',
      p_wallet_id,
      v_delta,
      0,
      0,
      NULL,
      v_cat_id,
      NULL,
      true,
      false,
      COALESCE(p_note, 'Quick Sync: Positive Balance Adjustment'),
      COALESCE(p_occurred_at, pg_catalog.now())
    )
    RETURNING * INTO v_tx;
  END IF;

  UPDATE public.wallets
  SET current_balance = p_actual_balance
  WHERE id = p_wallet_id AND user_id = v_user_id;

  PERFORM public.ensure_daily_snapshot(false);

  RETURN v_tx;
END;
$$;

-- ============================================================================
-- 8. DELETE TRANSACTION ATOMIC (Full Balance, Bill & Sweep Reversal)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.delete_transaction_atomic(
  p_transaction_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_tx public.transactions;
  v_sweep public.savings_sweeps;
  v_bill public.bill_instances;
  v_locked_count INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_tx
  FROM public.transactions t
  WHERE t.id = p_transaction_id
    AND t.user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found or access denied' USING ERRCODE = '42501';
  END IF;

  -- If this transaction settled a ring-fenced savings sweep, revert sweep back to RINGFENCED
  SELECT * INTO v_sweep
  FROM public.savings_sweeps ss
  WHERE ss.transfer_transaction_id = p_transaction_id
    AND ss.user_id = v_user_id
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.savings_sweeps
    SET
      status = 'RINGFENCED',
      transfer_transaction_id = NULL,
      transferred_at = NULL
    WHERE id = v_sweep.id AND user_id = v_user_id;
  END IF;

  -- If this transaction settled a recurring bill, revert bill & ring-fenced variance atomically
  IF v_tx.bill_instance_id IS NOT NULL THEN
    SELECT * INTO v_bill
    FROM public.bill_instances bi
    WHERE bi.id = v_tx.bill_instance_id
      AND bi.user_id = v_user_id
    FOR UPDATE;

    IF FOUND THEN
      IF EXISTS (
        SELECT 1 FROM public.savings_sweeps ss
        WHERE ss.bill_instance_id = v_bill.id
          AND ss.user_id = v_user_id
          AND ss.status = 'TRANSFERRED'
      ) THEN
        RAISE EXCEPTION 'Delete the linked savings sweep vault transfer before reversing this bill payment'
          USING ERRCODE = '22023';
      END IF;

      DELETE FROM public.savings_sweeps
      WHERE bill_instance_id = v_bill.id
        AND user_id = v_user_id
        AND status = 'RINGFENCED';

      UPDATE public.bill_instances
      SET
        status = 'UPCOMING',
        actual_paid = NULL,
        variance_amount = 0,
        paid_transaction_id = NULL,
        paid_at = NULL
      WHERE id = v_bill.id AND user_id = v_user_id;
    END IF;
  END IF;

  -- Lock affected wallet(s) in deterministic order and reverse exact balance delta
  IF v_tx.type = 'TRANSFER' THEN
    SELECT COUNT(*) INTO v_locked_count
    FROM (
      SELECT w.id
      FROM public.wallets w
      WHERE w.user_id = v_user_id
        AND w.id IN (v_tx.wallet_id, v_tx.destination_wallet_id)
      ORDER BY w.id
      FOR UPDATE
    ) locked;

    UPDATE public.wallets
    SET current_balance = current_balance + (v_tx.amount + v_tx.transfer_fee)
    WHERE id = v_tx.wallet_id AND user_id = v_user_id;

    UPDATE public.wallets
    SET current_balance = current_balance - v_tx.amount
    WHERE id = v_tx.destination_wallet_id AND user_id = v_user_id;
  ELSIF v_tx.type = 'EXPENSE' THEN
    PERFORM 1 FROM public.wallets WHERE id = v_tx.wallet_id AND user_id = v_user_id FOR UPDATE;
    UPDATE public.wallets
    SET current_balance = current_balance + (v_tx.amount + v_tx.fee_amount)
    WHERE id = v_tx.wallet_id AND user_id = v_user_id;
  ELSIF v_tx.type = 'INCOME' THEN
    PERFORM 1 FROM public.wallets WHERE id = v_tx.wallet_id AND user_id = v_user_id FOR UPDATE;
    UPDATE public.wallets
    SET current_balance = current_balance - v_tx.amount
    WHERE id = v_tx.wallet_id AND user_id = v_user_id;
  END IF;

  DELETE FROM public.transactions
  WHERE id = p_transaction_id AND user_id = v_user_id;

  RETURN true;
END;
$$;

-- ============================================================================
-- FUNCTION EXECUTE PRIVILEGES (Strictly authenticated only; zero anon access)
-- ============================================================================
REVOKE ALL ON FUNCTION public.get_wib_today() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_wib_today() TO authenticated;

REVOKE ALL ON FUNCTION public.get_budget_cycle_bounds(DATE, SMALLINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_budget_cycle_bounds(DATE, SMALLINT) TO authenticated;

REVOKE ALL ON FUNCTION public.resolve_bill_due_date(SMALLINT, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_bill_due_date(SMALLINT, DATE, DATE) TO authenticated;

REVOKE ALL ON FUNCTION public.ensure_user_bootstrap() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_user_bootstrap() TO authenticated;

REVOKE ALL ON FUNCTION public.ensure_daily_snapshot(BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_daily_snapshot(BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.create_transaction_atomic(TEXT, UUID, BIGINT, UUID, BIGINT, BIGINT, TEXT, UUID, UUID, TEXT, TIMESTAMPTZ, UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_transaction_atomic(TEXT, UUID, BIGINT, UUID, BIGINT, BIGINT, TEXT, UUID, UUID, TEXT, TIMESTAMPTZ, UUID, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.pay_recurring_bill_atomic(UUID, UUID, BIGINT, BIGINT, UUID, TEXT, UUID, TEXT, TIMESTAMPTZ, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pay_recurring_bill_atomic(UUID, UUID, BIGINT, BIGINT, UUID, TEXT, UUID, TEXT, TIMESTAMPTZ, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.confirm_savings_sweep_atomic(UUID, UUID, UUID, BIGINT, TIMESTAMPTZ, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_savings_sweep_atomic(UUID, UUID, UUID, BIGINT, TIMESTAMPTZ, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.reconcile_wallet_atomic(UUID, BIGINT, BOOLEAN, UUID, TEXT, TIMESTAMPTZ, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconcile_wallet_atomic(UUID, BIGINT, BOOLEAN, UUID, TEXT, TIMESTAMPTZ, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_transaction_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_transaction_atomic(UUID) TO authenticated;

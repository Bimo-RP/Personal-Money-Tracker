-- Phase 2 Migration 3: Safeguards in pay_recurring_bill_atomic
-- 1. variance_amount = GREATEST(0, ceiling_amount - (p_actual_paid + p_fee_amount)),
--    absorbing bill admin fees within ceiling while storing fee_amount in transactions.
-- 2. If bill_variance_sweep_mode = 'INSTANT_VAULT' and default_savings_vault_id is NULL
--    or archived, gracefully fall back to creating a RINGFENCED savings_sweeps row
--    instead of failing (while still strictly rejecting cross-user FK spoofing).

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
  v_effective_sweep_mode TEXT;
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

  -- Safeguard #1: absorb bill admin fee within bill ceiling while tracking fee in transactions.fee_amount
  v_total_outflow := p_actual_paid + v_fee;
  v_variance := GREATEST(0::bigint, v_instance.ceiling_amount - v_total_outflow);

  v_sweep_mode := COALESCE(p_sweep_mode, v_settings.bill_variance_sweep_mode, 'RINGFENCE');
  IF v_sweep_mode NOT IN ('RINGFENCE', 'INSTANT_VAULT') THEN
    RAISE EXCEPTION 'Invalid sweep mode: %', v_sweep_mode USING ERRCODE = '22023';
  END IF;

  -- Validate explicit p_vault_wallet_id ownership to prevent cross-user FK spoofing
  IF p_vault_wallet_id IS NOT NULL THEN
    SELECT * INTO v_vault_wallet
    FROM public.wallets w
    WHERE w.id = p_vault_wallet_id
      AND w.user_id = v_user_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Savings Vault wallet not found or access denied' USING ERRCODE = '42501';
    END IF;

    IF NOT v_vault_wallet.is_savings_vault THEN
      RAISE EXCEPTION 'Target sweep wallet must have is_savings_vault = true' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_vault_id := COALESCE(p_vault_wallet_id, v_settings.default_savings_vault_id);
  v_effective_sweep_mode := v_sweep_mode;

  -- Safeguard #2: if INSTANT_VAULT is requested but target/default vault is NULL, same as source,
  -- missing, non-vault, or archived, gracefully fall back to RINGFENCE instead of failing.
  IF v_variance > 0 AND v_effective_sweep_mode = 'INSTANT_VAULT' THEN
    IF v_vault_id IS NULL OR v_vault_id = p_wallet_id THEN
      v_effective_sweep_mode := 'RINGFENCE';
    ELSE
      SELECT * INTO v_vault_wallet
      FROM public.wallets w
      WHERE w.id = v_vault_id
        AND w.user_id = v_user_id
        AND w.is_savings_vault = true
        AND w.is_archived = false;

      IF NOT FOUND THEN
        v_effective_sweep_mode := 'RINGFENCE';
      END IF;
    END IF;
  END IF;

  -- Lock wallet(s) in deterministic order and explicitly validate ownership
  IF v_variance > 0 AND v_effective_sweep_mode = 'INSTANT_VAULT' THEN
    SELECT COUNT(*) INTO v_locked_count
    FROM (
      SELECT w.id
      FROM public.wallets w
      WHERE w.user_id = v_user_id
        AND w.id IN (p_wallet_id, v_vault_id)
      ORDER BY w.id
      FOR UPDATE
    ) locked;

    SELECT * INTO v_src_wallet
    FROM public.wallets
    WHERE id = p_wallet_id AND user_id = v_user_id AND is_archived = false;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Source wallet not found, archived, or access denied' USING ERRCODE = '42501';
    END IF;

    IF v_src_wallet.is_savings_vault THEN
      RAISE EXCEPTION 'Bill payment source wallet must be a liquid wallet, not a Savings Vault'
        USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_vault_wallet
    FROM public.wallets
    WHERE id = v_vault_id
      AND user_id = v_user_id
      AND is_savings_vault = true
      AND is_archived = false;

    -- Re-check under row lock in case vault was archived concurrently
    IF NOT FOUND OR v_locked_count <> 2 THEN
      v_effective_sweep_mode := 'RINGFENCE';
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
    IF v_effective_sweep_mode = 'INSTANT_VAULT' THEN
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

REVOKE ALL ON FUNCTION public.pay_recurring_bill_atomic(UUID, UUID, BIGINT, BIGINT, UUID, TEXT, UUID, TEXT, TIMESTAMPTZ, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pay_recurring_bill_atomic(UUID, UUID, BIGINT, BIGINT, UUID, TEXT, UUID, TEXT, TIMESTAMPTZ, UUID) TO authenticated;

-- Phase 2 Migration 4: Refine reconcile_wallet_atomic
-- - Always validate p_envelope_id ownership when provided (prevents cross-user FK spoofing).
-- - On negative adjustment (EXPENSE): store p_envelope_id and force affects_daily_meter = false when set.
-- - On positive adjustment (INCOME): force envelope_id = NULL cleanly instead of erroring.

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

  -- Explicitly validate optional envelope ownership regardless of delta sign
  IF p_envelope_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.envelopes e
      WHERE e.id = p_envelope_id
        AND e.user_id = v_user_id
        AND e.is_active = true
    ) THEN
      RAISE EXCEPTION 'Envelope not found, inactive, or access denied' USING ERRCODE = '42501';
    END IF;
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
    IF p_envelope_id IS NOT NULL THEN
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
    -- Positive discrepancy (actual > tracked): force envelope_id = NULL on INCOME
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

REVOKE ALL ON FUNCTION public.reconcile_wallet_atomic(UUID, BIGINT, BOOLEAN, UUID, TEXT, TIMESTAMPTZ, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconcile_wallet_atomic(UUID, BIGINT, BOOLEAN, UUID, TEXT, TIMESTAMPTZ, UUID) TO authenticated;

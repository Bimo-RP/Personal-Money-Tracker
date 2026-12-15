-- Dismiss Ring-Fenced Bill Savings Sweep
-- 1. Expand public.savings_sweeps status CHECK constraint to ('RINGFENCED', 'TRANSFERRED', 'DISMISSED')
--    and add dismissed_at TIMESTAMPTZ NULL.
-- 2. Add atomic SECURITY INVOKER RPC public.dismiss_savings_sweep_atomic(p_sweep_id UUID):
--    - Verifies (SELECT auth.uid()) = user_id and locks row FOR UPDATE.
--    - Requires status = 'RINGFENCED' (rejects already TRANSFERRED or DISMISSED rows cleanly).
--    - Marks status = 'DISMISSED' and dismissed_at = pg_catalog.now() WITHOUT touching wallet balances
--      or creating any transaction.
--    - Sets variance_amount = 0 on the linked bill_instances row so the settled bill card no longer
--      displays "Swept Rp ...".
-- 3. Update public.delete_transaction_atomic so voiding a settled bill payment also cleans up
--    'DISMISSED' sweeps (same as 'RINGFENCED'), while still blocking deletion if 'TRANSFERRED'.
-- 4. Confirmed: public.ensure_daily_snapshot only reserves status = 'RINGFENCED' sweeps (plus
--    same-day TRANSFERRED rollback for midnight-anchor parity) and never reserves 'DISMISSED' sweeps.

ALTER TABLE public.savings_sweeps
  DROP CONSTRAINT IF EXISTS savings_sweeps_status_check;

ALTER TABLE public.savings_sweeps
  ADD CONSTRAINT savings_sweeps_status_check
  CHECK (status IN ('RINGFENCED', 'TRANSFERRED', 'DISMISSED'));

ALTER TABLE public.savings_sweeps
  ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ NULL;

-- ============================================================================
-- DISMISS SAVINGS SWEEP ATOMIC (Leave Saved Remainder in Payment Wallet)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.dismiss_savings_sweep_atomic(
  p_sweep_id UUID
)
RETURNS public.savings_sweeps
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := (SELECT auth.uid());
  v_bill_instance_id UUID;
  v_sweep public.savings_sweeps;
  v_updated public.savings_sweeps;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_sweep_id IS NULL THEN
    RAISE EXCEPTION 'p_sweep_id is required' USING ERRCODE = '22023';
  END IF;

  -- Lock bill_instances before savings_sweeps (matching delete_transaction_atomic lock order)
  SELECT ss.bill_instance_id INTO v_bill_instance_id
  FROM public.savings_sweeps ss
  WHERE ss.id = p_sweep_id
    AND ss.user_id = v_user_id;

  IF v_bill_instance_id IS NOT NULL THEN
    PERFORM 1
    FROM public.bill_instances bi
    WHERE bi.id = v_bill_instance_id
      AND bi.user_id = v_user_id
    FOR UPDATE;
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

  -- Mark DISMISSED without altering any wallet balance or creating any transaction
  UPDATE public.savings_sweeps
  SET
    status = 'DISMISSED',
    dismissed_at = pg_catalog.now()
  WHERE id = p_sweep_id
    AND user_id = v_user_id
  RETURNING * INTO v_updated;

  -- Clear settled bill variance display so the bill card no longer shows "Swept Rp ..."
  IF v_sweep.bill_instance_id IS NOT NULL THEN
    UPDATE public.bill_instances
    SET variance_amount = 0
    WHERE id = v_sweep.bill_instance_id
      AND user_id = v_user_id;
  END IF;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.dismiss_savings_sweep_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dismiss_savings_sweep_atomic(UUID) TO authenticated;

-- ============================================================================
-- UPDATE DELETE TRANSACTION ATOMIC (Clean up RINGFENCED and DISMISSED sweeps)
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
  v_user_id UUID := (SELECT auth.uid());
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
      transferred_at = NULL,
      dismissed_at = NULL
    WHERE id = v_sweep.id AND user_id = v_user_id;
  END IF;

  -- If this transaction settled a recurring bill, revert bill & non-transferred sweeps atomically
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
        AND status IN ('RINGFENCED', 'DISMISSED');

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

REVOKE ALL ON FUNCTION public.delete_transaction_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_transaction_atomic(UUID) TO authenticated;

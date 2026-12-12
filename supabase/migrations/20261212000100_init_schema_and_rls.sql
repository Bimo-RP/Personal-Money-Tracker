-- Phase 2 Migration 1: Core Schema, Constraints, Indexes, RLS Policies & User Bootstrap
-- Guardrails:
-- - All monetary amounts stored as BIGINT in Indonesian Rupiah (IDR). Never FLOAT/DOUBLE.
-- - RLS enabled on EVERY user-owned table with explicit SELECT/INSERT/UPDATE/DELETE policies TO authenticated.
-- - Private schema isolates SECURITY DEFINER trigger functions from the exposed Data API.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

-- Shared updated_at trigger function (RETURNS TRIGGER is never exposed by PostgREST)
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO authenticated;

-- ============================================================================
-- 1. WALLETS (Liquid Wallets & Hidden Savings Vaults)
-- ============================================================================
CREATE TABLE public.wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  wallet_type TEXT NOT NULL CHECK (wallet_type IN ('BANK', 'E_WALLET', 'CASH')),
  current_balance BIGINT NOT NULL DEFAULT 0,
  is_savings_vault BOOLEAN NOT NULL DEFAULT false,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_wallets_user_active_vault
  ON public.wallets (user_id, is_archived, is_savings_vault, sort_order);

CREATE TRIGGER trg_wallets_updated_at
  BEFORE UPDATE ON public.wallets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. USER SETTINGS (Timezone, Cycle Start Day, Sweep Preferences)
-- ============================================================================
CREATE TABLE public.user_settings (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta' CHECK (timezone = 'Asia/Jakarta'),
  cycle_start_day SMALLINT NOT NULL DEFAULT 1 CHECK (cycle_start_day BETWEEN 1 AND 28),
  default_savings_vault_id UUID NULL REFERENCES public.wallets(id) ON DELETE SET NULL,
  bill_variance_sweep_mode TEXT NOT NULL DEFAULT 'RINGFENCE'
    CHECK (bill_variance_sweep_mode IN ('RINGFENCE', 'INSTANT_VAULT')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_user_settings_default_vault
  ON public.user_settings (default_savings_vault_id)
  WHERE default_savings_vault_id IS NOT NULL;

CREATE TRIGGER trg_user_settings_updated_at
  BEFORE UPDATE ON public.user_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. CATEGORIES (Dual-Layer Default Tagging)
-- ============================================================================
CREATE TABLE public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  default_spend_layer TEXT NULL CHECK (default_spend_layer IN ('BASE_NEED', 'CONVENIENCE_LEAK')),
  is_system BOOLEAN NOT NULL DEFAULT false,
  icon TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_categories_user_lower_name
  ON public.categories (user_id, lower(btrim(name)));

CREATE TRIGGER trg_categories_updated_at
  BEFORE UPDATE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. ENVELOPES (Resetting Buffers, Hard Monthly Caps, optional Sinking Funds)
-- ============================================================================
CREATE TABLE public.envelopes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  envelope_type TEXT NOT NULL CHECK (envelope_type IN ('RESETTING_BUFFER', 'HARD_CAP', 'SINKING_FUND')),
  monthly_allocation BIGINT NOT NULL CHECK (monthly_allocation > 0),
  rollover_unused_to_savings BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_envelopes_user_active
  ON public.envelopes (user_id, is_active, sort_order);

CREATE TRIGGER trg_envelopes_updated_at
  BEFORE UPDATE ON public.envelopes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. RECURRING BILLS (Ceiling Bills & Scheduled Future Bills)
-- ============================================================================
CREATE TABLE public.recurring_bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  ceiling_amount BIGINT NOT NULL CHECK (ceiling_amount > 0),
  billing_day SMALLINT NOT NULL CHECK (billing_day BETWEEN 1 AND 31),
  start_date DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date),
  end_date DATE NULL CHECK (end_date IS NULL OR end_date >= start_date),
  default_wallet_id UUID NULL REFERENCES public.wallets(id) ON DELETE SET NULL,
  category_id UUID NULL REFERENCES public.categories(id) ON DELETE SET NULL,
  is_variable BOOLEAN NOT NULL DEFAULT false,
  is_auto_debit BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_recurring_bills_user_active
  ON public.recurring_bills (user_id, is_active, start_date);
CREATE INDEX idx_recurring_bills_default_wallet
  ON public.recurring_bills (default_wallet_id)
  WHERE default_wallet_id IS NOT NULL;
CREATE INDEX idx_recurring_bills_category
  ON public.recurring_bills (category_id)
  WHERE category_id IS NOT NULL;

CREATE TRIGGER trg_recurring_bills_updated_at
  BEFORE UPDATE ON public.recurring_bills
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 6. BILL INSTANCES (Per-Cycle Obligations & Variance Tracking)
-- ============================================================================
CREATE TABLE public.bill_instances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recurring_bill_id UUID NOT NULL REFERENCES public.recurring_bills(id) ON DELETE CASCADE,
  cycle_key TEXT NOT NULL CHECK (cycle_key ~ '^\d{4}-\d{2}$'),
  due_date DATE NOT NULL,
  ceiling_amount BIGINT NOT NULL CHECK (ceiling_amount > 0),
  actual_paid BIGINT NULL CHECK (actual_paid IS NULL OR actual_paid >= 0),
  variance_amount BIGINT NOT NULL DEFAULT 0 CHECK (variance_amount >= 0),
  status TEXT NOT NULL DEFAULT 'UPCOMING' CHECK (status IN ('UPCOMING', 'PAID', 'SKIPPED')),
  paid_transaction_id UUID NULL,
  paid_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_bill_instances_bill_cycle UNIQUE (recurring_bill_id, cycle_key)
);

CREATE INDEX idx_bill_instances_user_cycle_status
  ON public.bill_instances (user_id, cycle_key, status);
CREATE INDEX idx_bill_instances_recurring_bill
  ON public.bill_instances (recurring_bill_id);

CREATE TRIGGER trg_bill_instances_updated_at
  BEFORE UPDATE ON public.bill_instances
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 7. TRANSACTIONS (Unified Atomic Ledger: INCOME, EXPENSE, TRANSFER)
-- ============================================================================
CREATE TABLE public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_mutation_id UUID NULL,
  type TEXT NOT NULL CHECK (type IN ('INCOME', 'EXPENSE', 'TRANSFER')),
  wallet_id UUID NOT NULL REFERENCES public.wallets(id) ON DELETE RESTRICT,
  destination_wallet_id UUID NULL REFERENCES public.wallets(id) ON DELETE RESTRICT,
  amount BIGINT NOT NULL CHECK (amount > 0),
  fee_amount BIGINT NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  transfer_fee BIGINT NOT NULL DEFAULT 0 CHECK (transfer_fee >= 0),
  spend_layer TEXT NULL CHECK (spend_layer IN ('BASE_NEED', 'CONVENIENCE_LEAK')),
  category_id UUID NULL REFERENCES public.categories(id) ON DELETE SET NULL,
  envelope_id UUID NULL REFERENCES public.envelopes(id) ON DELETE SET NULL,
  bill_instance_id UUID NULL REFERENCES public.bill_instances(id) ON DELETE SET NULL,
  is_reconciliation BOOLEAN NOT NULL DEFAULT false,
  affects_daily_meter BOOLEAN NOT NULL DEFAULT true,
  note TEXT NULL CHECK (note IS NULL OR char_length(note) <= 240),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Structural integrity constraints
  CONSTRAINT chk_tx_transfer_wallets CHECK (
    (type = 'TRANSFER' AND destination_wallet_id IS NOT NULL AND destination_wallet_id <> wallet_id)
    OR (type <> 'TRANSFER' AND destination_wallet_id IS NULL)
  ),
  CONSTRAINT chk_tx_expense_only_fields CHECK (
    type = 'EXPENSE'
    OR (fee_amount = 0 AND spend_layer IS NULL AND envelope_id IS NULL AND bill_instance_id IS NULL)
  ),
  CONSTRAINT chk_tx_transfer_fee_only CHECK (
    type = 'TRANSFER' OR transfer_fee = 0
  ),
  CONSTRAINT chk_tx_mutually_exclusive_links CHECK (
    NOT (envelope_id IS NOT NULL AND bill_instance_id IS NOT NULL)
  )
);

-- Link bill_instances.paid_transaction_id now that public.transactions exists
ALTER TABLE public.bill_instances
  ADD CONSTRAINT fk_bill_instances_paid_transaction
  FOREIGN KEY (paid_transaction_id) REFERENCES public.transactions(id) ON DELETE SET NULL;

CREATE INDEX idx_bill_instances_paid_transaction
  ON public.bill_instances (paid_transaction_id)
  WHERE paid_transaction_id IS NOT NULL;

-- Idempotency & hot-path indexes on transactions
CREATE UNIQUE INDEX uq_transactions_user_client_mutation
  ON public.transactions (user_id, client_mutation_id)
  WHERE client_mutation_id IS NOT NULL;
CREATE INDEX idx_transactions_user_occurred
  ON public.transactions (user_id, occurred_at DESC);
CREATE INDEX idx_transactions_wallet_occurred
  ON public.transactions (wallet_id, occurred_at DESC);
CREATE INDEX idx_transactions_dest_wallet
  ON public.transactions (destination_wallet_id)
  WHERE destination_wallet_id IS NOT NULL;
CREATE INDEX idx_transactions_category
  ON public.transactions (category_id)
  WHERE category_id IS NOT NULL;
CREATE INDEX idx_transactions_envelope_occurred
  ON public.transactions (envelope_id, occurred_at DESC)
  WHERE envelope_id IS NOT NULL;
CREATE INDEX idx_transactions_bill_instance
  ON public.transactions (bill_instance_id)
  WHERE bill_instance_id IS NOT NULL;

CREATE TRIGGER trg_transactions_updated_at
  BEFORE UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 8. SAVINGS SWEEPS (Bill-Variance Ring-Fence & Vault Transfer Ledger)
-- ============================================================================
CREATE TABLE public.savings_sweeps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bill_instance_id UUID NULL REFERENCES public.bill_instances(id) ON DELETE SET NULL,
  envelope_id UUID NULL REFERENCES public.envelopes(id) ON DELETE SET NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'RINGFENCED' CHECK (status IN ('RINGFENCED', 'TRANSFERRED')),
  transfer_transaction_id UUID NULL REFERENCES public.transactions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  transferred_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_savings_sweeps_user_status
  ON public.savings_sweeps (user_id, status);
CREATE INDEX idx_savings_sweeps_bill_instance
  ON public.savings_sweeps (bill_instance_id)
  WHERE bill_instance_id IS NOT NULL;
CREATE INDEX idx_savings_sweeps_envelope
  ON public.savings_sweeps (envelope_id)
  WHERE envelope_id IS NOT NULL;
CREATE INDEX idx_savings_sweeps_transfer_tx
  ON public.savings_sweeps (transfer_transaction_id)
  WHERE transfer_transaction_id IS NOT NULL;

CREATE TRIGGER trg_savings_sweeps_updated_at
  BEFORE UPDATE ON public.savings_sweeps
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 9. DAILY SNAPSHOTS (Midnight-Locked WIB Daily Safe-to-Spend)
-- ============================================================================
CREATE TABLE public.daily_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  snapshot_date DATE NOT NULL,
  cycle_key TEXT NOT NULL CHECK (cycle_key ~ '^\d{4}-\d{2}$'),
  cycle_end_date DATE NOT NULL,
  start_liquid_cash BIGINT NOT NULL,
  start_unpaid_bills_reserve BIGINT NOT NULL CHECK (start_unpaid_bills_reserve >= 0),
  start_envelopes_reserve BIGINT NOT NULL CHECK (start_envelopes_reserve >= 0),
  start_ringfenced_savings BIGINT NOT NULL CHECK (start_ringfenced_savings >= 0),
  start_of_day_free_pool BIGINT NOT NULL,
  days_remaining INTEGER NOT NULL CHECK (days_remaining >= 1),
  daily_allowance BIGINT NOT NULL CHECK (daily_allowance >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_daily_snapshots_user_date UNIQUE (user_id, snapshot_date)
);

CREATE INDEX idx_daily_snapshots_user_date_desc
  ON public.daily_snapshots (user_id, snapshot_date DESC);

CREATE TRIGGER trg_daily_snapshots_updated_at
  BEFORE UPDATE ON public.daily_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 10. QUICK PRESETS (1-Tap Mobile Quick-Capture Shortcuts)
-- ============================================================================
CREATE TABLE public.quick_presets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 40),
  amount BIGINT NOT NULL CHECK (amount > 0),
  fee_amount BIGINT NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  spend_layer TEXT NOT NULL CHECK (spend_layer IN ('BASE_NEED', 'CONVENIENCE_LEAK')),
  wallet_id UUID NULL REFERENCES public.wallets(id) ON DELETE SET NULL,
  category_id UUID NULL REFERENCES public.categories(id) ON DELETE SET NULL,
  envelope_id UUID NULL REFERENCES public.envelopes(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_quick_presets_user_sort
  ON public.quick_presets (user_id, sort_order);
CREATE INDEX idx_quick_presets_wallet
  ON public.quick_presets (wallet_id)
  WHERE wallet_id IS NOT NULL;
CREATE INDEX idx_quick_presets_category
  ON public.quick_presets (category_id)
  WHERE category_id IS NOT NULL;
CREATE INDEX idx_quick_presets_envelope
  ON public.quick_presets (envelope_id)
  WHERE envelope_id IS NOT NULL;

CREATE TRIGGER trg_quick_presets_updated_at
  BEFORE UPDATE ON public.quick_presets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- PRIVILEGE HARDENING & ROW-LEVEL SECURITY (ALL 10 TABLES)
-- ============================================================================
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'wallets',
    'user_settings',
    'categories',
    'envelopes',
    'recurring_bills',
    'bill_instances',
    'transactions',
    'savings_sweeps',
    'daily_snapshots',
    'quick_presets'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon;', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated;', v_table);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_table);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);',
      v_table || '_select_own', v_table
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);',
      v_table || '_insert_own', v_table
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);',
      v_table || '_update_own', v_table
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);',
      v_table || '_delete_own', v_table
    );
  END LOOP;
END
$$;

-- ============================================================================
-- NEW USER BOOTSTRAP TRIGGER (Isolated in private schema)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.user_settings (user_id, timezone, cycle_start_day, bill_variance_sweep_mode)
  VALUES (NEW.id, 'Asia/Jakarta', 1, 'RINGFENCE')
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.categories (user_id, name, default_spend_layer, is_system, icon)
  VALUES
    (NEW.id, 'Daily Meals', 'BASE_NEED', true, 'utensils'),
    (NEW.id, 'Coffee & Snacks', 'CONVENIENCE_LEAK', true, 'coffee'),
    (NEW.id, 'Delivery & Convenience', 'CONVENIENCE_LEAK', true, 'bike'),
    (NEW.id, 'Utilities & Bills', 'BASE_NEED', true, 'receipt'),
    (NEW.id, 'Water, Toiletries & Restocks', 'BASE_NEED', true, 'droplets'),
    (NEW.id, 'Spontaneous Hangouts', 'CONVENIENCE_LEAK', true, 'users'),
    (NEW.id, 'Transport', 'BASE_NEED', true, 'car'),
    (NEW.id, 'Income', NULL, true, 'wallet'),
    (NEW.id, 'Uncounted Restock / Micro-Leak', 'CONVENIENCE_LEAK', true, 'scale')
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_user() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    GRANT USAGE ON SCHEMA private TO supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION private.handle_new_user() TO supabase_auth_admin;
  END IF;
END
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_user();

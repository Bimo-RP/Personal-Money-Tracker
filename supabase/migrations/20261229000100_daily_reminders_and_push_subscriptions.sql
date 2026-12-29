-- Phase 7: Forgotten-Transaction Prevention & Recovery (Daily WIB Push Reminders)
-- 1. Extend public.user_settings with daily WIB reminder preferences and deduplication date.
-- 2. Create public.push_subscriptions with strict per-user RLS (authenticated only; zero anon access).

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS daily_reminder_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS daily_reminder_time_wib TEXT NOT NULL DEFAULT '21:00',
  ADD COLUMN IF NOT EXISTS last_reminded_wib_date DATE NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.user_settings'::regclass
      AND conname = 'user_settings_daily_reminder_time_wib_check'
  ) THEN
    ALTER TABLE public.user_settings
      ADD CONSTRAINT user_settings_daily_reminder_time_wib_check
      CHECK (daily_reminder_time_wib ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_user_settings_daily_reminder_due
  ON public.user_settings (daily_reminder_enabled, daily_reminder_time_wib, last_reminded_wib_date)
  WHERE daily_reminder_enabled = true;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL CHECK (char_length(btrim(endpoint)) BETWEEN 10 AND 2048),
  p256dh TEXT NOT NULL CHECK (char_length(btrim(p256dh)) BETWEEN 10 AND 512),
  auth TEXT NOT NULL CHECK (char_length(btrim(auth)) BETWEEN 8 AND 256),
  user_agent TEXT NULL CHECK (user_agent IS NULL OR char_length(user_agent) <= 512),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON public.push_subscriptions (user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_push_subscriptions_updated_at ON public.push_subscriptions;
CREATE TRIGGER trg_push_subscriptions_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Strict privilege & RLS hardening (zero anon/PUBLIC access)
REVOKE ALL ON public.push_subscriptions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated;
GRANT SELECT, DELETE ON public.push_subscriptions TO service_role;
GRANT SELECT, UPDATE ON public.user_settings TO service_role;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO service_role;

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_select_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_select_own
  ON public.push_subscriptions
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS push_subscriptions_insert_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_insert_own
  ON public.push_subscriptions
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS push_subscriptions_update_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_update_own
  ON public.push_subscriptions
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS push_subscriptions_delete_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_delete_own
  ON public.push_subscriptions
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

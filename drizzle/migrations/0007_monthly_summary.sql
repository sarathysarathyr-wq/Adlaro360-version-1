-- Additive, backward-compatible table for Admin-managed Monthly Summary reporting.
-- Preserves all existing tables, users, roles, and historical data.

CREATE TABLE IF NOT EXISTS public.monthly_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  total_production integer NOT NULL DEFAULT 0 CHECK (total_production >= 0),
  completed_production integer NOT NULL DEFAULT 0 CHECK (completed_production >= 0),
  production_target integer NOT NULL DEFAULT 0 CHECK (production_target >= 0),
  qc_total_checked integer NOT NULL DEFAULT 0 CHECK (qc_total_checked >= 0),
  qc_correct_match integer NOT NULL DEFAULT 0 CHECK (qc_correct_match >= 0),
  qc_wrong_match integer NOT NULL DEFAULT 0 CHECK (qc_wrong_match >= 0),
  qc_skip_count integer NOT NULL DEFAULT 0 CHECK (qc_skip_count >= 0),
  qc_errors integer NOT NULL DEFAULT 0 CHECK (qc_errors >= 0),
  daily_production jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_metrics jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  sheet_url text NOT NULL DEFAULT '' CHECK (char_length(sheet_url) <= 1000),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  updated_by_username text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT monthly_summaries_year_month_unique UNIQUE (year, month),
  CONSTRAINT monthly_summaries_daily_is_array CHECK (jsonb_typeof(daily_production) = 'array'),
  CONSTRAINT monthly_summaries_users_is_array CHECK (jsonb_typeof(user_metrics) = 'array')
);

CREATE INDEX IF NOT EXISTS monthly_summaries_year_month_idx
  ON public.monthly_summaries (year DESC, month DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.monthly_summaries TO authenticated;
GRANT ALL ON public.monthly_summaries TO service_role;

ALTER TABLE public.monthly_summaries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Team views monthly summaries" ON public.monthly_summaries;
DROP POLICY IF EXISTS "Admins add monthly summaries" ON public.monthly_summaries;
DROP POLICY IF EXISTS "Admins edit monthly summaries" ON public.monthly_summaries;
DROP POLICY IF EXISTS "Admins delete monthly summaries" ON public.monthly_summaries;

-- All active team members (admin, qc, user) can view monthly summary records (read-only for non-admins)
CREATE POLICY "Team views monthly summaries"
  ON public.monthly_summaries
  FOR SELECT
  TO authenticated
  USING (public.is_team_member(auth.uid()));

-- Strictly admins may insert, update, or delete monthly summary records
CREATE POLICY "Admins add monthly summaries"
  ON public.monthly_summaries
  FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins edit monthly summaries"
  ON public.monthly_summaries
  FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins delete monthly summaries"
  ON public.monthly_summaries
  FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.monthly_summaries_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_name text;
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by := auth.uid();
    SELECT COALESCE(NULLIF(btrim(p.full_name), ''), p.username)
      INTO actor_name
      FROM public.profiles p
      WHERE p.id = auth.uid();
    IF actor_name IS NOT NULL THEN
      NEW.updated_by_username := actor_name;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS monthly_summaries_before_write ON public.monthly_summaries;
CREATE TRIGGER monthly_summaries_before_write
  BEFORE INSERT OR UPDATE ON public.monthly_summaries
  FOR EACH ROW
  EXECUTE FUNCTION public.monthly_summaries_before_write();

REVOKE EXECUTE ON FUNCTION public.monthly_summaries_before_write() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'monthly_summaries'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.monthly_summaries;
  END IF;
END $$;

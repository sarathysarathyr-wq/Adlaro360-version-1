CREATE TABLE IF NOT EXISTS public.sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  url text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sheets ALTER COLUMN created_by SET DEFAULT auth.uid();
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sheets TO authenticated;
GRANT ALL ON public.sheets TO service_role;
ALTER TABLE public.sheets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Team views sheets" ON public.sheets;
DROP POLICY IF EXISTS "Admins add sheets" ON public.sheets;
DROP POLICY IF EXISTS "Admins edit sheets" ON public.sheets;
DROP POLICY IF EXISTS "Admins delete sheets" ON public.sheets;
CREATE POLICY "Team views sheets" ON public.sheets FOR SELECT TO authenticated USING (public.is_team_member(auth.uid()));
CREATE POLICY "Admins add sheets" ON public.sheets FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins edit sheets" ON public.sheets FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins delete sheets" ON public.sheets FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
ALTER TABLE public.sheets DROP CONSTRAINT IF EXISTS sheets_google_url;
ALTER TABLE public.sheets ADD CONSTRAINT sheets_google_url CHECK (url ~ '^https://docs\.google\.com/spreadsheets/d/[A-Za-z0-9_-]+');
CREATE OR REPLACE FUNCTION public.sheets_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sheets_touch_updated_at ON public.sheets;
CREATE TRIGGER sheets_touch_updated_at BEFORE UPDATE ON public.sheets
FOR EACH ROW EXECUTE FUNCTION public.sheets_touch_updated_at();
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'sheets'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.sheets;
  END IF;
END $$;
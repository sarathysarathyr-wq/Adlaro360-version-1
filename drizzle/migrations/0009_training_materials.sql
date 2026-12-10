-- Additive, non-destructive migration for ADLARO 365 Training Library & Media Storage.
-- Preserves all existing tables, users, roles, projects, sheets, and chat records.

CREATE TABLE IF NOT EXISTS public.training_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  category text NOT NULL DEFAULT 'General' CHECK (char_length(btrim(category)) BETWEEN 1 AND 80),
  file_name text NOT NULL CHECK (char_length(btrim(file_name)) BETWEEN 1 AND 255),
  file_ext text NOT NULL CHECK (file_ext IN (
    'mp4', 'mov', 'avi', 'mkv',
    'mp3', 'wav', 'm4a',
    'pdf',
    'xls', 'xlsx', 'csv',
    'doc', 'docx', 'ppt', 'pptx', 'txt'
  )),
  file_kind text NOT NULL CHECK (file_kind IN ('video', 'audio', 'pdf', 'excel', 'document')),
  mime_type text NOT NULL CHECK (char_length(btrim(mime_type)) BETWEEN 1 AND 200),
  file_size bigint NOT NULL CHECK (file_size > 0 AND file_size <= 2147483648),
  storage_bucket text NOT NULL DEFAULT 'training-files',
  storage_path text NOT NULL UNIQUE,
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  uploaded_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS training_materials_category_idx
  ON public.training_materials (category, created_at DESC);

CREATE INDEX IF NOT EXISTS training_materials_kind_idx
  ON public.training_materials (file_kind, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.training_materials TO authenticated;
GRANT ALL ON public.training_materials TO service_role;

ALTER TABLE public.training_materials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Team views training materials" ON public.training_materials;
DROP POLICY IF EXISTS "Admins add training materials" ON public.training_materials;
DROP POLICY IF EXISTS "Admins update training materials" ON public.training_materials;
DROP POLICY IF EXISTS "Admins delete training materials" ON public.training_materials;

CREATE POLICY "Team views training materials"
  ON public.training_materials
  FOR SELECT
  TO authenticated
  USING (public.is_team_member(auth.uid()));

CREATE POLICY "Admins add training materials"
  ON public.training_materials
  FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins update training materials"
  ON public.training_materials
  FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins delete training materials"
  ON public.training_materials
  FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.training_materials_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS training_materials_touch_updated_at ON public.training_materials;
CREATE TRIGGER training_materials_touch_updated_at
  BEFORE UPDATE ON public.training_materials
  FOR EACH ROW
  EXECUTE FUNCTION public.training_materials_touch_updated_at();

INSERT INTO storage.buckets (id, name, public)
VALUES ('training-files', 'training-files', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Team reads training files" ON storage.objects;
DROP POLICY IF EXISTS "Admins upload training files" ON storage.objects;
DROP POLICY IF EXISTS "Admins update training files" ON storage.objects;
DROP POLICY IF EXISTS "Admins delete training files" ON storage.objects;

CREATE POLICY "Team reads training files"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (bucket_id = 'training-files' AND public.is_team_member(auth.uid()));

CREATE POLICY "Admins upload training files"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'training-files' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins update training files"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'training-files' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins delete training files"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'training-files' AND public.has_role(auth.uid(), 'admin'));

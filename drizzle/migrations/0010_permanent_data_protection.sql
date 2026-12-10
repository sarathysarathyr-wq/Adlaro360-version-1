-- Additive, non-destructive migration for Permanent Data Protection & Admin-Controlled Deletion.
-- Preserves all existing tables, users, roles, projects, sheets, chats, files, and records.

-- 1. Enforce strictly Admin-only deletion of uploaded chat files & screenshots in storage.objects.
--    Regular users can upload and read files, but only Admins can delete files from storage.
DROP POLICY IF EXISTS "Owners and admins remove chat files" ON storage.objects;
DROP POLICY IF EXISTS "Admins remove chat files" ON storage.objects;
CREATE POLICY "Admins remove chat files" ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'query-desk-files'
    AND public.has_role(auth.uid(), 'admin')
  );

-- 2. Private storage bucket for automated workspace backups & Admin recovery archives.
INSERT INTO storage.buckets (id, name, public)
VALUES ('workspace-backups', 'workspace-backups', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Admins read workspace backups" ON storage.objects;
DROP POLICY IF EXISTS "Admins upload workspace backups" ON storage.objects;
DROP POLICY IF EXISTS "Admins update workspace backups" ON storage.objects;
DROP POLICY IF EXISTS "Admins delete workspace backups" ON storage.objects;

CREATE POLICY "Admins read workspace backups" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'workspace-backups' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins upload workspace backups" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'workspace-backups' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins update workspace backups" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'workspace-backups' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins delete workspace backups" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'workspace-backups' AND public.has_role(auth.uid(), 'admin'));

-- 3. Admin-only recovery archive table for deleted workspace items.
--    Original records are snapshotted here before Admin-confirmed deletion so they can be restored cleanly.
CREATE TABLE IF NOT EXISTS public.workspace_recovery_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN (
    'project',
    'sheet',
    'qd_message',
    'screenshot_logs',
    'training_material',
    'user_profile',
    'monthly_summary'
  )),
  entity_id text NOT NULL,
  label text NOT NULL,
  payload jsonb NOT NULL,
  deleted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  deleted_by_name text NOT NULL DEFAULT '',
  deleted_at timestamptz NOT NULL DEFAULT now(),
  restored_at timestamptz,
  restored_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS workspace_recovery_archive_deleted_at_idx
  ON public.workspace_recovery_archive (deleted_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.workspace_recovery_archive TO authenticated;
GRANT ALL ON public.workspace_recovery_archive TO service_role;

ALTER TABLE public.workspace_recovery_archive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins view recovery archive" ON public.workspace_recovery_archive;
DROP POLICY IF EXISTS "Admins add recovery archive" ON public.workspace_recovery_archive;
DROP POLICY IF EXISTS "Admins update recovery archive" ON public.workspace_recovery_archive;

CREATE POLICY "Admins view recovery archive" ON public.workspace_recovery_archive
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins add recovery archive" ON public.workspace_recovery_archive
  FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins update recovery archive" ON public.workspace_recovery_archive
  FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Team reads chat files" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'query-desk-files' AND public.is_team_member(auth.uid()));

CREATE POLICY "Team uploads own chat files" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'query-desk-files'
    AND public.is_team_member(auth.uid())
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR ((storage.foldername(name))[1] = 'logo' AND public.has_role(auth.uid(), 'admin'))
    )
  );

CREATE POLICY "Owners and admins remove chat files" ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'query-desk-files'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.has_role(auth.uid(), 'admin')
    )
  );
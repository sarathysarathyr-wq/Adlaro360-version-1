ALTER TABLE public.qd_screenshot_logs ALTER COLUMN message_id DROP NOT NULL;
ALTER TABLE public.qd_screenshot_logs DROP CONSTRAINT qd_screenshot_logs_message_id_fkey;
ALTER TABLE public.qd_screenshot_logs
  ADD CONSTRAINT qd_screenshot_logs_message_id_fkey
  FOREIGN KEY (message_id) REFERENCES public.qd_messages(id) ON DELETE SET NULL;

UPDATE public.qd_screenshot_logs SET upload_date = (created_at AT TIME ZONE 'Asia/Kolkata')::date;

CREATE OR REPLACE FUNCTION public.qd_messages_after_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.attachment_path IS NOT NULL AND NEW.attachment_type LIKE 'image/%' THEN
    INSERT INTO public.qd_screenshot_logs
      (message_id, author_id, author_username, attachment_path, attachment_name, attachment_type, upload_date, created_at)
    VALUES
      (NEW.id, NEW.author_id, NEW.author_username, NEW.attachment_path, COALESCE(NEW.attachment_name, 'file'),
       NEW.attachment_type, (NEW.created_at AT TIME ZONE 'Asia/Kolkata')::date, NEW.created_at);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.qd_messages_after_insert() FROM PUBLIC, anon, authenticated;

GRANT DELETE ON public.qd_screenshot_logs TO authenticated;
CREATE POLICY "Admins delete screenshot records" ON public.qd_screenshot_logs FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
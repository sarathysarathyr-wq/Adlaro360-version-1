CREATE TABLE public.qd_action_permissions (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, DELETE ON public.qd_action_permissions TO authenticated;
GRANT ALL ON public.qd_action_permissions TO service_role;
ALTER TABLE public.qd_action_permissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team reads matching permissions" ON public.qd_action_permissions FOR SELECT TO authenticated USING (public.is_team_member(auth.uid()));
CREATE POLICY "Admins grant matching permissions" ON public.qd_action_permissions FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin') AND granted_by = auth.uid() AND public.is_team_member(user_id));
CREATE POLICY "Admins revoke matching permissions" ON public.qd_action_permissions FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.qd_verification_events (
  id uuid PRIMARY KEY,
  screenshot_id uuid NOT NULL REFERENCES public.qd_messages(id) ON DELETE CASCADE,
  choice text NOT NULL CHECK (choice IN ('correct','wrong','skip')),
  actor_id uuid NOT NULL,
  actor_username text NOT NULL,
  screenshot_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  push_claimed_at timestamptz
);
GRANT SELECT ON public.qd_verification_events TO authenticated;
GRANT ALL ON public.qd_verification_events TO service_role;
ALTER TABLE public.qd_verification_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team reads screenshot activity" ON public.qd_verification_events FOR SELECT TO authenticated USING (public.is_team_member(auth.uid()));
CREATE INDEX qd_verification_events_time_idx ON public.qd_verification_events(created_at DESC);

CREATE TABLE public.qd_verifications (
  screenshot_id uuid PRIMARY KEY REFERENCES public.qd_messages(id) ON DELETE CASCADE,
  choice text NOT NULL CHECK (choice IN ('correct','wrong','skip')),
  actor_id uuid NOT NULL,
  actor_username text NOT NULL,
  event_id uuid NOT NULL REFERENCES public.qd_verification_events(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.qd_verifications TO authenticated;
GRANT ALL ON public.qd_verifications TO service_role;
ALTER TABLE public.qd_verifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team reads screenshot statuses" ON public.qd_verifications FOR SELECT TO authenticated USING (public.is_team_member(auth.uid()));

CREATE FUNCTION public.qd_verify_screenshot(p_screenshot_id uuid, p_choice text, p_request_id uuid)
RETURNS TABLE(screenshot_id uuid, choice text, actor_username text, updated_at timestamptz, event_id uuid, changed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE shot public.qd_messages%ROWTYPE; current_status public.qd_verifications%ROWTYPE; actor_name text;
BEGIN
  IF NOT public.is_team_member(auth.uid()) OR NOT EXISTS (SELECT 1 FROM public.qd_action_permissions ap WHERE ap.user_id=auth.uid()) THEN
    RAISE EXCEPTION 'You do not have permission to verify screenshots.' USING ERRCODE='42501';
  END IF;
  IF p_choice IS NULL OR p_choice NOT IN ('correct','wrong','skip') THEN RAISE EXCEPTION 'Invalid screenshot action.'; END IF;
  SELECT * INTO shot FROM public.qd_messages m WHERE m.id=p_screenshot_id FOR UPDATE;
  IF shot.id IS NULL OR shot.attachment_path IS NULL OR shot.attachment_type NOT LIKE 'image/%' THEN RAISE EXCEPTION 'Screenshot not found.'; END IF;
  IF shot.author_id = auth.uid() THEN RAISE EXCEPTION 'You cannot verify your own screenshot.' USING ERRCODE='42501'; END IF;
  SELECT * INTO current_status FROM public.qd_verifications v WHERE v.screenshot_id=p_screenshot_id;
  IF current_status.choice=p_choice OR EXISTS (SELECT 1 FROM public.qd_verification_events e WHERE e.id=p_request_id) THEN
    RETURN QUERY SELECT v.screenshot_id,v.choice,v.actor_username,v.updated_at,v.event_id,false FROM public.qd_verifications v WHERE v.screenshot_id=p_screenshot_id;
    RETURN;
  END IF;
  SELECT p.username INTO actor_name FROM public.profiles p WHERE p.id=auth.uid();
  IF actor_name IS NULL THEN RAISE EXCEPTION 'Team member not found.'; END IF;
  INSERT INTO public.qd_verification_events(id,screenshot_id,choice,actor_id,actor_username,screenshot_name)
    VALUES(p_request_id,p_screenshot_id,p_choice,auth.uid(),actor_name,COALESCE(shot.attachment_name,'Screenshot'));
  INSERT INTO public.qd_verifications(screenshot_id,choice,actor_id,actor_username,event_id)
    VALUES(p_screenshot_id,p_choice,auth.uid(),actor_name,p_request_id)
    ON CONFLICT ON CONSTRAINT qd_verifications_pkey DO UPDATE SET choice=EXCLUDED.choice,actor_id=EXCLUDED.actor_id,actor_username=EXCLUDED.actor_username,event_id=EXCLUDED.event_id,updated_at=now();
  RETURN QUERY SELECT v.screenshot_id,v.choice,v.actor_username,v.updated_at,v.event_id,true FROM public.qd_verifications v WHERE v.screenshot_id=p_screenshot_id;
END;
$$;
REVOKE ALL ON FUNCTION public.qd_verify_screenshot(uuid,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qd_verify_screenshot(uuid,text,uuid) TO authenticated;

CREATE FUNCTION public.qd_ring_new_rows() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM new_rows) THEN PERFORM realtime.send('{}'::jsonb,'changed','qd-updates',true); END IF;
 RETURN NULL;
END; $$;
CREATE FUNCTION public.qd_ring_old_rows() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM old_rows) THEN PERFORM realtime.send('{}'::jsonb,'changed','qd-updates',true); END IF;
 RETURN NULL;
END; $$;
CREATE TRIGGER qd_status_activity_ring AFTER INSERT ON public.qd_verification_events REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.qd_ring_new_rows();
CREATE TRIGGER qd_permissions_added_ring AFTER INSERT ON public.qd_action_permissions REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.qd_ring_new_rows();
CREATE TRIGGER qd_permissions_removed_ring AFTER DELETE ON public.qd_action_permissions REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.qd_ring_old_rows();
CREATE POLICY "Team receives private Queries updates" ON realtime.messages FOR SELECT TO authenticated USING (realtime.topic()='qd-updates' AND public.is_team_member(auth.uid()));
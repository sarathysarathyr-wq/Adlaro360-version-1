-- Add QC role to app_role enum
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'qc';

-- Add display name and active status to user profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS full_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

-- Enforce active status in role and team membership checks
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = _user_id
      AND ur.role = _role
      AND p.is_active = true
  )
$$;

CREATE OR REPLACE FUNCTION public.is_team_member(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = _user_id
      AND p.is_active = true
  )
$$;

-- Restrict screenshot QC feedback submission strictly to authenticated active QC users
CREATE OR REPLACE FUNCTION public.qd_verify_screenshot(p_screenshot_id uuid, p_choice text, p_request_id uuid)
RETURNS TABLE(screenshot_id uuid, choice text, actor_username text, updated_at timestamptz, event_id uuid, changed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  shot public.qd_messages%ROWTYPE;
  current_status public.qd_verifications%ROWTYPE;
  actor_name text;
BEGIN
  IF NOT public.has_role(auth.uid(), 'qc') THEN
    RAISE EXCEPTION 'Only active QC users can submit QC feedback.' USING ERRCODE = '42501';
  END IF;

  IF p_choice IS NULL OR p_choice NOT IN ('correct', 'wrong', 'skip') THEN
    RAISE EXCEPTION 'Invalid screenshot action.';
  END IF;

  SELECT * INTO shot FROM public.qd_messages m WHERE m.id = p_screenshot_id FOR UPDATE;
  IF shot.id IS NULL OR shot.attachment_path IS NULL OR shot.attachment_type NOT LIKE 'image/%' THEN
    RAISE EXCEPTION 'Screenshot not found.';
  END IF;

  SELECT * INTO current_status FROM public.qd_verifications v WHERE v.screenshot_id = p_screenshot_id;
  IF current_status.choice = p_choice OR EXISTS (SELECT 1 FROM public.qd_verification_events e WHERE e.id = p_request_id) THEN
    RETURN QUERY
      SELECT v.screenshot_id, v.choice, v.actor_username, v.updated_at, v.event_id, false
      FROM public.qd_verifications v
      WHERE v.screenshot_id = p_screenshot_id;
    RETURN;
  END IF;

  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), p.username)
    INTO actor_name
    FROM public.profiles p
    WHERE p.id = auth.uid() AND p.is_active = true;

  IF actor_name IS NULL THEN
    RAISE EXCEPTION 'Team member not found.';
  END IF;

  INSERT INTO public.qd_verification_events (id, screenshot_id, choice, actor_id, actor_username, screenshot_name)
    VALUES (p_request_id, p_screenshot_id, p_choice, auth.uid(), actor_name, COALESCE(shot.attachment_name, 'Screenshot'));

  INSERT INTO public.qd_verifications (screenshot_id, choice, actor_id, actor_username, event_id)
    VALUES (p_screenshot_id, p_choice, auth.uid(), actor_name, p_request_id)
    ON CONFLICT ON CONSTRAINT qd_verifications_pkey DO UPDATE
      SET choice = EXCLUDED.choice,
          actor_id = EXCLUDED.actor_id,
          actor_username = EXCLUDED.actor_username,
          event_id = EXCLUDED.event_id,
          updated_at = now();

  RETURN QUERY
    SELECT v.screenshot_id, v.choice, v.actor_username, v.updated_at, v.event_id, true
    FROM public.qd_verifications v
    WHERE v.screenshot_id = p_screenshot_id;
END;
$$;

REVOKE ALL ON FUNCTION public.qd_verify_screenshot(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qd_verify_screenshot(uuid, text, uuid) TO authenticated;

-- Roles
CREATE TYPE public.app_role AS ENUM ('admin', 'user');

-- Profiles
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL CHECK (char_length(username) BETWEEN 1 AND 40),
  source_user_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX profiles_username_lower_idx ON public.profiles (lower(username));
GRANT SELECT ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Roles table
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$$;

CREATE OR REPLACE FUNCTION public.is_team_member(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id)
$$;

-- Lets the sign-in page know whether first-time setup is still needed.
CREATE OR REPLACE FUNCTION public.app_has_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'admin')
$$;
GRANT EXECUTE ON FUNCTION public.app_has_admin() TO anon, authenticated;

CREATE POLICY "Team can view profiles" ON public.profiles FOR SELECT TO authenticated
  USING (public.is_team_member(auth.uid()));
CREATE POLICY "Team can view roles" ON public.user_roles FOR SELECT TO authenticated
  USING (public.is_team_member(auth.uid()) OR user_id = auth.uid());

-- Projects
CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id text UNIQUE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  website text NOT NULL DEFAULT '',
  instructions text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.projects TO authenticated;
GRANT ALL ON public.projects TO service_role;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.project_members (
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_user_idx ON public.project_members (user_id);
GRANT SELECT, INSERT, DELETE ON public.project_members TO authenticated;
GRANT ALL ON public.project_members TO service_role;
ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_project_member(_user_id uuid, _project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.project_members WHERE user_id = _user_id AND project_id = _project_id)
$$;

CREATE POLICY "Admins and assigned members view projects" ON public.projects FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR public.is_project_member(auth.uid(), id));
CREATE POLICY "Admins create projects" ON public.projects FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins update projects" ON public.projects FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins delete projects" ON public.projects FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins and self view assignments" ON public.project_members FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR user_id = auth.uid());
CREATE POLICY "Admins add assignments" ON public.project_members FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins remove assignments" ON public.project_members FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Match history
CREATE TABLE public.match_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  project_name text,
  user_id uuid,
  url1 text,
  url2 text,
  verdict text,
  reason text,
  attributes jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX match_logs_created_idx ON public.match_logs (created_at DESC);
GRANT SELECT, INSERT, DELETE ON public.match_logs TO authenticated;
GRANT ALL ON public.match_logs TO service_role;
ALTER TABLE public.match_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team members log their own matches" ON public.match_logs FOR INSERT TO authenticated
  WITH CHECK (public.is_team_member(auth.uid()) AND user_id = auth.uid());
CREATE POLICY "Admins view match history" ON public.match_logs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins delete match history" ON public.match_logs FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Query Desk messages
CREATE TABLE public.qd_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  author_username text NOT NULL,
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  reply_to uuid REFERENCES public.qd_messages(id) ON DELETE SET NULL,
  attachment_path text,
  attachment_name text,
  attachment_type text CHECK (attachment_type IS NULL OR attachment_type IN (
    'image/png','image/jpeg','image/webp','image/gif','application/pdf','text/plain','text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  attachment_size integer CHECK (attachment_size IS NULL OR (attachment_size >= 0 AND attachment_size <= 10485760)),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (char_length(btrim(body)) > 0 OR attachment_path IS NOT NULL)
);
CREATE INDEX qd_messages_created_at_idx ON public.qd_messages (created_at);
CREATE INDEX qd_messages_reply_to_idx ON public.qd_messages (reply_to);
CREATE INDEX qd_messages_author_idx ON public.qd_messages (author_username);
GRANT SELECT, INSERT, DELETE ON public.qd_messages TO authenticated;
GRANT ALL ON public.qd_messages TO service_role;
ALTER TABLE public.qd_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team views messages" ON public.qd_messages FOR SELECT TO authenticated
  USING (public.is_team_member(auth.uid()));
CREATE POLICY "Team posts as themselves" ON public.qd_messages FOR INSERT TO authenticated
  WITH CHECK (public.is_team_member(auth.uid()) AND author_id = auth.uid()
    AND (attachment_path IS NULL OR attachment_path LIKE auth.uid()::text || '/%'));
CREATE POLICY "Admins delete messages" ON public.qd_messages FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Fill author name and point replies at the top-level doubt.
CREATE OR REPLACE FUNCTION public.qd_messages_before_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  root uuid;
  parent_reply uuid;
  name text;
BEGIN
  IF NEW.author_id IS NOT NULL THEN
    SELECT username INTO name FROM public.profiles WHERE id = NEW.author_id;
    IF name IS NOT NULL THEN NEW.author_username := name; END IF;
  END IF;
  IF NEW.reply_to IS NOT NULL THEN
    SELECT id, reply_to INTO root, parent_reply FROM public.qd_messages WHERE id = NEW.reply_to;
    IF root IS NULL THEN
      RAISE EXCEPTION 'The message you replied to no longer exists.';
    END IF;
    NEW.reply_to := COALESCE(parent_reply, root);
  END IF;
  NEW.body := btrim(NEW.body);
  RETURN NEW;
END;
$$;
CREATE TRIGGER qd_messages_before_insert BEFORE INSERT ON public.qd_messages
  FOR EACH ROW EXECUTE FUNCTION public.qd_messages_before_insert();

-- Reactions
CREATE TABLE public.qd_reactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.qd_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  username text NOT NULL DEFAULT '',
  emoji text NOT NULL CHECK (emoji IN (
    U&'\+01F44D', U&'\+01F44E', U&'\+01F495', U&'\+01F606', U&'\+01F62E', U&'\+01F622',
    U&'\+01F44F', U&'\+01F525', U&'\+01F44C', U&'\+01F389', U&'\+01F600', U&'\+01F642')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT qd_reactions_unique UNIQUE (message_id, user_id, emoji)
);
CREATE INDEX qd_reactions_message_idx ON public.qd_reactions (message_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.qd_reactions TO authenticated;
GRANT ALL ON public.qd_reactions TO service_role;
ALTER TABLE public.qd_reactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team views reactions" ON public.qd_reactions FOR SELECT TO authenticated
  USING (public.is_team_member(auth.uid()));
CREATE POLICY "Team adds own reactions" ON public.qd_reactions FOR INSERT TO authenticated
  WITH CHECK (public.is_team_member(auth.uid()) AND user_id = auth.uid());
CREATE POLICY "Team updates own reactions" ON public.qd_reactions FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Team removes own reactions" ON public.qd_reactions FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- Saved items
CREATE TABLE public.qd_saved_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.qd_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  username text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT qd_saved_items_unique UNIQUE (message_id, user_id)
);
CREATE INDEX qd_saved_items_user_idx ON public.qd_saved_items (user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.qd_saved_items TO authenticated;
GRANT ALL ON public.qd_saved_items TO service_role;
ALTER TABLE public.qd_saved_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "People view own saved items" ON public.qd_saved_items FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "People save items" ON public.qd_saved_items FOR INSERT TO authenticated
  WITH CHECK (public.is_team_member(auth.uid()) AND user_id = auth.uid());
CREATE POLICY "People update own saved items" ON public.qd_saved_items FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "People remove own saved items" ON public.qd_saved_items FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- Fill usernames on reactions/saved items from the profile.
CREATE OR REPLACE FUNCTION public.qd_fill_username()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE name text;
BEGIN
  SELECT username INTO name FROM public.profiles WHERE id = NEW.user_id;
  IF name IS NOT NULL THEN NEW.username := name; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER qd_reactions_fill_username BEFORE INSERT OR UPDATE ON public.qd_reactions
  FOR EACH ROW EXECUTE FUNCTION public.qd_fill_username();
CREATE TRIGGER qd_saved_items_fill_username BEFORE INSERT OR UPDATE ON public.qd_saved_items
  FOR EACH ROW EXECUTE FUNCTION public.qd_fill_username();

-- Chat logo
CREATE TABLE public.qd_chat_logo (
  id text PRIMARY KEY DEFAULT 'current' CHECK (id = 'current'),
  storage_path text NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.qd_chat_logo TO authenticated;
GRANT ALL ON public.qd_chat_logo TO service_role;
ALTER TABLE public.qd_chat_logo ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Team views logo" ON public.qd_chat_logo FOR SELECT TO authenticated
  USING (public.is_team_member(auth.uid()));
CREATE POLICY "Admins set logo" ON public.qd_chat_logo FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins change logo" ON public.qd_chat_logo FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins remove logo" ON public.qd_chat_logo FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Screenshot tracking (written only by the trigger below)
CREATE TABLE public.qd_screenshot_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.qd_messages(id) ON DELETE CASCADE,
  author_id uuid,
  author_username text NOT NULL,
  attachment_path text NOT NULL,
  attachment_name text NOT NULL,
  attachment_type text NOT NULL,
  upload_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX qd_screenshot_logs_date_idx ON public.qd_screenshot_logs (upload_date);
CREATE INDEX qd_screenshot_logs_author_date_idx ON public.qd_screenshot_logs (author_username, upload_date);
GRANT SELECT ON public.qd_screenshot_logs TO authenticated;
GRANT ALL ON public.qd_screenshot_logs TO service_role;
ALTER TABLE public.qd_screenshot_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins view screenshot stats" ON public.qd_screenshot_logs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.qd_messages_after_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.attachment_path IS NOT NULL AND NEW.attachment_type LIKE 'image/%' THEN
    INSERT INTO public.qd_screenshot_logs
      (message_id, author_id, author_username, attachment_path, attachment_name, attachment_type, upload_date, created_at)
    VALUES
      (NEW.id, NEW.author_id, NEW.author_username, NEW.attachment_path, COALESCE(NEW.attachment_name, 'file'),
       NEW.attachment_type, (NEW.created_at AT TIME ZONE 'UTC')::date, NEW.created_at);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER qd_messages_after_insert AFTER INSERT ON public.qd_messages
  FOR EACH ROW EXECUTE FUNCTION public.qd_messages_after_insert();

REVOKE EXECUTE ON FUNCTION public.qd_messages_before_insert() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.qd_messages_after_insert() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.qd_fill_username() FROM PUBLIC, anon, authenticated;
CREATE TABLE public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_idx ON public.push_subscriptions (user_id);
GRANT SELECT, DELETE ON public.push_subscriptions TO authenticated;
GRANT ALL ON public.push_subscriptions TO service_role;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "People view own notification devices" ON public.push_subscriptions FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "People remove own notification devices" ON public.push_subscriptions FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- One row per chat message that already had its push alerts sent, so a message never alerts twice.
CREATE TABLE public.push_message_deliveries (
  message_id uuid PRIMARY KEY REFERENCES public.qd_messages(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.push_message_deliveries TO service_role;
ALTER TABLE public.push_message_deliveries ENABLE ROW LEVEL SECURITY;
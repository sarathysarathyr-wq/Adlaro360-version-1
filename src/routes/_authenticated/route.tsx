import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import {
  isClientSupabaseConfigured,
  isSupabaseUnavailableError,
  SupabaseUnavailableError,
} from "@/integrations/supabase/config";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    if (!isClientSupabaseConfigured()) {
      throw new SupabaseUnavailableError(
        "Persistent database unavailable: Supabase is not configured.",
      );
    }
    const { data, error } = await supabase.auth.getUser();
    if (error && isSupabaseUnavailableError(error)) {
      throw error;
    }
    if (error || !data.user) {
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }
    return { user: data.user };
  },
  component: () => <Outlet />,
});

import { createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { isSupabaseUnavailableError } from "@/integrations/supabase/config";
import { LoginFormCard } from "@/components/matchqa/LoginFormCard";

type AuthSearch = { redirect?: string };

function safeRedirect(value: string | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/auth")) {
    return "/dashboard";
  }
  return value;
}

export const Route = createFileRoute("/auth")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): AuthSearch =>
    typeof search["redirect"] === "string" ? { redirect: search["redirect"] } : {},
  beforeLoad: async ({ search }) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const { data: userData, error } = await supabase.auth.getUser();
    if (error && isSupabaseUnavailableError(error)) {
      throw error;
    }
    if (!error && userData.user) {
      throw redirect({ to: safeRedirect(search.redirect) });
    }
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  },
  head: () => ({
    meta: [
      { title: "Sign in — MatchQA" },
      {
        name: "description",
        content: "Sign in to MatchQA to open your assigned product matching projects.",
      },
      { property: "og:title", content: "Sign in — MatchQA" },
      {
        property: "og:description",
        content: "Sign in to MatchQA to open your assigned product matching projects.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const search = Route.useSearch();
  return <LoginFormCard redirectTo={search.redirect} />;
}

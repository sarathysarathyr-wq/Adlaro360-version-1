import { redirect } from "@tanstack/react-router";
import type { Me } from "@/lib/types";

/** Admin-only screens send team members back to their dashboard. Data access is still enforced by the backend. */
export function requireAdminRoute({ context }: { context: { me: Me | null } }) {
  if (context.me?.role !== "admin") throw redirect({ to: "/dashboard" });
}

export function appHead(title: string, description: string) {
  return {
    meta: [
      { title: `${title} — MatchQA` },
      { name: "description", content: description },
      { property: "og:title", content: `${title} — MatchQA` },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  };
}

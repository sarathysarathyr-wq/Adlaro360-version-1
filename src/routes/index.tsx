import { createFileRoute, redirect } from "@tanstack/react-router";

// The app lives behind sign-in; the sign-in gate sends signed-out visitors to /auth.
export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/dashboard" });
  },
  head: () => ({
    meta: [
      { title: "MatchQA — Product Matching & QA Tool" },
      { name: "description", content: "Team workspace for checking whether two product listings are the same item." },
      { property: "og:title", content: "MatchQA — Product Matching & QA Tool" },
      { property: "og:description", content: "Team workspace for checking whether two product listings are the same item." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
});

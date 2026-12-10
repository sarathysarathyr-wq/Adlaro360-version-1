import { createFileRoute, redirect } from "@tanstack/react-router";

type Tab = "single" | "bulk" | "rules";

export const Route = createFileRoute("/_authenticated/_shell/projects/$projectId")({
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } =>
    search["tab"] === "bulk" || search["tab"] === "rules" ? { tab: search["tab"] } : {},
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: "/ai-verification",
      search: {
        projectId: params.projectId,
        tab: search.tab ?? "single",
      },
    });
  },
  component: () => null,
});

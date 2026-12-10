import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/_shell/projects/")({
  beforeLoad: () => {
    throw redirect({ to: "/ai-verification", search: { tab: "projects" } });
  },
  component: () => null,
});

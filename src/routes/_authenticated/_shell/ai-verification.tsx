import { createFileRoute } from "@tanstack/react-router";
import {
  AiVerificationPage,
  type AiVerificationTab,
} from "@/components/ai-verification/AiVerificationPage";
import { projectsQuery, teamQuery } from "@/lib/matchqa-data";
import { appHead } from "@/lib/route-guards";

function parseTab(raw: unknown): AiVerificationTab | undefined {
  if (
    raw === "bulk" ||
    raw === "single" ||
    raw === "rules" ||
    raw === "projects" ||
    raw === "history"
  ) {
    return raw;
  }
  return undefined;
}

export const Route = createFileRoute("/_authenticated/_shell/ai-verification")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { projectId?: string; tab?: AiVerificationTab } => {
    const projectId =
      typeof search["projectId"] === "string" && search["projectId"].trim()
        ? search["projectId"].trim()
        : undefined;
    const tab = parseTab(search["tab"]);
    return {
      ...(projectId ? { projectId } : {}),
      ...(tab ? { tab } : {}),
    };
  },
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(projectsQuery()),
      context.me?.role === "admin"
        ? context.queryClient.ensureQueryData(teamQuery()).catch(() => [])
        : Promise.resolve([]),
    ]);
  },
  head: () =>
    appHead(
      "AI Verification",
      "Create, open, and run Seed-to-Cluster and product verification projects in one unified workspace.",
    ),
  component: AiVerificationRoute,
});

function AiVerificationRoute() {
  const { me } = Route.useRouteContext();
  const { projectId, tab } = Route.useSearch();
  if (!me) return null;
  return <AiVerificationPage me={me} initialProjectId={projectId} initialTab={tab} />;
}

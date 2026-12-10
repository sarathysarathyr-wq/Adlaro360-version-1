import { createFileRoute } from "@tanstack/react-router";
import MonthlySummaryPage from "@/components/monthly-summary/MonthlySummaryPage";
import { projectsQuery, teamQuery } from "@/lib/matchqa-data";
import { monthlySummariesQuery } from "@/lib/monthly-summary";
import { appHead } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/dashboard")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(projectsQuery()),
      context.queryClient.ensureQueryData(teamQuery()).catch(() => []),
      context.queryClient.prefetchQuery(monthlySummariesQuery()),
    ]);
  },
  head: () =>
    appHead(
      "Overview",
      "Monthly production output, daily progress, user-wise metrics, and QC quality performance.",
    ),
  component: DashboardPage,
});

function DashboardPage() {
  const { me } = Route.useRouteContext();
  if (!me) return null;

  return <MonthlySummaryPage me={me} />;
}

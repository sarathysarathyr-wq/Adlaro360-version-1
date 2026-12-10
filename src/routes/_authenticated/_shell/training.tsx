import { createFileRoute } from "@tanstack/react-router";
import { TrainingPage } from "@/components/training/TrainingPage";
import { appHead } from "@/lib/route-guards";
import { trainingMaterialsQuery } from "@/lib/training";

export const Route = createFileRoute("/_authenticated/_shell/training")({
  loader: ({ context }) => context.queryClient.ensureQueryData(trainingMaterialsQuery()),
  head: () =>
    appHead(
      "Training",
      "Team training videos, audio guides, PDFs, spreadsheets, and SOP documents in ADLARO 365.",
    ),
  component: TrainingRoute,
});

function TrainingRoute() {
  const { me } = Route.useRouteContext();
  if (!me) return null;
  return <TrainingPage me={me} />;
}

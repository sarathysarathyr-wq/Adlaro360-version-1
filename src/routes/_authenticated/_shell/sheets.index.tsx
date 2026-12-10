import { createFileRoute } from "@tanstack/react-router";
import { SheetsHorizontalView } from "@/components/matchqa/SheetsHorizontalView";
import { sheetsQuery } from "@/lib/sheets";
import { appHead } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/sheets/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(sheetsQuery()),
  head: () => appHead("Sheets", "Google Sheets shared with the MatchQA team, viewable right inside the tool."),
  component: SheetsList,
});

function SheetsList() {
  const { me } = Route.useRouteContext();
  return <SheetsHorizontalView me={me} />;
}

import { createFileRoute } from "@tanstack/react-router";
import { SheetsHorizontalView } from "@/components/matchqa/SheetsHorizontalView";
import { sheetsQuery } from "@/lib/sheets";
import { appHead } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/sheets/$sheetId")({
  loader: ({ context }) => context.queryClient.ensureQueryData(sheetsQuery()),
  head: () => appHead("Sheet", "Edit a shared Google Sheet inside MatchQA."),
  component: SheetViewer,
});

function SheetViewer() {
  const { sheetId } = Route.useParams();
  const { me } = Route.useRouteContext();
  return <SheetsHorizontalView me={me} activeSheetId={sheetId} />;
}

import { useCallback } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import QueryDeskPage from "@/components/query-desk/QueryDeskPage";
import { useShell } from "@/components/matchqa/shell-context";
import { teamQuery } from "@/lib/matchqa-data";
import { appHead } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/queries")({
  validateSearch: (search: Record<string, unknown>): { message?: string } =>
    typeof search["message"] === "string" && /^[0-9a-f-]{36}$/i.test(search["message"])
      ? { message: search["message"] }
      : {},
  loader: ({ context }) => context.queryClient.ensureQueryData(teamQuery()),
  head: () =>
    appHead("Query Chat", "Team chat for product matching doubts, replies and screenshots."),
  component: QueriesPage,
});

function QueriesPage() {
  const { me } = Route.useRouteContext();
  const { data: team } = useSuspenseQuery(teamQuery());
  const { setUnreadQueries, pendingFocusMessageId, setPendingFocusMessageId } = useShell();
  const { message } = Route.useSearch();
  const navigate = useNavigate();
  const activeFocusId = message ?? pendingFocusMessageId ?? undefined;
  const clearFocus = useCallback(() => {
    setPendingFocusMessageId(null);
    if (message) void navigate({ to: "/queries", search: {}, replace: true });
  }, [message, navigate, setPendingFocusMessageId]);
  if (!me) return null;
  return (
    <div className="qd-fullscreen">
      <QueryDeskPage
        currentUserId={me.id}
        currentUsername={me.username}
        currentDisplayName={me.name}
        currentRole={me.role}
        teamSize={team.length}
        team={team}
        isAdmin={me.role === "admin"}
        onUnreadChange={setUnreadQueries}
        focusMessageId={activeFocusId}
        onFocusHandled={clearFocus}
      />
    </div>
  );
}

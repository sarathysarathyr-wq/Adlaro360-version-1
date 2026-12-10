import { useCallback } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import MeetSpacePage from "@/components/meet-space/MeetSpacePage";
import { extractMeetRoomId } from "@/lib/meet-rules";
import { appHead } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/meet")({
  validateSearch: (search: Record<string, unknown>): { room?: string } => {
    const raw = typeof search["room"] === "string" ? search["room"] : "";
    const valid = extractMeetRoomId(raw);
    return valid ? { room: valid } : {};
  },
  head: () =>
    appHead(
      "Meet Space",
      "Real-time voice, screen sharing, and meeting invitations for MatchQA teams.",
    ),
  component: MeetRoutePage,
});

function MeetRoutePage() {
  const { room } = Route.useSearch();
  const { me } = Route.useRouteContext();
  const navigate = useNavigate();

  const handleRoomChange = useCallback(
    (nextRoomId: string | undefined) => {
      void navigate({
        to: "/meet",
        search: nextRoomId ? { room: nextRoomId } : {},
        replace: true,
      });
    },
    [navigate],
  );

  return (
    <MeetSpacePage
      initialRoomId={room ?? ""}
      onRoomChange={handleRoomChange}
      currentUserId={me?.id}
      currentUserRole={me?.role}
      currentUserName={me?.name}
    />
  );
}

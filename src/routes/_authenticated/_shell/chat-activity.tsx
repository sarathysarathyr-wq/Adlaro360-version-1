import { createFileRoute } from "@tanstack/react-router";
import QueryDeskDashboardPage from "@/components/query-desk/QueryDeskDashboard";
import { appHead, requireAdminRoute } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/chat-activity")({
  beforeLoad: requireAdminRoute,
  head: () => appHead("Chat activity", "Doubt counts and daily and monthly screenshot tracking for the Queries chat."),
  component: QueryDeskDashboardPage,
});

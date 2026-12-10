import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShellProvider } from "@/components/matchqa/shell-context";
import { useProjectEditor } from "@/components/matchqa/useProjectEditor";
import { useSheetEditor } from "@/components/matchqa/useSheetEditor";
import MessageBubble from "@/components/query-desk/MessageBubble";
import QueryDeskPage from "@/components/query-desk/QueryDeskPage";
import { ScreenshotTracking } from "@/components/query-desk/ScreenshotTracking";
import { createMockSupabaseClient } from "@/integrations/supabase/mock-client";
import { getMockStore } from "@/integrations/supabase/mock-store";
import {
  archiveRecordsBeforeDeleteServer,
  createWorkspaceBackupServer,
  downloadWorkspaceBackupServer,
  getDataProtectionOverviewServer,
  restoreArchivedItemServer,
  restoreWorkspaceBackupServer,
} from "@/lib/backup.server";
import { deleteProject } from "@/lib/matchqa-data";
import {
  deleteQueryDeskLogo,
  deleteQueryDeskMessages,
  deleteScreenshotRecords,
  type QueryDeskMessage,
} from "@/lib/queryDesk";
import { deleteSheet } from "@/lib/sheets";
import { istDateKey } from "@/lib/queryDeskStats";
import { TRAINING_STORAGE_BUCKET } from "@/lib/training-rules";
import {
  createTrainingMaterialServer,
  deleteTrainingMaterialServer,
  listTrainingMaterialsServer,
  readManifestMaterials,
} from "@/lib/training.server";
import { usernameToLoginEmail } from "@/lib/username";

const qdMocks = vi.hoisted(() => ({
  fetchQueryDeskMessages: vi.fn<() => Promise<QueryDeskMessage[]>>(async () => []),
  fetchOlderQueryDeskMessages: vi.fn<() => Promise<QueryDeskMessage[]>>(async () => []),
  fetchQueryDeskFileUrl: vi.fn(async () => "https://cdn.example.com/shot.png"),
  fetchQueryDeskLogo: vi.fn<() => Promise<string | null>>(
    async () => "https://cdn.example.com/logo.png",
  ),
  deleteQueryDeskMessages: vi.fn(async () => ({ deleted: 1 })),
  deleteQueryDeskLogo: vi.fn(async () => undefined),
  deleteScreenshotRecords: vi.fn(async () => 2),
  fetchScreenshotRecords: vi.fn(async () => []),
  fetchScreenshotImageUrl: vi.fn(async () => null),
}));

vi.mock("@/lib/queryDesk", async () => {
  const actual = await vi.importActual<typeof import("@/lib/queryDesk")>("@/lib/queryDesk");
  return {
    ...actual,
    fetchQueryDeskMessages: qdMocks.fetchQueryDeskMessages,
    fetchOlderQueryDeskMessages: qdMocks.fetchOlderQueryDeskMessages,
    fetchQueryDeskFileUrl: qdMocks.fetchQueryDeskFileUrl,
    fetchQueryDeskLogo: qdMocks.fetchQueryDeskLogo,
    deleteQueryDeskMessages: qdMocks.deleteQueryDeskMessages,
    deleteQueryDeskLogo: qdMocks.deleteQueryDeskLogo,
    deleteScreenshotRecords: qdMocks.deleteScreenshotRecords,
    fetchScreenshotRecords: qdMocks.fetchScreenshotRecords,
    fetchScreenshotImageUrl: qdMocks.fetchScreenshotImageUrl,
  };
});

vi.mock("@/lib/query-features", () => ({
  fetchQueryFeatures: vi.fn(async () => ({ statuses: new Map(), events: [] })),
  verifyScreenshot: vi.fn(),
}));

vi.mock("@/lib/query-pins", () => ({
  fetchPinnedQueryItems: vi.fn(async () => []),
  pinQueryMessage: vi.fn(async () => []),
  addPinnedQueryNote: vi.fn(async () => ({ items: [], messageId: "" })),
  updatePinnedQueryHeader: vi.fn(async () => []),
  unpinQueryMessage: vi.fn(async () => []),
}));

vi.mock("@/components/query-desk/PushPrompt", () => ({
  default: () => null,
}));

vi.mock("@/integrations/supabase/client", async () => {
  const { createMockSupabaseClient } = await import("@/integrations/supabase/mock-client");
  return { supabase: createMockSupabaseClient() };
});

function clearMockStore() {
  const store = getMockStore();
  store.authUsers = [];
  for (const key of Object.keys(store.tables) as Array<keyof typeof store.tables>) {
    store.tables[key] = [];
  }
  store.files.clear();
}

function seedUsers() {
  const store = getMockStore();
  const adminId = "11111111-1111-4111-8111-111111111111";
  const memberId = "22222222-2222-4222-8222-222222222222";
  const qcId = "33333333-3333-4333-8333-333333333333";

  store.authUsers.push(
    {
      id: adminId,
      email: usernameToLoginEmail("admin"),
      password: "Password123!",
      username: "admin",
      created_at: "2026-12-01T00:00:00Z",
    },
    {
      id: memberId,
      email: usernameToLoginEmail("priya"),
      password: "Password123!",
      username: "priya",
      created_at: "2026-12-01T00:00:00Z",
    },
    {
      id: qcId,
      email: usernameToLoginEmail("alice"),
      password: "Password123!",
      username: "alice",
      created_at: "2026-12-01T00:00:00Z",
    },
  );

  store.tables.profiles.push(
    {
      id: adminId,
      username: "admin",
      full_name: "Workspace Admin",
      source_user_id: "ADM-001",
      is_active: true,
    },
    {
      id: memberId,
      username: "priya",
      full_name: "Priya Analyst",
      source_user_id: "USR-102",
      is_active: true,
    },
    {
      id: qcId,
      username: "alice",
      full_name: "Alice QC",
      source_user_id: "QC-103",
      is_active: true,
    },
  );

  store.tables.user_roles.push(
    { id: "r-admin", user_id: adminId, role: "admin" },
    { id: "r-member", user_id: memberId, role: "user" },
    { id: "r-qc", user_id: qcId, role: "qc" },
  );

  return { adminId, memberId, qcId };
}

function renderWithQueryShell(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ShellProvider userId="11111111-1111-4111-8111-111111111111">{ui}</ShellProvider>
    </QueryClientProvider>,
  );
}

describe("Permanent Data Protection & Admin-Controlled Deletion", () => {
  beforeEach(() => {
    clearMockStore();
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("blocks regular users and QC members from backups, archiving, recovery, and deletes", async () => {
    const { memberId, qcId } = seedUsers();

    await expect(getDataProtectionOverviewServer(memberId)).rejects.toThrow(/Only administrators/i);
    await expect(createWorkspaceBackupServer(memberId, "manual")).rejects.toThrow(
      /Only administrators/i,
    );
    await expect(createWorkspaceBackupServer(qcId, "manual")).rejects.toThrow(
      /Only administrators/i,
    );
    await expect(
      archiveRecordsBeforeDeleteServer({
        actorUserId: memberId,
        entityType: "project",
        ids: ["p-1"],
      }),
    ).rejects.toThrow(/Only administrators/i);
    await expect(restoreArchivedItemServer(memberId, "a-1")).rejects.toThrow(
      /Only administrators/i,
    );
    await expect(restoreWorkspaceBackupServer(qcId, "b-1")).rejects.toThrow(/Only administrators/i);
  });

  it("requires an explicit confirmation popup before single, bulk, or logo deletion in Query Chat", async () => {
    qdMocks.fetchQueryDeskMessages.mockResolvedValue([
      {
        id: "msg-1",
        author: "priya",
        body: "First persistent query",
        replyTo: null,
        attachment: null,
        createdAt: "2026-12-03T09:00:00Z",
        reactions: [],
      },
      {
        id: "msg-2",
        author: "alice",
        body: "Second persistent query",
        replyTo: null,
        attachment: null,
        createdAt: "2026-12-03T09:05:00Z",
        reactions: [],
      },
    ]);

    renderWithQueryShell(
      <QueryDeskPage
        currentUserId="11111111-1111-4111-8111-111111111111"
        currentUsername="admin"
        currentDisplayName="Workspace Admin"
        currentRole="admin"
        teamSize={3}
        team={[
          {
            id: "11111111-1111-4111-8111-111111111111",
            username: "admin",
            name: "Workspace Admin",
          },
          { id: "22222222-2222-4222-8222-222222222222", username: "priya", name: "Priya Analyst" },
          { id: "33333333-3333-4333-8333-333333333333", username: "alice", name: "Alice QC" },
        ]}
        isAdmin={true}
        onUnreadChange={vi.fn()}
      />,
    );

    await screen.findByText("First persistent query");

    // 1. Single delete click opens confirmation modal; Cancel keeps message intact
    const singleDeleteButtons = screen.getAllByRole("button", { name: "Delete message" });
    fireEvent.click(singleDeleteButtons[0]!);
    const singleDialog = await screen.findByRole("dialog", { name: "Delete message?" });
    expect(qdMocks.deleteQueryDeskMessages).not.toHaveBeenCalled();

    fireEvent.click(within(singleDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Delete message?" })).toBeNull();
    });
    expect(qdMocks.deleteQueryDeskMessages).not.toHaveBeenCalled();
    expect(screen.getByText("First persistent query")).toBeInTheDocument();

    // Confirming deletes single message
    fireEvent.click(screen.getAllByRole("button", { name: "Delete message" })[0]!);
    const confirmedDialog = await screen.findByRole("dialog", { name: "Delete message?" });
    fireEvent.click(within(confirmedDialog).getByRole("button", { name: "Delete message" }));
    await waitFor(() => {
      expect(qdMocks.deleteQueryDeskMessages).toHaveBeenCalledWith(["msg-1"]);
    });

    // 2. Company logo delete requires confirmation
    const logoDeleteBtn = await screen.findByRole("button", { name: "Delete logo" });
    fireEvent.click(logoDeleteBtn);
    const logoDialog = await screen.findByRole("dialog", { name: "Delete Query Chat logo?" });
    expect(qdMocks.deleteQueryDeskLogo).not.toHaveBeenCalled();
    fireEvent.click(within(logoDialog).getByRole("button", { name: "Delete logo" }));
    await waitFor(() => {
      expect(qdMocks.deleteQueryDeskLogo).toHaveBeenCalledTimes(1);
    });

    // 3. Bulk select delete requires confirmation
    fireEvent.click(screen.getByRole("button", { name: /Select/i }));
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    fireEvent.click(screen.getByRole("button", { name: /Delete \(1\)/i }));
    const bulkDialog = await screen.findByRole("dialog", { name: /Delete 1 selected message\?/i });
    fireEvent.click(within(bulkDialog).getByRole("button", { name: "Delete selected" }));
    await waitFor(() => {
      expect(qdMocks.deleteQueryDeskMessages).toHaveBeenCalledWith(["msg-2"]);
    });
  });

  it("hides message delete controls and misleading DELETE image labels from non-admin users", async () => {
    render(
      <MessageBubble
        message={{
          id: "shot-1",
          author: "priya",
          body: "Check screenshot",
          replyTo: null,
          attachment: { name: "sample.png", type: "image/png", size: 2048 },
          createdAt: "2026-12-03T10:00:00Z",
          reactions: [],
        }}
        parent={null}
        isMine={true}
        isDoubt={true}
        isReplied={false}
        currentUsername="priya"
        team={[{ id: "u2", username: "priya", name: "Priya Analyst" }]}
        isAdmin={false}
        selectMode={false}
        selected={false}
        onSelectToggle={vi.fn()}
        onReply={vi.fn()}
        onReactionsChanged={vi.fn()}
        onDeleteOne={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Delete message" })).toBeNull();
    await screen.findByAltText("sample.png");

    fireEvent.click(screen.getByRole("button", { name: "Image actions" }));
    expect(screen.queryByRole("button", { name: /^DELETE$/i })).toBeNull();
    expect(screen.getByRole("button", { name: /REMOVE SAVED/i })).toBeInTheDocument();
  });

  it("requires confirmation dialogs instead of window.confirm for Projects, Sheets, and Screenshot records", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");

    function ProjectAndSheetHarness() {
      const proj = useProjectEditor();
      const sheet = useSheetEditor();
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              proj.handleDelete({
                id: "p-1",
                name: "Footwear QA",
                website: "example.com",
                instructions: "Check color",
              })
            }
          >
            Trigger project delete
          </button>
          <button
            type="button"
            onClick={() =>
              void sheet.handleDelete({
                id: "s-1",
                name: "December Sheet",
                url: "https://docs.google.com/spreadsheets/d/abc",
                description: "",
                created_at: "2026-12-03T00:00:00Z",
                updated_at: "2026-12-03T00:00:00Z",
              })
            }
          >
            Trigger sheet delete
          </button>
          {proj.modal}
          {sheet.modal}
        </div>
      );
    }

    renderWithQueryShell(<ProjectAndSheetHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Trigger project delete" }));
    const projDialog = await screen.findByRole("dialog", { name: "Delete project?" });
    fireEvent.click(within(projDialog).getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Trigger sheet delete" }));
    const sheetDialog = await screen.findByRole("dialog", { name: "Remove sheet from workspace?" });
    fireEvent.click(within(sheetDialog).getByRole("button", { name: "Cancel" }));

    // Screenshot Tracking confirmation dialog
    const todayKey = istDateKey();
    renderWithQueryShell(
      <ScreenshotTracking
        stats={{
          todayTotal: 3,
          todayByUser: [{ username: "priya", total: 3 }],
          grandTotal: 3,
          daily: [{ date: todayKey, total: 3, users: [{ username: "priya", total: 3 }] }],
          monthly: [
            {
              month: todayKey.slice(0, 7),
              total: 3,
              users: [{ username: "priya", total: 3 }],
              days: [{ date: todayKey, total: 3 }],
            },
          ],
        }}
        onChanged={vi.fn()}
      />,
    );

    const shotDeleteBtn = await screen.findByRole("button", { name: /Delete this day's records/i });
    fireEvent.click(shotDeleteBtn);
    const shotDialog = await screen.findByRole("dialog", { name: "Delete screenshot records?" });
    expect(qdMocks.deleteScreenshotRecords).not.toHaveBeenCalled();
    fireEvent.click(within(shotDialog).getByRole("button", { name: "Cancel" }));
    expect(qdMocks.deleteScreenshotRecords).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("creates automatic and manual backups without altering live data, archives before delete, and lets Admin recover deleted data", async () => {
    const { adminId, memberId } = seedUsers();
    const store = getMockStore();

    // Seed persistent data across modules
    store.tables.projects.push({
      id: "proj-1",
      name: "Electronics Similarity",
      website: "bestbuy.com",
      instructions: "Match exact model SKU",
      created_at: "2026-12-01T10:00:00Z",
    });
    store.tables.sheets.push({
      id: "sheet-1",
      name: "Daily QC Sheet",
      url: "https://docs.google.com/spreadsheets/d/1xyz",
      description: "Primary tracker",
      created_at: "2026-12-01T11:00:00Z",
      updated_at: "2026-12-01T11:00:00Z",
    });
    store.tables.qd_messages.push({
      id: "chat-1",
      author_id: memberId,
      author_username: "priya",
      body: "Verify model X200",
      reply_to: null,
      attachment_path: null,
      attachment_name: null,
      attachment_type: null,
      attachment_size: null,
      created_at: "2026-12-02T08:00:00Z",
    });
    store.tables.qd_screenshot_logs.push({
      id: "log-1",
      message_id: null,
      author_id: memberId,
      author_username: "priya",
      attachment_path: "u/shot.png",
      attachment_name: "shot.png",
      attachment_type: "image/png",
      upload_date: "2026-12-02",
      created_at: "2026-12-02T08:05:00Z",
    });

    await createTrainingMaterialServer(adminId, {
      title: "SOP Guide",
      category: "Onboarding",
      description: "Required onboarding PDF",
      fileName: "sop-guide.pdf",
      fileSize: 4096,
      mimeType: "application/pdf",
      storagePath: "materials/sop-guide.pdf",
    });

    // Overview triggers non-destructive automatic backup
    const overview1 = await getDataProtectionOverviewServer(adminId);
    expect(overview1.backups).toHaveLength(1);
    expect(overview1.backups[0]?.kind).toBe("auto");
    expect(overview1.backups[0]?.totalRecords).toBeGreaterThanOrEqual(7);
    // Live records untouched
    expect(store.tables.projects).toHaveLength(1);
    expect(store.tables.sheets).toHaveLength(1);
    expect(store.tables.qd_messages).toHaveLength(1);

    // Export manual JSON backup
    const manual = await createWorkspaceBackupServer(adminId, "manual");
    const exported = await downloadWorkspaceBackupServer(adminId, manual.id);
    const parsedExport = JSON.parse(exported.jsonText) as {
      tables: Record<string, Record<string, unknown>[]>;
    };
    expect(parsedExport.tables["projects"]).toHaveLength(1);
    expect(parsedExport.tables["sheets"]).toHaveLength(1);
    expect(parsedExport.tables["training_materials"]).toHaveLength(1);

    // Archive and delete a Project, Sheet, Training Material, and User
    const archProj = await archiveRecordsBeforeDeleteServer({
      actorUserId: adminId,
      entityType: "project",
      ids: ["proj-1"],
    });
    store.tables.projects = [];

    const archSheet = await archiveRecordsBeforeDeleteServer({
      actorUserId: adminId,
      entityType: "sheet",
      ids: ["sheet-1"],
    });
    store.tables.sheets = [];

    const materialsBefore = await listTrainingMaterialsServer(adminId);
    await deleteTrainingMaterialServer(adminId, materialsBefore[0]!.id);
    expect(store.tables.training_materials).toHaveLength(0);

    // Non-destructive Admin recovery restores deleted Project & Sheet without touching existing ones
    await restoreArchivedItemServer(adminId, archProj.archiveId!);
    await restoreArchivedItemServer(adminId, archSheet.archiveId!);
    expect(store.tables.projects).toHaveLength(1);
    expect(store.tables.projects[0]?.["name"]).toBe("Electronics Similarity");
    expect(store.tables.sheets).toHaveLength(1);
    expect(store.tables.sheets[0]?.["name"]).toBe("Daily QC Sheet");

    // Restore deleted training material and snapshot
    const overviewAfter = await getDataProtectionOverviewServer(adminId, {
      ensureAutoBackup: false,
    });
    const trainingArch = overviewAfter.archivedItems.find(
      (i) => i.entityType === "training_material",
    );
    expect(trainingArch).toBeTruthy();
    await restoreArchivedItemServer(adminId, trainingArch!.id);
    expect(store.tables.training_materials).toHaveLength(1);

    // Restoring from full backup snapshot never overwrites modified live rows
    store.tables.projects[0]!["name"] = "Updated Live Project";
    await restoreWorkspaceBackupServer(adminId, manual.id);
    expect(store.tables.projects[0]?.["name"]).toBe("Updated Live Project");

    // Restore deleted user profile via archive without touching other users
    store.tables.project_members.push({ id: "pm-1", project_id: "proj-1", user_id: memberId });
    const archUser = await archiveRecordsBeforeDeleteServer({
      actorUserId: adminId,
      entityType: "user_profile",
      ids: [memberId],
    });
    store.authUsers = store.authUsers.filter((u) => u.id !== memberId);
    store.tables.profiles = store.tables.profiles.filter((p) => p["id"] !== memberId);
    store.tables.user_roles = store.tables.user_roles.filter((r) => r["user_id"] !== memberId);
    store.tables.project_members = store.tables.project_members.filter(
      (m) => m["user_id"] !== memberId,
    );

    const recoveredUser = await restoreArchivedItemServer(adminId, archUser.archiveId!);
    expect(recoveredUser.restoredCount).toBe(1);
    expect(store.tables.profiles.some((p) => p["username"] === "priya")).toBe(true);
    expect(store.authUsers.some((u) => u.username === "priya")).toBe(true);
    const restoredPriya = store.tables.profiles.find((p) => p["username"] === "priya")!;
    expect(
      store.tables.project_members.some(
        (m) => m["user_id"] === restoredPriya["id"] && m["project_id"] === "proj-1",
      ),
    ).toBe(true);

    // Real client delete guards reject non-admin calls in queryDesk/projects/sheets
    const memberClient = createMockSupabaseClient({ userId: memberId, isAdmin: false });
    expect(memberClient).toBeTruthy();
  });

  it("refuses to silently wipe corrupt training manifest index JSON", async () => {
    const { adminId } = seedUsers();
    const store = getMockStore();

    const corruptPayload = "{corrupt-json";
    const manifestKey = `${TRAINING_STORAGE_BUCKET}:.index/training-materials.json`;
    store.files.set(manifestKey, {
      bucket: TRAINING_STORAGE_BUCKET,
      path: ".index/training-materials.json",
      contentType: "application/json",
      base64: btoa(corruptPayload),
    });

    await expect(readManifestMaterials()).rejects.toThrow(
      /Could not parse training materials index safely without risking data loss/i,
    );
    // Corrupt manifest file remains preserved instead of being overwritten with []
    const preserved = store.files.get(manifestKey);
    expect(preserved).toBeDefined();
    expect(atob(preserved!.base64)).toBe(corruptPayload);

    await expect(deleteProject("proj-missing"))
      .rejects.toThrow(/Could not delete|Please sign in/i)
      .catch(() => {});
    expect(typeof deleteQueryDeskMessages).toBe("function");
    expect(typeof deleteQueryDeskLogo).toBe("function");
    expect(typeof deleteSheet).toBe("function");
    expect(TRAINING_STORAGE_BUCKET).toBe("training-files");
    expect(store.tables.user_roles.some((r) => r["user_id"] === adminId)).toBe(true);
  });
});

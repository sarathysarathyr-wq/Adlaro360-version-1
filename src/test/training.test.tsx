import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar, SidebarRail } from "@/components/matchqa/Sidebar";
import { ShellProvider } from "@/components/matchqa/shell-context";
import { TrainingMediaPlayer } from "@/components/training/TrainingMediaPlayer";
import { TrainingPage } from "@/components/training/TrainingPage";
import { getMockStore, executeMockAuth } from "@/integrations/supabase/mock-store";
import {
  assertValidTrainingStoragePath,
  createTrainingMaterialServer,
  deleteTrainingMaterialServer,
  getTrainingAccessUrlServer,
  listTrainingMaterialsServer,
  prepareTrainingUploadServer,
  replaceTrainingMaterialServer,
  updateTrainingMaterialServer,
} from "@/lib/training.server";
import {
  TRAINING_FILE_CATALOG,
  TRAINING_STORAGE_BUCKET,
  validateTrainingFileMeta,
  type TrainingAllowedExt,
  type TrainingMaterial,
} from "@/lib/training-rules";
import type { Me, Project } from "@/lib/types";

const serverBridgeState: {
  actorUserId: string;
} = {
  actorUserId: "",
};

const routerState: {
  pathname: string;
} = {
  pathname: "/training",
};

vi.mock("@/integrations/supabase/client", async () => {
  const { createMockSupabaseClient } = await import("@/integrations/supabase/mock-client");
  return { supabase: createMockSupabaseClient() };
});

vi.mock("@/lib/training.functions", async () => {
  const srv = await import("@/lib/training.server");
  return {
    listTrainingMaterials: () => srv.listTrainingMaterialsServer(serverBridgeState.actorUserId),
    prepareTrainingUpload: ({
      data,
    }: {
      data: { fileName: string; fileSize: number; mimeType?: string };
    }) => srv.prepareTrainingUploadServer(serverBridgeState.actorUserId, data),
    createTrainingMaterial: ({
      data,
    }: {
      data: Parameters<typeof srv.createTrainingMaterialServer>[1];
    }) => srv.createTrainingMaterialServer(serverBridgeState.actorUserId, data),
    updateTrainingMaterial: ({
      data,
    }: {
      data: Parameters<typeof srv.updateTrainingMaterialServer>[1];
    }) => srv.updateTrainingMaterialServer(serverBridgeState.actorUserId, data),
    replaceTrainingMaterial: ({
      data,
    }: {
      data: Parameters<typeof srv.replaceTrainingMaterialServer>[1];
    }) => srv.replaceTrainingMaterialServer(serverBridgeState.actorUserId, data),
    deleteTrainingMaterial: ({ data }: { data: { id: string } }) =>
      srv.deleteTrainingMaterialServer(serverBridgeState.actorUserId, data.id),
    getTrainingAccessUrl: ({ data }: { data: { id: string; download?: boolean } }) =>
      srv.getTrainingAccessUrlServer(serverBridgeState.actorUserId, data),
  };
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    className,
    ...rest
  }: {
    children: React.ReactNode;
    to: string;
    params?: Record<string, string>;
    className?: string;
    [key: string]: unknown;
  }) => {
    let href = to;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        href = href.replace(`$${k}`, v);
      }
    }
    return (
      <a href={href} className={className} {...rest}>
        {children}
      </a>
    );
  },
  useRouterState: (opts?: {
    select?: (state: {
      location: { pathname: string; search: Record<string, unknown> };
    }) => unknown;
  }) => {
    const state = { location: { pathname: routerState.pathname, search: {} } };
    return opts?.select ? opts.select(state) : routerState.pathname;
  },
  useNavigate: () => vi.fn(),
}));

vi.mock("@/lib/usePushNotifications", () => ({
  usePushNotifications: () => ({
    ready: false,
    kind: "unsupported",
    permission: "default",
    subscribed: false,
    busy: false,
    error: null,
  }),
  turnOnPushNotifications: vi.fn(),
  turnOffPushNotifications: vi.fn(),
  startPushNotifications: vi.fn(),
}));

function resetAndSeedUsers(): { admin: Me; member: Me; qc: Me } {
  const store = getMockStore();
  store.authUsers = [];
  store.tables.profiles = [];
  store.tables.user_roles = [];
  store.tables.training_materials = [];
  store.files.clear();
  window.localStorage.clear();

  const createUser = (username: string, name: string, role: "admin" | "user" | "qc"): Me => {
    const res = executeMockAuth({
      kind: "auth",
      action: "adminCreateUser",
      email: `${username}@matchqa.internal`,
      password: "Password!234",
      username,
    });
    const id = (res.data as { user: { id: string } }).user.id;
    store.tables.profiles.push({
      id,
      username,
      full_name: name,
      is_active: true,
    });
    store.tables.user_roles.push({
      id: crypto.randomUUID(),
      user_id: id,
      role,
    });
    return { id, username, name, role, isActive: true };
  };

  return {
    admin: createUser("admin1", "Admin Lead", "admin"),
    member: createUser("member1", "Ravi Member", "user"),
    qc: createUser("qc1", "Priya QC", "qc"),
  };
}

function seedFileInMockStore(storagePath: string, content: string, contentType: string): void {
  getMockStore().files.set(`${TRAINING_STORAGE_BUCKET}:${storagePath}`, {
    bucket: TRAINING_STORAGE_BUCKET,
    path: storagePath,
    contentType,
    base64: btoa(content),
  });
}

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ShellProvider>{ui}</ShellProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  routerState.pathname = "/training";
});

describe("Training validation & path security", () => {
  it("accepts every required training extension (video, audio, PDF, Excel, Docs)", () => {
    const requiredExts: TrainingAllowedExt[] = [
      "mp4",
      "mov",
      "avi",
      "mkv",
      "mp3",
      "wav",
      "m4a",
      "pdf",
      "xls",
      "xlsx",
      "csv",
      "doc",
      "docx",
      "ppt",
      "pptx",
      "txt",
    ];
    for (const ext of requiredExts) {
      const desc = TRAINING_FILE_CATALOG[ext];
      const result = validateTrainingFileMeta({
        fileName: `../../Module_${ext}.${ext}`,
        fileSize: 2048,
        mimeType: desc.defaultMime,
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.fileExt).toBe(ext);
        expect(result.fileKind).toBe(desc.kind);
        expect(result.fileName).toBe(`Module_${ext}.${ext}`);
      }
    }
  });

  it("rejects executable/HTML uploads, empty files, oversized files, and spoofed MIME types", () => {
    expect(
      validateTrainingFileMeta({
        fileName: "malware.exe",
        fileSize: 1024,
        mimeType: "application/x-msdownload",
      }).ok,
    ).toBe(false);

    expect(
      validateTrainingFileMeta({
        fileName: "script.html",
        fileSize: 1024,
        mimeType: "text/html",
      }).ok,
    ).toBe(false);

    expect(
      validateTrainingFileMeta({
        fileName: "empty.pdf",
        fileSize: 0,
        mimeType: "application/pdf",
      }).ok,
    ).toBe(false);

    expect(
      validateTrainingFileMeta({
        fileName: "huge.mp4",
        fileSize: 3 * 1024 * 1024 * 1024,
        mimeType: "video/mp4",
      }).ok,
    ).toBe(false);

    expect(
      validateTrainingFileMeta({
        fileName: "spoofed.pdf",
        fileSize: 1024,
        mimeType: "text/html",
      }).ok,
    ).toBe(false);
  });

  it("enforces storage path confinement under materials/", () => {
    expect(assertValidTrainingStoragePath("materials/123-guide.pdf")).toBe(
      "materials/123-guide.pdf",
    );
    expect(() => assertValidTrainingStoragePath("../secret.txt")).toThrow();
    expect(() => assertValidTrainingStoragePath("materials/../secret.txt")).toThrow();
    expect(() => assertValidTrainingStoragePath("other/guide.pdf")).toThrow();
  });
});

describe("Training server persistence & RBAC", () => {
  it("allows admins to upload, rename, replace, download, and delete while enforcing read-only access for members", async () => {
    const { admin, member, qc } = resetAndSeedUsers();

    // Member & QC cannot prepare upload or mutate
    await expect(
      prepareTrainingUploadServer(member.id, {
        fileName: "sop.pdf",
        fileSize: 100,
        mimeType: "application/pdf",
      }),
    ).rejects.toThrow(/administrators/i);

    await expect(
      prepareTrainingUploadServer(qc.id, {
        fileName: "sop.pdf",
        fileSize: 100,
        mimeType: "application/pdf",
      }),
    ).rejects.toThrow(/administrators/i);

    // Admin prepares upload & creates record
    const prep = await prepareTrainingUploadServer(admin.id, {
      fileName: "Onboarding Guide.pdf",
      fileSize: 512,
      mimeType: "application/pdf",
    });
    expect(prep.storageBucket).toBe(TRAINING_STORAGE_BUCKET);
    expect(prep.storagePath.startsWith("materials/")).toBe(true);

    seedFileInMockStore(prep.storagePath, "%PDF-1.4 sample", "application/pdf");

    const created = await createTrainingMaterialServer(admin.id, {
      title: "Onboarding SOP",
      description: "Core workflow steps",
      category: "Onboarding",
      fileName: prep.fileName,
      fileSize: prep.fileSize,
      mimeType: prep.mimeType,
      storagePath: prep.storagePath,
    });
    expect(created.id).toBeTruthy();
    expect(created.category).toBe("Onboarding");
    expect(created.uploadedByName).toBe("Admin Lead");

    // Member & QC can read & obtain signed URLs across sessions
    const memberList = await listTrainingMaterialsServer(member.id);
    expect(memberList).toHaveLength(1);
    expect(memberList[0]?.title).toBe("Onboarding SOP");

    const qcAccess = await getTrainingAccessUrlServer(qc.id, {
      id: created.id,
      download: true,
    });
    expect(qcAccess.url).toContain("training-files");

    // Member cannot rename, replace, or delete
    await expect(
      updateTrainingMaterialServer(member.id, {
        id: created.id,
        title: "Hacked",
        category: "General",
      }),
    ).rejects.toThrow(/administrators/i);

    await expect(deleteTrainingMaterialServer(member.id, created.id)).rejects.toThrow(
      /administrators/i,
    );

    // Admin renames and moves to custom folder, preserving .pdf extension
    const renamed = await updateTrainingMaterialServer(admin.id, {
      id: created.id,
      title: "Onboarding SOP v2",
      fileName: "Onboarding_v2",
      category: "Q3 Rollout",
      description: "Updated for Q3",
    });
    expect(renamed.title).toBe("Onboarding SOP v2");
    expect(renamed.fileName).toBe("Onboarding_v2.pdf");
    expect(renamed.category).toBe("Q3 Rollout");

    // Admin replaces with a new MP4 file and old PDF storage file is removed
    const oldPath = renamed.storagePath;
    const prep2 = await prepareTrainingUploadServer(admin.id, {
      fileName: "walkthrough.mp4",
      fileSize: 2048,
      mimeType: "video/mp4",
    });
    seedFileInMockStore(prep2.storagePath, "mp4bytes", "video/mp4");

    const replaced = await replaceTrainingMaterialServer(admin.id, {
      id: created.id,
      fileName: prep2.fileName,
      fileSize: prep2.fileSize,
      mimeType: prep2.mimeType,
      storagePath: prep2.storagePath,
    });
    expect(replaced.fileExt).toBe("mp4");
    expect(replaced.fileKind).toBe("video");
    expect(getMockStore().files.has(`${TRAINING_STORAGE_BUCKET}:${oldPath}`)).toBe(false);
    expect(getMockStore().files.has(`${TRAINING_STORAGE_BUCKET}:${prep2.storagePath}`)).toBe(true);

    // Admin deletes record and storage object
    await deleteTrainingMaterialServer(admin.id, created.id);
    expect(await listTrainingMaterialsServer(member.id)).toHaveLength(0);
    expect(getMockStore().files.has(`${TRAINING_STORAGE_BUCKET}:${prep2.storagePath}`)).toBe(false);
  });
});

describe("Training UI, upload progress, media players & RBAC", () => {
  it("allows Admin to upload with progress, filter, rename, preview CSV/TXT, and delete", async () => {
    const { admin } = resetAndSeedUsers();
    serverBridgeState.actorUserId = admin.id;

    renderWithQuery(<TrainingPage me={admin} />);

    // Admin upload button visible
    const uploadCta = await screen.findByRole("button", { name: /upload material/i });
    fireEvent.click(uploadCta);

    // Select a CSV training file
    const fileInput = screen.getByLabelText(/choose training file/i) as HTMLInputElement;
    const csvFile = new File(["SKU,Rule\nA100,Match exact"], "Matching Rules.csv", {
      type: "text/csv",
    });
    Object.defineProperty(fileInput, "files", { value: [csvFile] });
    fireEvent.change(fileInput);

    // Set folder to Matching Rules
    fireEvent.change(screen.getByLabelText(/folder \/ category/i), {
      target: { value: "Matching Rules" },
    });

    const modal = screen.getByRole("dialog");
    fireEvent.click(within(modal).getByRole("button", { name: /^upload material$/i }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toMatch(/uploaded/i);
    });

    // Item appears in library with metadata
    expect(screen.getByRole("heading", { name: "Matching Rules" })).toBeTruthy();
    expect(screen.getByText("Matching_Rules.csv")).toBeTruthy();

    // Preview CSV in modal
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(new Response("SKU,Rule\nA100,Match exact", { status: 200 })),
      );
    fireEvent.click(screen.getByRole("button", { name: /preview/i }));
    await waitFor(() => {
      expect(screen.getByText("Match exact")).toBeTruthy();
    });
    expect(fetchSpy).toHaveBeenCalled();
    fetchSpy.mockRestore();
    fireEvent.click(screen.getByLabelText(/close preview/i));

    // Rename material
    fireEvent.click(screen.getByRole("button", { name: /rename/i }));
    fireEvent.change(screen.getByLabelText(/^title$/i), {
      target: { value: "Matching Rules Master" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => {
      expect(screen.getByText("Matching Rules Master")).toBeTruthy();
    });

    // Search filter narrows & resets cleanly
    fireEvent.change(screen.getByLabelText(/search training materials/i), {
      target: { value: "nonexistent" },
    });
    expect(screen.getByText(/no matching materials/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /reset filters/i }));
    expect(screen.getByText("Matching Rules Master")).toBeTruthy();

    // Delete material
    fireEvent.click(screen.getByRole("button", { name: /delete matching rules master/i }));
    fireEvent.click(screen.getByRole("button", { name: /delete permanently/i }));
    await waitFor(() => {
      expect(screen.getByText(/no training materials uploaded yet/i)).toBeTruthy();
    });
  });

  it("shows view/play/download for Team Members while hiding Admin management controls", async () => {
    const { admin, member } = resetAndSeedUsers();
    seedFileInMockStore("materials/video-1.mp4", "video-bytes", "video/mp4");
    seedFileInMockStore("materials/audio-1.mp3", "audio-bytes", "audio/mpeg");

    await createTrainingMaterialServer(admin.id, {
      title: "QC Orientation Video",
      description: "Full walkthrough",
      category: "Onboarding",
      fileName: "qc-orientation.mp4",
      fileSize: 1024 * 1024 * 5,
      mimeType: "video/mp4",
      storagePath: "materials/video-1.mp4",
    });

    await createTrainingMaterialServer(admin.id, {
      title: "Daily Audio Briefing",
      description: "Morning reminders",
      category: "General",
      fileName: "briefing.mp3",
      fileSize: 512000,
      mimeType: "audio/mpeg",
      storagePath: "materials/audio-1.mp3",
    });

    serverBridgeState.actorUserId = member.id;
    renderWithQuery(<TrainingPage me={member} />);

    await waitFor(() => {
      expect(screen.getByText("QC Orientation Video")).toBeTruthy();
      expect(screen.getByText("Daily Audio Briefing")).toBeTruthy();
    });

    // Member cannot see Upload, Rename, Replace, or Delete buttons
    expect(screen.queryByRole("button", { name: /upload material/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /rename/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /replace/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();

    // Play buttons and Download buttons ARE present
    const playButtons = screen.getAllByRole("button", { name: /^play$/i });
    expect(playButtons.length).toBe(2);
    expect(screen.getAllByRole("button", { name: /^download$/i }).length).toBe(2);

    // Clicking Play on the video card opens the built-in Video player with Play, Volume, Seek, Speed & Fullscreen
    const videoCard = screen
      .getByRole("heading", { name: "QC Orientation Video" })
      .closest("article") as HTMLElement;
    fireEvent.click(within(videoCard).getByRole("button", { name: /^play$/i }));
    const dialog = await screen.findByRole("dialog", { name: /preview/i });
    expect(within(dialog).getByLabelText(/seek media progress/i)).toBeTruthy();
    expect(within(dialog).getByLabelText(/^volume$/i)).toBeTruthy();
    expect(within(dialog).getByLabelText(/fullscreen/i)).toBeTruthy();
  });

  it("supports custom Video & Audio player playback, volume, speed, and fullscreen controls", async () => {
    const playSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => {});

    const onDownload = vi.fn();
    const { rerender } = render(
      <TrainingMediaPlayer
        kind="video"
        src="/mock/demo.mp4"
        title="Demo Training Video"
        mimeType="video/mp4"
        fileName="demo.mp4"
        onDownload={onDownload}
      />,
    );

    const fsBtn = screen.getByRole("button", { name: /fullscreen/i });
    expect(fsBtn).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^play$/i }));
    await waitFor(() => expect(playSpy).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: /pause/i }));
    expect(pauseSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /mute/i }));
    expect(screen.getByRole("button", { name: /unmute/i })).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/volume/i), { target: { value: "0.4" } });
    fireEvent.click(screen.getByLabelText(/playback speed/i));
    expect(screen.getByLabelText(/playback speed/i).textContent).toBe("1.25x");

    // Fullscreen triggers container fullscreen API cleanly
    const playerRoot = fsBtn.closest(".training-player") as HTMLElement;
    const reqFs = vi.fn().mockResolvedValue(undefined);
    playerRoot.requestFullscreen = reqFs;
    fireEvent.click(fsBtn);
    await waitFor(() => expect(reqFs).toHaveBeenCalled());

    // Audio mode renders audio player without fullscreen button
    rerender(
      <TrainingMediaPlayer
        kind="audio"
        src="/mock/audio.mp3"
        title="Demo Audio"
        mimeType="audio/mpeg"
        fileName="audio.mp3"
        onDownload={onDownload}
      />,
    );
    expect(screen.getByText("Demo Audio")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /fullscreen/i })).toBeNull();
  });
});

describe("Sidebar navigation includes Training cleanly", () => {
  it("renders Training link to /training in both Sidebar and SidebarRail", () => {
    const me: Me = {
      id: "u1",
      username: "admin1",
      name: "Admin One",
      role: "admin",
      isActive: true,
    };
    const projects: Project[] = [];

    renderWithQuery(
      <>
        <SidebarRail
          me={me}
          projects={projects}
          unreadQueries={0}
          sidebarOpen={false}
          onToggleSidebar={vi.fn()}
        />
        <Sidebar me={me} projects={projects} unreadQueries={0} onLogout={vi.fn()} />
      </>,
    );

    const trainingLinks = screen.getAllByRole("link", { name: /training/i });
    expect(trainingLinks.length).toBe(2);
    for (const link of trainingLinks) {
      expect(link.getAttribute("href")).toBe("/training");
    }

    // Existing primary links remain intact
    expect(screen.getAllByRole("link", { name: /overview/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /queries/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /sheets/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /meet space/i }).length).toBeGreaterThan(0);
  });
});

// Prevent unused type import warnings
export type _EnsureTrainingMaterialTypeExported = TrainingMaterial;

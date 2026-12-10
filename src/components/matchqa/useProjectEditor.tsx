import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import { ProjectModal } from "@/components/matchqa/Modals";
import { useShell } from "@/components/matchqa/shell-context";
import { deleteProject, saveProject } from "@/lib/matchqa-data";
import type { Project } from "@/lib/types";

/** Shared create/edit/delete project flow for admin screens. */
export function useProjectEditor(options?: {
  onSaved?: (project: Project | null, isNew: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useShell();
  const [editing, setEditing] = useState<{ project: Project | null } | null>(null);
  const [deletingProject, setDeletingProject] = useState<Project | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["projects"] }),
      queryClient.invalidateQueries({ queryKey: ["team"] }),
    ]);

  const handleSave = async (name: string, website: string, instructions: string) => {
    if (!name) {
      showToast("Project name is required.");
      return;
    }
    const isNew = !editing?.project?.id;
    try {
      const saved = await saveProject(editing?.project?.id ?? null, {
        name,
        website,
        instructions,
      });
      await refresh();
      setEditing(null);
      options?.onSaved?.(saved, isNew);
      showToast(isNew ? `Created project "${name}".` : `Updated project "${name}".`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not save the project.");
    }
  };

  const handleDelete = (project: Project) => {
    setDeletingProject(project);
  };

  const confirmDelete = async () => {
    if (!deletingProject || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await deleteProject(deletingProject.id);
      await refresh();
      showToast(`Deleted project "${deletingProject.name}".`);
      setDeletingProject(null);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not delete the project.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const modal = (
    <>
      {editing && (
        <ProjectModal
          key={editing.project?.id ?? "new"}
          project={editing.project}
          onSave={handleSave}
          onCancel={() => setEditing(null)}
        />
      )}
      <ConfirmDeleteModal
        open={Boolean(deletingProject)}
        title="Delete project?"
        description="Only an Administrator can delete projects. A recovery snapshot will be saved before deletion."
        detail={deletingProject ? `Project: ${deletingProject.name}` : undefined}
        confirmLabel="Delete project"
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) setDeletingProject(null);
        }}
        onConfirm={confirmDelete}
      />
    </>
  );

  return { openEditor: (project: Project | null) => setEditing({ project }), handleDelete, modal };
}

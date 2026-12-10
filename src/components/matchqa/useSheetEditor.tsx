import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";
import { SheetModal } from "@/components/matchqa/SheetModal";
import { useShell } from "@/components/matchqa/shell-context";
import { deleteSheet, saveSheet, type Sheet } from "@/lib/sheets";

/** Admin add/edit/remove flow for Google Sheets. */
export function useSheetEditor() {
  const queryClient = useQueryClient();
  const { showToast } = useShell();
  const [editing, setEditing] = useState<{ sheet: Sheet | null } | null>(null);
  const [deletingSheet, setDeletingSheet] = useState<Sheet | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const pendingResolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sheets"] });

  const handleDelete = (sheet: Sheet): Promise<boolean> => {
    if (pendingResolverRef.current) {
      pendingResolverRef.current(false);
      pendingResolverRef.current = null;
    }
    setDeletingSheet(sheet);
    return new Promise<boolean>((resolve) => {
      pendingResolverRef.current = resolve;
    });
  };

  const finishDeletePrompt = (result: boolean) => {
    setDeletingSheet(null);
    const resolve = pendingResolverRef.current;
    pendingResolverRef.current = null;
    resolve?.(result);
  };

  const confirmDelete = async () => {
    if (!deletingSheet || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await deleteSheet(deletingSheet.id);
      await refresh();
      showToast("Sheet removed.");
      finishDeletePrompt(true);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not remove the sheet.");
      finishDeletePrompt(false);
    } finally {
      setDeleteBusy(false);
    }
  };

  const modal = (
    <>
      {editing && (
        <SheetModal
          sheet={editing.sheet}
          onCancel={() => setEditing(null)}
          onSave={async (values) => {
            await saveSheet(editing.sheet?.id ?? null, values);
            await refresh();
            setEditing(null);
            showToast(editing.sheet ? "Sheet updated." : "Sheet added.");
          }}
        />
      )}
      <ConfirmDeleteModal
        open={Boolean(deletingSheet)}
        title="Remove sheet from workspace?"
        description="The Google Sheet file itself is not deleted. A recovery snapshot will be saved in workspace backups."
        detail={deletingSheet ? `Sheet: ${deletingSheet.name}` : undefined}
        confirmLabel="Remove sheet"
        busy={deleteBusy}
        onCancel={() => {
          if (!deleteBusy) finishDeletePrompt(false);
        }}
        onConfirm={confirmDelete}
      />
    </>
  );

  return { openEditor: (sheet: Sheet | null) => setEditing({ sheet }), handleDelete, modal };
}

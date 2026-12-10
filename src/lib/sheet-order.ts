import { supabase } from "@/integrations/supabase/client";
import type { Sheet } from "@/lib/sheets";

function storageKey(userId: string): string {
  return `matchqa:sheet-priority-order:${userId}`;
}

export function normalizeSheetOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function applySheetPriorityOrder(sheets: Sheet[], orderIds: string[]): Sheet[] {
  if (sheets.length <= 1 || orderIds.length === 0) return sheets;
  const rank = new Map<string, number>();
  orderIds.forEach((id, idx) => rank.set(id, idx));

  const indexed = sheets.map((sheet, originalIndex) => ({
    sheet,
    originalIndex,
    priority: rank.get(sheet.id),
  }));

  indexed.sort((a, b) => {
    if (a.priority !== undefined && b.priority !== undefined) {
      return a.priority - b.priority;
    }
    if (a.priority !== undefined) return -1;
    if (b.priority !== undefined) return 1;
    return a.originalIndex - b.originalIndex;
  });

  return indexed.map((item) => item.sheet);
}

export function moveSheetInOrder(
  sheets: Sheet[],
  currentOrderIds: string[],
  sheetId: string,
  delta: -1 | 1,
): string[] {
  const ordered = applySheetPriorityOrder(sheets, currentOrderIds).map((s) => s.id);
  const index = ordered.indexOf(sheetId);
  if (index === -1) return ordered;
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= ordered.length) return ordered;
  const next = [...ordered];
  const [moved] = next.splice(index, 1);
  if (!moved) return ordered;
  next.splice(targetIndex, 0, moved);
  return next;
}

export function reorderSheetByTarget(
  sheets: Sheet[],
  currentOrderIds: string[],
  sourceId: string,
  targetId: string,
): string[] {
  if (!sourceId || !targetId || sourceId === targetId) {
    return applySheetPriorityOrder(sheets, currentOrderIds).map((s) => s.id);
  }
  const ordered = applySheetPriorityOrder(sheets, currentOrderIds).map((s) => s.id);
  const fromIndex = ordered.indexOf(sourceId);
  const toIndex = ordered.indexOf(targetId);
  if (fromIndex === -1 || toIndex === -1) return ordered;
  const next = [...ordered];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return ordered;
  next.splice(toIndex, 0, moved);
  return next;
}

export function readLocalSheetOrder(userId?: string): string[] {
  if (!userId || typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    return normalizeSheetOrder(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function writeLocalSheetOrder(userId: string, orderIds: string[]): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(normalizeSheetOrder(orderIds)));
  } catch {
    // ignore storage quota errors
  }
}

export async function loadUserSheetOrder(userId: string): Promise<string[]> {
  const local = readLocalSheetOrder(userId);
  try {
    const { data } = await supabase.auth.getUser();
    if (data.user?.id === userId) {
      const metaOrder = (data.user.user_metadata as Record<string, unknown> | undefined)?.["sheet_priority_order"];
      if (Array.isArray(metaOrder)) {
        const normalized = normalizeSheetOrder(metaOrder);
        writeLocalSheetOrder(userId, normalized);
        return normalized;
      }
    }
  } catch {
    // fall back to local preference
  }
  return local;
}

export async function saveUserSheetOrder(userId: string, orderIds: string[]): Promise<void> {
  if (!userId) return;
  const normalized = normalizeSheetOrder(orderIds);
  writeLocalSheetOrder(userId, normalized);
  try {
    await supabase.auth.updateUser({
      data: { sheet_priority_order: normalized },
    });
  } catch {
    // localStorage copy remains saved even if network update fails
  }
}

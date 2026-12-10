import { supabase } from "@/integrations/supabase/client";

export interface SheetPosition {
  row?: number | null;
  col?: string | null;
  scrollX?: number;
  scrollY?: number;
  updatedAt?: string;
}

export interface UserSheetViewState {
  activeSheetId: string | null;
  positions: Record<string, SheetPosition>;
}

const EMPTY_STATE: UserSheetViewState = {
  activeSheetId: null,
  positions: {},
};

function storageKey(userId: string): string {
  return `matchqa:sheet-view-state:${userId}`;
}

function indexToColumnLetters(index: number): string {
  let n = Math.floor(index);
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function normalizeSheetColumn(raw: unknown): string | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 1 || raw > 18278) return null;
    return indexToColumnLetters(raw);
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;
  if (/^[A-Z]{1,3}$/.test(trimmed)) return trimmed;
  if (/^\d{1,5}$/.test(trimmed)) {
    const num = Number.parseInt(trimmed, 10);
    if (num >= 1 && num <= 18278) return indexToColumnLetters(num);
  }
  return null;
}

export function normalizeSheetRow(raw: unknown): number | null {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d{1,7}$/.test(raw.trim())
        ? Number.parseInt(raw.trim(), 10)
        : NaN;
  if (!Number.isFinite(num)) return null;
  const rounded = Math.floor(num);
  if (rounded < 1 || rounded > 10_000_000) return null;
  return rounded;
}

export function formatSheetRangeA1(position?: SheetPosition | null): string | null {
  if (!position) return null;
  const col = normalizeSheetColumn(position.col);
  const row = normalizeSheetRow(position.row);
  if (col && row) return `${col}${row}`;
  if (row) return `A${row}`;
  if (col) return `${col}1`;
  return null;
}

export function normalizeSheetPosition(raw: unknown): SheetPosition {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const row = normalizeSheetRow(obj["row"]);
  const col = normalizeSheetColumn(obj["col"]);
  const scrollX =
    typeof obj["scrollX"] === "number" && Number.isFinite(obj["scrollX"]) && obj["scrollX"] >= 0
      ? Math.round(obj["scrollX"])
      : 0;
  const scrollY =
    typeof obj["scrollY"] === "number" && Number.isFinite(obj["scrollY"]) && obj["scrollY"] >= 0
      ? Math.round(obj["scrollY"])
      : 0;
  const updatedAt = typeof obj["updatedAt"] === "string" ? obj["updatedAt"] : undefined;

  const pos: SheetPosition = {
    row,
    col,
    scrollX,
    scrollY,
  };
  if (updatedAt) pos.updatedAt = updatedAt;
  return pos;
}

export function normalizeUserSheetViewState(raw: unknown): UserSheetViewState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { activeSheetId: null, positions: {} };
  }
  const obj = raw as Record<string, unknown>;
  const activeSheetId =
    typeof obj["activeSheetId"] === "string" && obj["activeSheetId"].trim()
      ? obj["activeSheetId"].trim()
      : null;

  const rawPositions = obj["positions"];
  const positions: Record<string, SheetPosition> = {};
  if (rawPositions && typeof rawPositions === "object" && !Array.isArray(rawPositions)) {
    for (const [sheetId, value] of Object.entries(rawPositions as Record<string, unknown>)) {
      if (!sheetId.trim()) continue;
      positions[sheetId] = normalizeSheetPosition(value);
    }
  }
  return { activeSheetId, positions };
}

export function mergeUserSheetViewStates(
  primary: UserSheetViewState,
  secondary: UserSheetViewState,
): UserSheetViewState {
  const positions: Record<string, SheetPosition> = { ...secondary.positions };
  for (const [sheetId, pos] of Object.entries(primary.positions)) {
    const other = secondary.positions[sheetId];
    if (!other) {
      positions[sheetId] = pos;
      continue;
    }
    const primaryTs = pos.updatedAt ? Date.parse(pos.updatedAt) : 0;
    const otherTs = other.updatedAt ? Date.parse(other.updatedAt) : 0;
    positions[sheetId] = primaryTs >= otherTs ? pos : other;
  }
  return {
    activeSheetId: primary.activeSheetId ?? secondary.activeSheetId,
    positions,
  };
}

export function readLocalUserSheetState(userId?: string): UserSheetViewState {
  if (!userId || typeof window === "undefined") {
    return { ...EMPTY_STATE, positions: {} };
  }
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return { ...EMPTY_STATE, positions: {} };
    return normalizeUserSheetViewState(JSON.parse(raw));
  } catch {
    return { ...EMPTY_STATE, positions: {} };
  }
}

export function writeLocalUserSheetState(userId: string, state: UserSheetViewState): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      storageKey(userId),
      JSON.stringify(normalizeUserSheetViewState(state)),
    );
  } catch {
    // ignore storage quota errors
  }
}

export async function loadUserSheetState(userId: string): Promise<UserSheetViewState> {
  const local = readLocalUserSheetState(userId);
  try {
    const { data } = await supabase.auth.getUser();
    if (data.user?.id === userId) {
      const meta = (data.user.user_metadata as Record<string, unknown> | undefined)?.["sheet_view_state"];
      if (meta && typeof meta === "object") {
        const normalizedMeta = normalizeUserSheetViewState(meta);
        const merged = local.activeSheetId || Object.keys(local.positions).length > 0
          ? mergeUserSheetViewStates(local, normalizedMeta)
          : normalizedMeta;
        writeLocalUserSheetState(userId, merged);
        return merged;
      }
    }
  } catch {
    // fall back to local copy
  }
  return local;
}

export async function saveUserSheetState(
  userId: string,
  state: UserSheetViewState,
  opts?: { syncRemote?: boolean },
): Promise<void> {
  if (!userId) return;
  const normalized = normalizeUserSheetViewState(state);
  writeLocalUserSheetState(userId, normalized);
  if (opts?.syncRemote === false) return;
  try {
    await supabase.auth.updateUser({
      data: { sheet_view_state: normalized },
    });
  } catch {
    // localStorage copy remains saved even if network update fails
  }
}

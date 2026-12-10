import type React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type ReactNode,
  type SetStateAction,
} from "react";
import { writeQueriesLastReadAt } from "@/lib/query-notifications";
import {
  isMatchingQaPinned,
  loadUserMatchingQaPins,
  readLocalMatchingQaPins,
  saveUserMatchingQaPins,
  type MatchingQaPins,
} from "@/lib/sidebar-pins";
import type { Sheet } from "@/lib/sheets";
import {
  loadUserSheetOrder,
  moveSheetInOrder,
  readLocalSheetOrder,
  reorderSheetByTarget,
  saveUserSheetOrder,
} from "@/lib/sheet-order";
import {
  loadUserSheetState,
  normalizeSheetPosition,
  readLocalUserSheetState,
  saveUserSheetState,
  type SheetPosition,
  type UserSheetViewState,
} from "@/lib/sheet-user-state";

interface ShellContextValue {
  showToast: (message: string) => void;
  unreadQueries: number;
  setUnreadQueries: (count: number) => void;
  seenQueryMessageIdsRef: MutableRefObject<Set<string>>;
  pendingFocusMessageId: string | null;
  setPendingFocusMessageId: (messageId: string | null) => void;
  markQueriesRead: (isoTimestamp?: string) => void;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  matchingQaPins: MatchingQaPins;
  isProjectPinned: (projectId: string) => boolean;
  setProjectPin: (projectId: string, pinned: boolean) => void;
  toggleProjectPin: (projectId: string) => void;
  sheetOrder: string[];
  moveSheetPriority: (sheets: Sheet[], sheetId: string, delta: -1 | 1) => void;
  reorderSheetPriority: (sheets: Sheet[], sourceId: string, targetId: string) => void;
  sheetViewState: UserSheetViewState;
  setActiveSheet: (sheetId: string | null) => void;
  getSheetPosition: (sheetId: string) => SheetPosition | null;
  saveSheetPosition: (
    sheetId: string,
    patch: Partial<SheetPosition>,
    opts?: { syncRemote?: boolean },
  ) => void;
  hasGlobalTopBar: boolean;
  topBarActionsEl: HTMLDivElement | null;
  setTopBarActionsEl: (el: HTMLDivElement | null) => void;
  globalReorderMode: boolean;
  setGlobalReorderMode: Dispatch<SetStateAction<boolean>>;
}

// Keep one context object across hot reloads so the provider and its readers
// never end up holding different copies (which blanked the screen after edits).
const contextStore = globalThis as typeof globalThis & {
  __matchqaShellContext?: React.Context<ShellContextValue | null>;
};
const ShellContext = (contextStore.__matchqaShellContext ??= createContext<ShellContextValue | null>(null));

export function ShellProvider({
  userId,
  hasGlobalTopBar = false,
  children,
}: {
  userId?: string;
  hasGlobalTopBar?: boolean;
  children: ReactNode;
}) {
  const [toast, setToast] = useState({ message: "", show: false });
  const [unreadQueries, setUnreadQueries] = useState(0);
  const [pendingFocusMessageId, setPendingFocusMessageId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [topBarActionsEl, setTopBarActionsEl] = useState<HTMLDivElement | null>(null);
  const [globalReorderMode, setGlobalReorderMode] = useState(false);
  const [matchingQaPins, setMatchingQaPins] = useState<MatchingQaPins>(() =>
    userId ? readLocalMatchingQaPins(userId) : {},
  );
  const [sheetOrder, setSheetOrder] = useState<string[]>(() =>
    userId ? readLocalSheetOrder(userId) : [],
  );
  const [sheetViewState, setSheetViewState] = useState<UserSheetViewState>(() =>
    userId ? readLocalUserSheetState(userId) : { activeSheetId: null, positions: {} },
  );
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pinsVersionRef = useRef(0);
  const sheetOrderVersionRef = useRef(0);
  const sheetStateVersionRef = useRef(0);
  const seenQueryMessageIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    seenQueryMessageIdsRef.current = new Set();
    setUnreadQueries(0);
    setPendingFocusMessageId(null);
  }, [userId]);

  useEffect(() => {
    pinsVersionRef.current += 1;
    const loadVersion = pinsVersionRef.current;
    if (!userId) {
      setMatchingQaPins({});
      return;
    }
    setMatchingQaPins(readLocalMatchingQaPins(userId));
    let cancelled = false;
    void loadUserMatchingQaPins(userId).then((loaded) => {
      if (!cancelled && pinsVersionRef.current === loadVersion) {
        setMatchingQaPins(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    sheetOrderVersionRef.current += 1;
    sheetStateVersionRef.current += 1;
    const orderVersion = sheetOrderVersionRef.current;
    const stateVersion = sheetStateVersionRef.current;
    if (remoteSyncTimerRef.current) {
      clearTimeout(remoteSyncTimerRef.current);
      remoteSyncTimerRef.current = null;
    }
    if (!userId) {
      setSheetOrder([]);
      setSheetViewState({ activeSheetId: null, positions: {} });
      return;
    }
    setSheetOrder(readLocalSheetOrder(userId));
    setSheetViewState(readLocalUserSheetState(userId));
    let cancelled = false;
    void loadUserSheetOrder(userId).then((loaded) => {
      if (!cancelled && sheetOrderVersionRef.current === orderVersion) {
        setSheetOrder(loaded);
      }
    });
    void loadUserSheetState(userId).then((loaded) => {
      if (!cancelled && sheetStateVersionRef.current === stateVersion) {
        setSheetViewState(loaded);
      }
    });
    return () => {
      cancelled = true;
      if (remoteSyncTimerRef.current) {
        clearTimeout(remoteSyncTimerRef.current);
        remoteSyncTimerRef.current = null;
      }
    };
  }, [userId]);

  const markQueriesRead = useCallback(
    (isoTimestamp?: string) => {
      if (userId) {
        writeQueriesLastReadAt(userId, isoTimestamp ?? new Date().toISOString());
      }
      setUnreadQueries(0);
    },
    [userId],
  );

  const isProjectPinned = useCallback(
    (projectId: string) => isMatchingQaPinned(matchingQaPins, projectId),
    [matchingQaPins],
  );

  const setProjectPin = useCallback(
    (projectId: string, pinned: boolean) => {
      pinsVersionRef.current += 1;
      setMatchingQaPins((prev) => {
        if (isMatchingQaPinned(prev, projectId) === pinned) return prev;
        const next: MatchingQaPins = { ...prev, [projectId]: pinned };
        if (userId) void saveUserMatchingQaPins(userId, next);
        return next;
      });
    },
    [userId],
  );

  const toggleProjectPin = useCallback(
    (projectId: string) => {
      pinsVersionRef.current += 1;
      setMatchingQaPins((prev) => {
        const next: MatchingQaPins = { ...prev, [projectId]: !isMatchingQaPinned(prev, projectId) };
        if (userId) void saveUserMatchingQaPins(userId, next);
        return next;
      });
    },
    [userId],
  );

  const moveSheetPriority = useCallback(
    (sheets: Sheet[], sheetId: string, delta: -1 | 1) => {
      sheetOrderVersionRef.current += 1;
      setSheetOrder((prev) => {
        const next = moveSheetInOrder(sheets, prev, sheetId, delta);
        if (userId) void saveUserSheetOrder(userId, next);
        return next;
      });
    },
    [userId],
  );

  const reorderSheetPriority = useCallback(
    (sheets: Sheet[], sourceId: string, targetId: string) => {
      sheetOrderVersionRef.current += 1;
      setSheetOrder((prev) => {
        const next = reorderSheetByTarget(sheets, prev, sourceId, targetId);
        if (userId) void saveUserSheetOrder(userId, next);
        return next;
      });
    },
    [userId],
  );

  const persistSheetState = useCallback(
    (next: UserSheetViewState, syncRemote: boolean) => {
      if (!userId) return;
      if (syncRemote) {
        if (remoteSyncTimerRef.current) {
          clearTimeout(remoteSyncTimerRef.current);
          remoteSyncTimerRef.current = null;
        }
        void saveUserSheetState(userId, next, { syncRemote: true });
        return;
      }
      void saveUserSheetState(userId, next, { syncRemote: false });
      if (remoteSyncTimerRef.current) clearTimeout(remoteSyncTimerRef.current);
      remoteSyncTimerRef.current = setTimeout(() => {
        remoteSyncTimerRef.current = null;
        void saveUserSheetState(userId, next, { syncRemote: true });
      }, 800);
    },
    [userId],
  );

  const setActiveSheet = useCallback(
    (sheetId: string | null) => {
      sheetStateVersionRef.current += 1;
      setSheetViewState((prev) => {
        if (prev.activeSheetId === sheetId) return prev;
        const next: UserSheetViewState = {
          ...prev,
          activeSheetId: sheetId,
        };
        persistSheetState(next, true);
        return next;
      });
    },
    [persistSheetState],
  );

  const getSheetPosition = useCallback(
    (sheetId: string): SheetPosition | null => {
      return sheetViewState.positions[sheetId] ?? null;
    },
    [sheetViewState.positions],
  );

  const saveSheetPosition = useCallback(
    (
      sheetId: string,
      patch: Partial<SheetPosition>,
      opts?: { syncRemote?: boolean },
    ) => {
      if (!sheetId) return;
      sheetStateVersionRef.current += 1;
      setSheetViewState((prev) => {
        const existing = prev.positions[sheetId] ?? {};
        const merged = normalizeSheetPosition({
          ...existing,
          ...patch,
          updatedAt: new Date().toISOString(),
        });
        if (
          existing.row === merged.row &&
          existing.col === merged.col &&
          existing.scrollX === merged.scrollX &&
          existing.scrollY === merged.scrollY &&
          prev.activeSheetId === sheetId
        ) {
          return prev;
        }
        const next: UserSheetViewState = {
          activeSheetId: sheetId,
          positions: {
            ...prev.positions,
            [sheetId]: merged,
          },
        };
        persistSheetState(next, opts?.syncRemote ?? false);
        return next;
      });
    },
    [persistSheetState],
  );

  const showToast = useCallback((message: string) => {
    setToast({ message, show: true });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast((t) => ({ ...t, show: false })), 2600);
  }, []);

  return (
    <ShellContext.Provider
      value={{
        showToast,
        unreadQueries,
        setUnreadQueries,
        seenQueryMessageIdsRef,
        pendingFocusMessageId,
        setPendingFocusMessageId,
        markQueriesRead,
        sidebarOpen,
        setSidebarOpen,
        matchingQaPins,
        isProjectPinned,
        setProjectPin,
        toggleProjectPin,
        sheetOrder,
        moveSheetPriority,
        reorderSheetPriority,
        sheetViewState,
        setActiveSheet,
        getSheetPosition,
        saveSheetPosition,
        hasGlobalTopBar,
        topBarActionsEl,
        setTopBarActionsEl,
        globalReorderMode,
        setGlobalReorderMode,
      }}
    >
      {children}
      {toast.show && <div className="toast show">{toast.message}</div>}
    </ShellContext.Provider>
  );
}

export function useOptionalShell(): ShellContextValue | null {
  return useContext(ShellContext);
}

export function useShell(): ShellContextValue {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useShell must be used inside ShellProvider");
  return value;
}

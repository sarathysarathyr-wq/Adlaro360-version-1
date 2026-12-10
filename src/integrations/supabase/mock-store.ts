import type { Database } from "./types";

export type TableName = keyof Database["public"]["Tables"];
export type Row = Record<string, unknown>;

export interface MockAuthUser {
  id: string;
  email: string;
  password: string;
  username: string;
  user_metadata?: Record<string, unknown>;
  created_at: string;
}

export interface StoredFile {
  bucket: string;
  path: string;
  contentType: string;
  base64: string;
}

export interface MockStore {
  authUsers: MockAuthUser[];
  tables: Record<TableName, Row[]>;
  files: Map<string, StoredFile>;
}

export type FilterOp =
  | { type: "eq"; column: string; value: unknown }
  | { type: "neq"; column: string; value: unknown }
  | { type: "in"; column: string; values: unknown[] }
  | { type: "is"; column: string; value: unknown }
  | { type: "not"; column: string; op: string; value: unknown }
  | { type: "ilike"; column: string; pattern: string };

export interface QueryOp {
  kind: "query";
  table: TableName;
  action: "select" | "insert" | "update" | "upsert" | "delete";
  columns?: string;
  selectOptions?: { count?: "exact"; head?: boolean };
  payload?: Row | Row[];
  upsertOptions?: { onConflict?: string; ignoreDuplicates?: boolean };
  filters: FilterOp[];
  orderBy?: { column: string; ascending: boolean }[];
  limitCount?: number;
  rangeBounds?: { from: number; to: number };
  singleMode?: "single" | "maybeSingle";
  returnSelect?: string;
  actorUserId?: string;
  isAdmin?: boolean;
}

export interface RpcOp {
  kind: "rpc";
  fn: string;
  args?: Record<string, unknown>;
  actorUserId?: string;
}

export interface AuthOp {
  kind: "auth";
  action:
    | "signInWithPassword"
    | "getUser"
    | "updateUser"
    | "adminCreateUser"
    | "adminUpdateUserById"
    | "adminDeleteUser";
  email?: string;
  password?: string;
  userId?: string;
  username?: string;
  token?: string;
  data?: Record<string, unknown>;
}

export interface StorageOp {
  kind: "storage";
  action:
    "upload" | "remove" | "createSignedUrl" | "createSignedUploadUrl" | "download" | "listBuckets";
  bucket: string;
  path?: string;
  paths?: string[];
  contentType?: string;
  base64?: string;
}

export type MockOperation = QueryOp | RpcOp | AuthOp | StorageOp;

export interface MockResponse<T = unknown> {
  data: T;
  error: { message: string; code?: string } | null;
  count?: number | null;
}

const STORE_KEY = "__matchqaMockStoreV1";

function createEmptyStore(): MockStore {
  return {
    authUsers: [],
    tables: {
      match_logs: [],
      monthly_summaries: [],
      profiles: [],
      project_members: [],
      projects: [],
      push_message_deliveries: [],
      push_subscriptions: [],
      qd_action_permissions: [],
      qd_chat_logo: [],
      qd_messages: [],
      qd_reactions: [],
      qd_saved_items: [],
      qd_screenshot_logs: [],
      qd_verification_events: [],
      qd_verifications: [],
      sheets: [],
      training_materials: [],
      user_roles: [],
    },
    files: new Map(),
  };
}

function canUseDiskStore(): boolean {
  return typeof window === "undefined" && typeof process !== "undefined" && !process.env["VITEST"];
}

function diskStorePath(): string {
  return `${process.cwd()}/.data/mock-store.json`;
}

function getNodeModule<T>(name: string): T | null {
  if (typeof process === "undefined") return null;
  const getter = (process as unknown as { getBuiltinModule?: (id: string) => unknown })
    .getBuiltinModule;
  if (typeof getter !== "function") return null;
  return (getter(name) as T | undefined) ?? null;
}

function loadDiskStore(): MockStore | null {
  if (!canUseDiskStore()) return null;
  try {
    const fs = getNodeModule<typeof import("node:fs")>("node:fs");
    if (!fs) return null;
    const filePath = diskStorePath();
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as {
      authUsers?: MockAuthUser[];
      tables?: Partial<Record<TableName, Row[]>>;
      files?: [string, StoredFile][];
    };
    const base = createEmptyStore();
    if (Array.isArray(parsed.authUsers)) base.authUsers = parsed.authUsers;
    if (parsed.tables) {
      for (const key of Object.keys(base.tables) as TableName[]) {
        if (Array.isArray(parsed.tables[key])) base.tables[key] = parsed.tables[key]!;
      }
    }
    if (Array.isArray(parsed.files)) {
      base.files = new Map(parsed.files);
    }
    return base;
  } catch {
    return null;
  }
}

function persistMockStore(store: MockStore): void {
  if (!canUseDiskStore()) return;
  try {
    const fs = getNodeModule<typeof import("node:fs")>("node:fs");
    const path = getNodeModule<typeof import("node:path")>("node:path");
    if (!fs || !path) return;
    const filePath = diskStorePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const payload = JSON.stringify({
      authUsers: store.authUsers,
      tables: store.tables,
      files: [...store.files.entries()],
    });
    fs.writeFileSync(filePath, payload, "utf8");
  } catch {
    // ignore disk write failure
  }
}

export function getMockStore(): MockStore {
  const g = globalThis as Record<string, unknown>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = loadDiskStore() ?? createEmptyStore();
  }
  return g[STORE_KEY] as MockStore;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): string {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return new TextDecoder().decode(fromBase64(padded));
}

export function createMockJwt(user: { id: string; email: string; username: string }): string {
  const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = toBase64Url(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      username: user.username,
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
    }),
  );
  return `${header}.${payload}.mock-signature`;
}

export function decodeMockJwt(
  token: string,
): { sub: string; email?: string; username?: string } | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(parts[1])) as {
      sub?: unknown;
      email?: unknown;
      username?: unknown;
    };
    if (typeof parsed.sub !== "string" || !parsed.sub) return null;
    const result: { sub: string; email?: string; username?: string } = { sub: parsed.sub };
    if (typeof parsed.email === "string") result.email = parsed.email;
    if (typeof parsed.username === "string") result.username = parsed.username;
    return result;
  } catch {
    return null;
  }
}

function istDateKey(isoDate?: string): string {
  const date = isoDate ? new Date(isoDate) : new Date();
  try {
    return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function ilikeToRegex(pattern: string): RegExp {
  let regex = "^";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] ?? "";
    if (ch === "\\" && i + 1 < pattern.length) {
      const next = pattern[++i] ?? "";
      regex += next.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    } else if (ch === "%") {
      regex += ".*";
    } else if (ch === "_") {
      regex += ".";
    } else {
      regex += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  regex += "$";
  return new RegExp(regex, "is");
}

function matchesFilter(row: Row, filter: FilterOp): boolean {
  const val = row[filter.column];
  switch (filter.type) {
    case "eq":
      return val === filter.value;
    case "neq":
      return val !== filter.value;
    case "in":
      return filter.values.includes(val);
    case "is":
      return (val ?? null) === (filter.value ?? null);
    case "not":
      if (filter.op === "is") return (val ?? null) !== (filter.value ?? null);
      if (filter.op === "eq") return val !== filter.value;
      return true;
    case "ilike": {
      if (typeof val !== "string") return false;
      return ilikeToRegex(filter.pattern).test(val);
    }
  }
}

function applyFilters(rows: Row[], filters: FilterOp[]): Row[] {
  if (filters.length === 0) return rows;
  return rows.filter((row) => filters.every((f) => matchesFilter(row, f)));
}

function applyOrdering(rows: Row[], orderBy: { column: string; ascending: boolean }[]): Row[] {
  if (orderBy.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const { column, ascending } of orderBy) {
      const av = a[column];
      const bv = b[column];
      if (av === bv) continue;
      if (av == null) return ascending ? -1 : 1;
      if (bv == null) return ascending ? 1 : -1;
      const cmp = String(av).localeCompare(String(bv));
      if (cmp !== 0) return ascending ? cmp : -cmp;
    }
    return 0;
  });
}

function isUserActive(store: MockStore, userId: unknown): boolean {
  if (typeof userId !== "string" || !userId) return false;
  const profile = store.tables.profiles.find((p) => p["id"] === userId);
  if (!profile) return true;
  return profile["is_active"] !== false;
}

function hasRole(store: MockStore, userId: unknown, role: string): boolean {
  if (typeof userId !== "string" || !isUserActive(store, userId)) return false;
  return store.tables.user_roles.some((r) => r["user_id"] === userId && r["role"] === role);
}

function isTeamMember(store: MockStore, userId: unknown): boolean {
  if (typeof userId !== "string" || !isUserActive(store, userId)) return false;
  return store.tables.user_roles.some((r) => r["user_id"] === userId);
}

function isUserAdmin(store: MockStore, userId: string): boolean {
  return hasRole(store, userId, "admin");
}

function usernameForId(store: MockStore, userId: unknown): string {
  if (typeof userId !== "string") return "";
  const profile = store.tables.profiles.find((p) => p["id"] === userId);
  return typeof profile?.["username"] === "string" ? profile["username"] : "";
}

function displayNameForId(store: MockStore, userId: unknown): string {
  if (typeof userId !== "string") return "";
  const profile = store.tables.profiles.find((p) => p["id"] === userId);
  const fullName = typeof profile?.["full_name"] === "string" ? profile["full_name"].trim() : "";
  if (fullName) return fullName;
  return typeof profile?.["username"] === "string" ? profile["username"] : "";
}

function projectRowsWithJoin(
  store: MockStore,
  table: TableName,
  rows: Row[],
  selectStr?: string,
): Row[] {
  const cloned = rows.map((r) => ({ ...r }));
  if (table === "qd_messages" && selectStr && selectStr.includes("qd_reactions")) {
    for (const msg of cloned) {
      msg["qd_reactions"] = store.tables.qd_reactions
        .filter((r) => r["message_id"] === msg["id"])
        .map((r) => ({ username: r["username"], emoji: r["emoji"] }));
    }
  }
  return cloned;
}

function applyVisibilityFilter(_store: MockStore, _op: QueryOp, rows: Row[]): Row[] {
  return rows;
}

function finalizeRows(
  store: MockStore,
  op: QueryOp,
  rows: Row[],
  selectStr?: string,
): MockResponse {
  if (op.selectOptions?.head) {
    return { data: null, error: null, count: rows.length };
  }
  const out = projectRowsWithJoin(store, op.table, rows, selectStr);
  if (op.singleMode === "single") {
    if (out.length === 0) {
      return { data: null, error: { message: "Row not found", code: "PGRST116" } };
    }
    return { data: out[0], error: null, count: op.selectOptions?.count ? rows.length : null };
  }
  if (op.singleMode === "maybeSingle") {
    return {
      data: out[0] ?? null,
      error: null,
      count: op.selectOptions?.count ? rows.length : null,
    };
  }
  return { data: out, error: null, count: op.selectOptions?.count ? rows.length : null };
}

function prepareInsertRow(
  store: MockStore,
  table: TableName,
  input: Row,
): { row?: Row; error?: string } {
  const now = new Date().toISOString();
  const row: Row = { ...input };

  if (
    table !== "qd_verifications" &&
    table !== "qd_action_permissions" &&
    table !== "project_members" &&
    table !== "push_message_deliveries"
  ) {
    if (!row["id"]) row["id"] = crypto.randomUUID();
  }
  if (!row["created_at"] && table !== "qd_chat_logo" && table !== "qd_verifications") {
    row["created_at"] = now;
  }
  if (
    table === "sheets" ||
    table === "push_subscriptions" ||
    table === "monthly_summaries" ||
    table === "training_materials"
  ) {
    if (!row["updated_at"]) row["updated_at"] = now;
  }

  if (table === "projects") {
    row["website"] = row["website"] ?? "";
    row["instructions"] = row["instructions"] ?? "";
  }
  if (table === "sheets") {
    row["description"] = row["description"] ?? "";
  }
  if (table === "training_materials") {
    row["description"] = row["description"] ?? "";
    row["category"] = row["category"] ?? "General";
    row["storage_bucket"] = row["storage_bucket"] ?? "training-files";
    row["uploaded_by_name"] = row["uploaded_by_name"] ?? "";
  }
  if (table === "monthly_summaries") {
    row["total_production"] = row["total_production"] ?? 0;
    row["completed_production"] = row["completed_production"] ?? 0;
    row["production_target"] = row["production_target"] ?? 0;
    row["qc_total_checked"] = row["qc_total_checked"] ?? 0;
    row["qc_correct_match"] = row["qc_correct_match"] ?? 0;
    row["qc_wrong_match"] = row["qc_wrong_match"] ?? 0;
    row["qc_skip_count"] = row["qc_skip_count"] ?? 0;
    row["qc_errors"] = row["qc_errors"] ?? 0;
    row["daily_production"] = Array.isArray(row["daily_production"]) ? row["daily_production"] : [];
    row["user_metrics"] = Array.isArray(row["user_metrics"]) ? row["user_metrics"] : [];
    row["notes"] = row["notes"] ?? "";
    row["sheet_url"] = row["sheet_url"] ?? "";
    row["updated_by_username"] = row["updated_by_username"] ?? "";
  }
  if (table === "qd_messages") {
    const authorUsername =
      usernameForId(store, row["author_id"]) ||
      (typeof row["author_username"] === "string" ? row["author_username"] : "");
    row["author_username"] = authorUsername;
    row["body"] = row["body"] ?? "";
    if (row["reply_to"]) {
      const parent = store.tables.qd_messages.find((m) => m["id"] === row["reply_to"]);
      if (!parent) {
        return { error: "The message you replied to no longer exists." };
      }
      if (parent["reply_to"]) {
        row["reply_to"] = parent["reply_to"];
      }
    } else {
      row["reply_to"] = null;
    }
  }
  if (table === "qd_reactions" || table === "qd_saved_items") {
    row["username"] =
      usernameForId(store, row["user_id"]) ||
      (typeof row["username"] === "string" ? row["username"] : "");
  }
  return { row };
}

function handleAfterInsert(store: MockStore, table: TableName, row: Row) {
  if (table === "qd_messages") {
    const path = row["attachment_path"];
    const type = row["attachment_type"];
    if (typeof path === "string" && path && typeof type === "string" && type.startsWith("image/")) {
      const createdAt =
        typeof row["created_at"] === "string" ? row["created_at"] : new Date().toISOString();
      store.tables.qd_screenshot_logs.push({
        id: crypto.randomUUID(),
        message_id: row["id"],
        author_id: row["author_id"] ?? null,
        author_username: row["author_username"] ?? "",
        attachment_name: row["attachment_name"] ?? "image",
        attachment_path: path,
        attachment_type: type,
        upload_date: istDateKey(createdAt),
        created_at: createdAt,
      });
    }
  }
}

export function executeMockQuery(op: QueryOp): MockResponse {
  const store = getMockStore();
  const tableRows = store.tables[op.table];
  if (!tableRows) {
    return { data: null, error: { message: `Unknown table: ${op.table}` } };
  }

  if (op.action === "select") {
    const member = isTeamMember(store, op.actorUserId);
    if (!op.isAdmin && !member) {
      if (op.table === "profiles" && op.actorUserId) {
        const own = tableRows.filter((p) => p["id"] === op.actorUserId);
        return finalizeRows(store, op, applyFilters(own, op.filters), op.columns);
      }
      if (op.table === "user_roles" && op.actorUserId) {
        const own = tableRows.filter((r) => r["user_id"] === op.actorUserId);
        return finalizeRows(store, op, applyFilters(own, op.filters), op.columns);
      }
      return { data: null, error: { message: "permission denied", code: "42501" } };
    }
    let matched = applyVisibilityFilter(store, op, tableRows);
    matched = applyFilters(matched, op.filters);
    const totalCount = matched.length;
    matched = applyOrdering(matched, op.orderBy ?? []);
    if (op.rangeBounds) {
      matched = matched.slice(op.rangeBounds.from, op.rangeBounds.to + 1);
    } else if (typeof op.limitCount === "number") {
      matched = matched.slice(0, op.limitCount);
    }
    const res = finalizeRows(store, op, matched, op.columns);
    if (op.selectOptions?.count) res.count = totalCount;
    return res;
  }

  if (!op.isAdmin) {
    const adminTables: TableName[] = [
      "profiles",
      "user_roles",
      "qd_action_permissions",
      "qd_verifications",
      "qd_verification_events",
      "projects",
      "project_members",
      "sheets",
      "training_materials",
      "qd_chat_logo",
      "qd_screenshot_logs",
      "monthly_summaries",
    ];
    if (adminTables.includes(op.table)) {
      const canWriteProjectsOrSheets =
        (op.table === "projects" ||
          op.table === "sheets" ||
          op.table === "training_materials" ||
          op.table === "qd_chat_logo" ||
          op.table === "project_members" ||
          op.table === "qd_screenshot_logs" ||
          op.table === "qd_action_permissions" ||
          op.table === "monthly_summaries") &&
        !!op.actorUserId &&
        isUserAdmin(store, op.actorUserId);
      if (!canWriteProjectsOrSheets) {
        return {
          data: null,
          error: { message: `permission denied for table ${op.table}`, code: "42501" },
        };
      }
    }
    if (
      op.table === "qd_messages" &&
      op.action === "delete" &&
      (!op.actorUserId || !isUserAdmin(store, op.actorUserId))
    ) {
      return {
        data: null,
        error: { message: "permission denied for table qd_messages", code: "42501" },
      };
    }
    if (
      (op.table === "qd_messages" ||
        op.table === "qd_reactions" ||
        op.table === "qd_saved_items" ||
        op.table === "match_logs") &&
      !isTeamMember(store, op.actorUserId)
    ) {
      return {
        data: null,
        error: { message: `permission denied for table ${op.table}`, code: "42501" },
      };
    }
  }

  if (op.action === "insert") {
    const inputs = Array.isArray(op.payload) ? op.payload : op.payload ? [op.payload] : [];
    const inserted: Row[] = [];
    for (const item of inputs) {
      if (op.table === "push_message_deliveries") {
        if (tableRows.some((r) => r["message_id"] === item["message_id"])) {
          return {
            data: null,
            error: { message: "duplicate key value violates unique constraint", code: "23505" },
          };
        }
      }
      const prepared = prepareInsertRow(store, op.table, item);
      if (prepared.error || !prepared.row) {
        return { data: null, error: { message: prepared.error ?? "Insert failed" } };
      }
      tableRows.push(prepared.row);
      handleAfterInsert(store, op.table, prepared.row);
      inserted.push(prepared.row);
    }
    persistMockStore(store);
    if (op.returnSelect !== undefined) {
      return finalizeRows(store, op, inserted, op.returnSelect);
    }
    return { data: inserted, error: null };
  }

  if (op.action === "upsert") {
    const inputs = Array.isArray(op.payload) ? op.payload : op.payload ? [op.payload] : [];
    const conflictCols = (op.upsertOptions?.onConflict ?? "id")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const affected: Row[] = [];
    for (const item of inputs) {
      const idx = tableRows.findIndex((existing) =>
        conflictCols.every((col) => existing[col] === item[col]),
      );
      if (idx >= 0) {
        if (!op.upsertOptions?.ignoreDuplicates) {
          tableRows[idx] = { ...tableRows[idx], ...item };
          if (
            op.table === "sheets" ||
            op.table === "push_subscriptions" ||
            op.table === "monthly_summaries" ||
            op.table === "training_materials"
          ) {
            tableRows[idx]!["updated_at"] = new Date().toISOString();
          }
        }
        affected.push(tableRows[idx]!);
      } else {
        const prepared = prepareInsertRow(store, op.table, item);
        if (prepared.error || !prepared.row) {
          return { data: null, error: { message: prepared.error ?? "Upsert failed" } };
        }
        tableRows.push(prepared.row);
        handleAfterInsert(store, op.table, prepared.row);
        affected.push(prepared.row);
      }
    }
    persistMockStore(store);
    if (op.returnSelect !== undefined) {
      return finalizeRows(store, op, affected, op.returnSelect);
    }
    return { data: affected, error: null };
  }

  if (op.action === "update") {
    const patch = (Array.isArray(op.payload) ? op.payload[0] : op.payload) ?? {};
    const matched = applyFilters(tableRows, op.filters);
    const now = new Date().toISOString();
    for (const row of matched) {
      Object.assign(row, patch);
      if (
        op.table === "sheets" ||
        op.table === "push_subscriptions" ||
        op.table === "monthly_summaries" ||
        op.table === "training_materials"
      ) {
        row["updated_at"] = now;
      }
    }
    persistMockStore(store);
    if (op.returnSelect !== undefined) {
      return finalizeRows(store, op, matched, op.returnSelect);
    }
    return { data: matched, error: null };
  }

  if (op.action === "delete") {
    const matched = applyFilters(tableRows, op.filters);
    const matchedSet = new Set(matched);
    store.tables[op.table] = tableRows.filter((r) => !matchedSet.has(r));

    if (op.table === "qd_messages" && matched.length > 0) {
      const deletedIds = new Set(matched.map((m) => m["id"]));
      for (const log of store.tables.qd_screenshot_logs) {
        if (deletedIds.has(log["message_id"])) {
          log["message_id"] = null;
        }
      }
      store.tables.qd_reactions = store.tables.qd_reactions.filter(
        (r) => !deletedIds.has(r["message_id"]),
      );
      store.tables.qd_saved_items = store.tables.qd_saved_items.filter(
        (s) => !deletedIds.has(s["message_id"]),
      );
      store.tables.qd_verifications = store.tables.qd_verifications.filter(
        (v) => !deletedIds.has(v["screenshot_id"]),
      );
      store.tables.qd_verification_events = store.tables.qd_verification_events.filter(
        (v) => !deletedIds.has(v["screenshot_id"]),
      );
      store.tables.push_message_deliveries = store.tables.push_message_deliveries.filter(
        (d) => !deletedIds.has(d["message_id"]),
      );
    }

    if (op.table === "projects" && matched.length > 0) {
      const deletedIds = new Set(matched.map((p) => p["id"]));
      store.tables.project_members = store.tables.project_members.filter(
        (m) => !deletedIds.has(m["project_id"]),
      );
    }

    persistMockStore(store);
    if (op.returnSelect !== undefined) {
      return finalizeRows(store, op, matched, op.returnSelect);
    }
    return { data: matched, error: null };
  }

  return { data: null, error: { message: "Unsupported query action" } };
}

export function executeMockRpc(op: RpcOp): MockResponse {
  const store = getMockStore();
  const args = op.args ?? {};

  switch (op.fn) {
    case "app_has_admin": {
      const hasAdmin = store.tables.user_roles.some((r) => r["role"] === "admin");
      return { data: hasAdmin, error: null };
    }
    case "has_role": {
      const userId = args["_user_id"];
      const role = String(args["_role"] ?? "");
      return { data: hasRole(store, userId, role), error: null };
    }
    case "is_team_member": {
      const userId = args["_user_id"];
      return { data: isTeamMember(store, userId), error: null };
    }
    case "is_project_member": {
      const userId = args["_user_id"];
      const ok = isUserActive(store, userId) && isTeamMember(store, userId);
      return { data: ok, error: null };
    }
    case "qd_verify_screenshot": {
      const actorId = op.actorUserId;
      if (!actorId || !hasRole(store, actorId, "qc")) {
        return {
          data: null,
          error: { message: "Only active QC users can submit QC feedback.", code: "42501" },
        };
      }
      const screenshotId = String(args["p_screenshot_id"] ?? "");
      const choice = String(args["p_choice"] ?? "");
      if (choice !== "correct" && choice !== "wrong" && choice !== "skip") {
        return { data: null, error: { message: "Invalid screenshot action." } };
      }
      const requestId = String(args["p_request_id"] ?? crypto.randomUUID());
      const screenshot = store.tables.qd_messages.find((m) => m["id"] === screenshotId);
      if (
        !screenshot ||
        typeof screenshot["attachment_path"] !== "string" ||
        typeof screenshot["attachment_type"] !== "string" ||
        !screenshot["attachment_type"].startsWith("image/")
      ) {
        return { data: [], error: null };
      }
      const actorName = displayNameForId(store, actorId);
      if (!actorName) {
        return { data: null, error: { message: "Team member not found." } };
      }
      const now = new Date().toISOString();
      const existing = store.tables.qd_verifications.find(
        (v) => v["screenshot_id"] === screenshotId,
      );
      const duplicateRequest = store.tables.qd_verification_events.some(
        (e) => e["id"] === requestId,
      );
      if (existing && (existing["choice"] === choice || duplicateRequest)) {
        return {
          data: [
            {
              screenshot_id: screenshotId,
              choice: existing["choice"],
              actor_username: existing["actor_username"],
              event_id: existing["event_id"],
              updated_at: existing["updated_at"],
              changed: false,
            },
          ],
          error: null,
        };
      }
      const eventId = requestId;
      store.tables.qd_verification_events.push({
        id: eventId,
        screenshot_id: screenshotId,
        choice,
        actor_id: actorId,
        actor_username: actorName,
        screenshot_name:
          typeof screenshot["attachment_name"] === "string"
            ? screenshot["attachment_name"]
            : "screenshot",
        created_at: now,
        push_claimed_at: null,
      });
      if (existing) {
        existing["choice"] = choice;
        existing["actor_id"] = actorId;
        existing["actor_username"] = actorName;
        existing["event_id"] = eventId;
        existing["updated_at"] = now;
      } else {
        store.tables.qd_verifications.push({
          screenshot_id: screenshotId,
          choice,
          actor_id: actorId,
          actor_username: actorName,
          event_id: eventId,
          updated_at: now,
        });
      }
      persistMockStore(store);
      return {
        data: [
          {
            screenshot_id: screenshotId,
            choice,
            actor_username: actorName,
            event_id: eventId,
            updated_at: now,
            changed: true,
          },
        ],
        error: null,
      };
    }
    default:
      return { data: null, error: { message: `Unknown RPC: ${op.fn}` } };
  }
}

export function executeMockAuth(op: AuthOp): MockResponse {
  const store = getMockStore();
  switch (op.action) {
    case "signInWithPassword": {
      const email = (op.email ?? "").trim().toLowerCase();
      const password = op.password ?? "";
      const user = store.authUsers.find((u) => u.email === email && u.password === password);
      if (!user) {
        return {
          data: { user: null, session: null },
          error: { message: "Invalid login credentials" },
        };
      }
      if (!isUserActive(store, user.id)) {
        return {
          data: { user: null, session: null },
          error: { message: "Your account is inactive. Contact your administrator." },
        };
      }
      const accessToken = createMockJwt(user);
      const authUser = {
        id: user.id,
        email: user.email,
        user_metadata: { ...(user.user_metadata ?? {}), username: user.username },
        created_at: user.created_at,
      };
      return {
        data: {
          user: authUser,
          session: {
            access_token: accessToken,
            token_type: "bearer",
            expires_in: 604800,
            user: authUser,
          },
        },
        error: null,
      };
    }
    case "getUser": {
      const decoded = op.token ? decodeMockJwt(op.token) : null;
      const user = decoded ? store.authUsers.find((u) => u.id === decoded.sub) : undefined;
      if (!user) {
        return { data: { user: null }, error: { message: "Invalid token" } };
      }
      if (!isUserActive(store, user.id)) {
        return { data: { user: null }, error: { message: "Your account is inactive." } };
      }
      return {
        data: {
          user: {
            id: user.id,
            email: user.email,
            user_metadata: { ...(user.user_metadata ?? {}), username: user.username },
            created_at: user.created_at,
          },
        },
        error: null,
      };
    }
    case "updateUser": {
      const user = store.authUsers.find((u) => u.id === op.userId);
      if (!user) return { data: { user: null }, error: { message: "User not found" } };
      if (op.password) {
        if (op.password === user.password) {
          return {
            data: { user: null },
            error: { message: "New password should be different from the old password." },
          };
        }
        user.password = op.password;
      }
      if (op.data && typeof op.data === "object") {
        user.user_metadata = { ...(user.user_metadata ?? {}), ...op.data };
      }
      persistMockStore(store);
      return {
        data: {
          user: {
            id: user.id,
            email: user.email,
            user_metadata: { ...(user.user_metadata ?? {}), username: user.username },
            created_at: user.created_at,
          },
        },
        error: null,
      };
    }
    case "adminCreateUser": {
      const email = (op.email ?? "").trim().toLowerCase();
      if (store.authUsers.some((u) => u.email === email)) {
        return { data: { user: null }, error: { message: "User already registered" } };
      }
      const newUser: MockAuthUser = {
        id: crypto.randomUUID(),
        email,
        password: op.password ?? "",
        username: op.username ?? "",
        created_at: new Date().toISOString(),
      };
      store.authUsers.push(newUser);
      persistMockStore(store);
      return {
        data: {
          user: {
            id: newUser.id,
            email: newUser.email,
            user_metadata: { username: newUser.username },
            created_at: newUser.created_at,
          },
        },
        error: null,
      };
    }
    case "adminUpdateUserById": {
      const user = store.authUsers.find((u) => u.id === op.userId);
      if (!user) return { data: { user: null }, error: { message: "User not found" } };
      if (op.password) user.password = op.password;
      persistMockStore(store);
      return { data: { user }, error: null };
    }
    case "adminDeleteUser": {
      const idx = store.authUsers.findIndex((u) => u.id === op.userId);
      if (idx >= 0) store.authUsers.splice(idx, 1);
      store.tables.profiles = store.tables.profiles.filter((p) => p["id"] !== op.userId);
      store.tables.user_roles = store.tables.user_roles.filter((r) => r["user_id"] !== op.userId);
      store.tables.project_members = store.tables.project_members.filter(
        (m) => m["user_id"] !== op.userId,
      );
      store.tables.push_subscriptions = store.tables.push_subscriptions.filter(
        (s) => s["user_id"] !== op.userId,
      );
      store.tables.qd_action_permissions = store.tables.qd_action_permissions.filter(
        (p) => p["user_id"] !== op.userId,
      );
      persistMockStore(store);
      return { data: { user: null }, error: null };
    }
  }
}

export function executeMockStorage(op: StorageOp): MockResponse {
  const store = getMockStore();
  if (op.action === "upload" && op.path) {
    const key = `${op.bucket}:${op.path}`;
    store.files.set(key, {
      bucket: op.bucket,
      path: op.path,
      contentType: op.contentType || "application/octet-stream",
      base64: op.base64 ?? "",
    });
    persistMockStore(store);
    return { data: { path: op.path }, error: null };
  }
  if (op.action === "createSignedUrl" && op.path) {
    const key = `${op.bucket}:${op.path}`;
    if (!store.files.has(key)) {
      return { data: null, error: { message: "Object not found" } };
    }
    const url = `/__mock-supabase/file?bucket=${encodeURIComponent(op.bucket)}&path=${encodeURIComponent(op.path)}`;
    return { data: { signedUrl: url }, error: null };
  }
  if (op.action === "createSignedUploadUrl" && op.path) {
    const token = `mock-upload-${crypto.randomUUID()}`;
    const url = `/__mock-supabase/upload?bucket=${encodeURIComponent(op.bucket)}&path=${encodeURIComponent(op.path)}&token=${encodeURIComponent(token)}`;
    return { data: { signedUrl: url, token, path: op.path }, error: null };
  }
  if (op.action === "download" && op.path) {
    const file = store.files.get(`${op.bucket}:${op.path}`);
    if (!file) {
      return { data: null, error: { message: "Object not found" } };
    }
    return {
      data: { base64: file.base64, contentType: file.contentType },
      error: null,
    };
  }
  if (op.action === "listBuckets") {
    return {
      data: [
        { id: "qd-attachments", name: "qd-attachments", public: false },
        { id: "training-files", name: "training-files", public: false },
      ],
      error: null,
    };
  }
  if (op.action === "remove" && op.paths) {
    for (const path of op.paths) {
      store.files.delete(`${op.bucket}:${path}`);
    }
    persistMockStore(store);
    return { data: [], error: null };
  }
  return { data: null, error: { message: "Unsupported storage operation" } };
}

export function executeMockOperation(op: MockOperation): MockResponse {
  switch (op.kind) {
    case "query":
      return executeMockQuery(op);
    case "rpc":
      return executeMockRpc(op);
    case "auth":
      return executeMockAuth(op);
    case "storage":
      return executeMockStorage(op);
  }
}

export function getMockStoredFile(
  bucket: string,
  path: string,
): { bytes: Uint8Array; contentType: string } | null {
  const file = getMockStore().files.get(`${bucket}:${path}`);
  if (!file) return null;
  return {
    bytes: fromBase64(file.base64),
    contentType: file.contentType,
  };
}

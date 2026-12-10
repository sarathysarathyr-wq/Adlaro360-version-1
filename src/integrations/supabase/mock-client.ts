import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import {
  executeMockOperation,
  type FilterOp,
  type MockOperation,
  type MockResponse,
  type QueryOp,
  type Row,
  type TableName,
} from "./mock-store";

const SESSION_STORAGE_KEY = "matchqa:mock-session";

type AuthListener = (event: string, session: MockSession | null) => void;

export interface MockSession {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: {
    id: string;
    email: string;
    user_metadata: { username: string; [key: string]: unknown };
    created_at: string;
  };
}

type PostgresChangeFilter = {
  event?: string;
  schema?: string;
  table?: string;
};

type PostgresChangeListener = {
  event: string;
  table?: string;
  callback: (payload: { eventType: string; table: string }) => void;
};

const authListeners = new Set<AuthListener>();
const postgresListeners = new Set<PostgresChangeListener>();

function notifyPostgresListeners(table: string, action: string): void {
  const eventType = action.toUpperCase();
  for (const listener of postgresListeners) {
    if (listener.table && listener.table !== table) continue;
    if (listener.event !== "*" && listener.event.toUpperCase() !== eventType) continue;
    try {
      listener.callback({ eventType, table });
    } catch {
      // ignore listener errors
    }
  }
}

function readStoredSession(): MockSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as MockSession) : null;
  } catch {
    return null;
  }
}

function writeStoredSession(session: MockSession | null): void {
  if (typeof window === "undefined") return;
  try {
    if (session) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function notifyAuthListeners(event: string, session: MockSession | null): void {
  for (const listener of authListeners) {
    try {
      listener(event, session);
    } catch {
      // ignore listener errors
    }
  }
}

async function dispatchOp<T = unknown>(op: MockOperation): Promise<MockResponse<T>> {
  if (
    typeof window === "undefined" ||
    (typeof process !== "undefined" && process.env["VITEST"] === "true")
  ) {
    return executeMockOperation(op) as MockResponse<T>;
  }
  try {
    const res = await fetch("/__mock-supabase", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(op),
    });
    if (!res.ok) {
      return { data: null as T, error: { message: `Mock request failed (${res.status})` } };
    }
    return (await res.json()) as MockResponse<T>;
  } catch {
    // Fallback for test environments (vitest/jsdom) without an HTTP server.
    return executeMockOperation(op) as MockResponse<T>;
  }
}

async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer();
  }
  if (typeof FileReader !== "undefined") {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
        } else {
          reject(new Error("Could not read file buffer"));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error("Could not read file buffer"));
      reader.readAsArrayBuffer(blob);
    });
  }
  return new Response(blob).arrayBuffer();
}

async function fileToBase64(data: Blob | File | ArrayBuffer | Uint8Array): Promise<string> {
  let bytes: Uint8Array;
  if (data instanceof Uint8Array) {
    bytes = data;
  } else if (data instanceof ArrayBuffer) {
    bytes = new Uint8Array(data);
  } else {
    const buf = await readBlobAsArrayBuffer(data);
    bytes = new Uint8Array(buf);
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

class MockQueryBuilder implements PromiseLike<MockResponse> {
  private op: QueryOp;

  constructor(table: TableName, actorUserId: string | undefined, isAdmin: boolean) {
    this.op = {
      kind: "query",
      table,
      action: "select",
      filters: [],
      isAdmin,
      ...(actorUserId !== undefined ? { actorUserId } : {}),
    };
  }

  select(columns = "*", options?: { count?: "exact"; head?: boolean }): this {
    if (this.op.action === "select") {
      this.op.columns = columns;
      if (options) this.op.selectOptions = options;
    } else {
      this.op.returnSelect = columns;
      if (options) this.op.selectOptions = options;
    }
    return this;
  }

  insert(payload: Row | Row[]): this {
    this.op.action = "insert";
    this.op.payload = payload;
    return this;
  }

  update(payload: Row): this {
    this.op.action = "update";
    this.op.payload = payload;
    return this;
  }

  upsert(
    payload: Row | Row[],
    options?: { onConflict?: string; ignoreDuplicates?: boolean },
  ): this {
    this.op.action = "upsert";
    this.op.payload = payload;
    if (options) this.op.upsertOptions = options;
    return this;
  }

  delete(): this {
    this.op.action = "delete";
    return this;
  }

  private pushFilter(f: FilterOp): this {
    this.op.filters.push(f);
    return this;
  }

  eq(column: string, value: unknown): this {
    return this.pushFilter({ type: "eq", column, value });
  }

  neq(column: string, value: unknown): this {
    return this.pushFilter({ type: "neq", column, value });
  }

  in(column: string, values: unknown[]): this {
    return this.pushFilter({ type: "in", column, values });
  }

  is(column: string, value: unknown): this {
    return this.pushFilter({ type: "is", column, value });
  }

  not(column: string, op: string, value: unknown): this {
    return this.pushFilter({ type: "not", column, op, value });
  }

  ilike(column: string, pattern: string): this {
    return this.pushFilter({ type: "ilike", column, pattern });
  }

  order(column: string, opts?: { ascending?: boolean }): this {
    if (!this.op.orderBy) this.op.orderBy = [];
    this.op.orderBy.push({ column, ascending: opts?.ascending !== false });
    return this;
  }

  limit(count: number): this {
    this.op.limitCount = count;
    return this;
  }

  range(from: number, to: number): this {
    this.op.rangeBounds = { from, to };
    return this;
  }

  single(): this {
    this.op.singleMode = "single";
    return this;
  }

  maybeSingle(): this {
    this.op.singleMode = "maybeSingle";
    return this;
  }

  then<TResult1 = MockResponse, TResult2 = never>(
    onfulfilled?: ((value: MockResponse) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    if (!this.op.actorUserId && typeof window !== "undefined") {
      const session = readStoredSession();
      if (session?.user.id) this.op.actorUserId = session.user.id;
    }
    const table = this.op.table;
    const action = this.op.action;
    return dispatchOp(this.op)
      .then((res) => {
        if (!res.error && (action === "insert" || action === "update" || action === "delete")) {
          notifyPostgresListeners(table, action);
        }
        return res;
      })
      .then(onfulfilled, onrejected);
  }
}

export function createMockSupabaseClient(options?: {
  userId?: string;
  isAdmin?: boolean;
}): SupabaseClient<Database> {
  const fixedUserId = options?.userId;
  const isAdmin = options?.isAdmin ?? false;

  const client = {
    from(table: TableName) {
      return new MockQueryBuilder(table, fixedUserId, isAdmin);
    },

    rpc(fn: string, args?: Record<string, unknown>) {
      const actorUserId = fixedUserId ?? readStoredSession()?.user.id;
      return dispatchOp({
        kind: "rpc",
        fn,
        ...(args !== undefined ? { args } : {}),
        ...(actorUserId !== undefined ? { actorUserId } : {}),
      });
    },

    storage: {
      async getBucket(bucket: string) {
        return { data: { id: bucket, name: bucket, public: false }, error: null };
      },
      async createBucket(bucket: string) {
        return { data: { name: bucket }, error: null };
      },
      listBuckets() {
        return dispatchOp({ kind: "storage", action: "listBuckets", bucket: "" });
      },
      from(bucket: string) {
        return {
          async upload(
            path: string,
            file: Blob | File | ArrayBuffer | Uint8Array | string,
            uploadOptions?: { contentType?: string },
          ) {
            const payload = typeof file === "string" ? new TextEncoder().encode(file) : file;
            const base64 = await fileToBase64(payload);
            const contentType =
              uploadOptions?.contentType ||
              (typeof File !== "undefined" && file instanceof File ? file.type : undefined) ||
              "application/octet-stream";
            return dispatchOp({
              kind: "storage",
              action: "upload",
              bucket,
              path,
              contentType,
              base64,
            });
          },
          async uploadToSignedUrl(
            path: string,
            _token: string,
            file: Blob | File | ArrayBuffer | Uint8Array,
            uploadOptions?: { contentType?: string },
          ) {
            const base64 = await fileToBase64(file);
            const contentType =
              uploadOptions?.contentType ||
              (typeof File !== "undefined" && file instanceof File ? file.type : undefined) ||
              "application/octet-stream";
            return dispatchOp({
              kind: "storage",
              action: "upload",
              bucket,
              path,
              contentType,
              base64,
            });
          },
          createSignedUploadUrl(path: string) {
            return dispatchOp<{ signedUrl: string; token: string; path: string }>({
              kind: "storage",
              action: "createSignedUploadUrl",
              bucket,
              path,
            });
          },
          createSignedUrl(path: string, _expiresIn: number) {
            return dispatchOp<{ signedUrl: string }>({
              kind: "storage",
              action: "createSignedUrl",
              bucket,
              path,
            });
          },
          async download(path: string) {
            const res = await dispatchOp<{ base64: string; contentType: string } | null>({
              kind: "storage",
              action: "download",
              bucket,
              path,
            });
            if (res.error || !res.data) {
              return { data: null, error: res.error ?? { message: "Object not found" } };
            }
            const binary = atob(res.data.base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }
            return {
              data: new Blob([bytes], { type: res.data.contentType }),
              error: null,
            };
          },
          remove(paths: string[]) {
            return dispatchOp({
              kind: "storage",
              action: "remove",
              bucket,
              paths,
            });
          },
        };
      },
    },

    channel(_name: string) {
      const pending: PostgresChangeListener[] = [];
      const active: PostgresChangeListener[] = [];
      const ch = {
        on(
          type: string,
          filter: PostgresChangeFilter,
          callback: (payload: { eventType: string; table: string }) => void,
        ) {
          if (type === "postgres_changes" && typeof callback === "function") {
            pending.push({
              event: filter?.event ?? "*",
              ...(filter?.table ? { table: filter.table } : {}),
              callback,
            });
          }
          return ch;
        },
        subscribe() {
          while (pending.length > 0) {
            const listener = pending.shift();
            if (listener) {
              postgresListeners.add(listener);
              active.push(listener);
            }
          }
          return ch;
        },
        unsubscribe() {
          for (const listener of active) {
            postgresListeners.delete(listener);
          }
          active.length = 0;
          return Promise.resolve("ok");
        },
      };
      return ch;
    },

    removeChannel(channel?: { unsubscribe?: () => Promise<unknown> }) {
      if (channel && typeof channel.unsubscribe === "function") {
        void channel.unsubscribe();
      }
      return Promise.resolve("ok");
    },

    auth: {
      async getSession() {
        const session = readStoredSession();
        return { data: { session }, error: null };
      },

      async getUser() {
        const session = readStoredSession();
        if (!session?.access_token) {
          return { data: { user: null }, error: null };
        }
        const res = await dispatchOp<{ user: MockSession["user"] | null }>({
          kind: "auth",
          action: "getUser",
          token: session.access_token,
        });
        if (res.error || !res.data?.user) {
          writeStoredSession(null);
          return { data: { user: null }, error: res.error };
        }
        return { data: { user: res.data.user }, error: null };
      },

      async signInWithPassword({ email, password }: { email: string; password: string }) {
        const res = await dispatchOp<{
          user: MockSession["user"] | null;
          session: MockSession | null;
        }>({
          kind: "auth",
          action: "signInWithPassword",
          email,
          password,
        });
        if (res.error || !res.data?.session) {
          return { data: { user: null, session: null }, error: res.error };
        }
        writeStoredSession(res.data.session);
        notifyAuthListeners("SIGNED_IN", res.data.session);
        return { data: res.data, error: null };
      },

      async signOut() {
        writeStoredSession(null);
        notifyAuthListeners("SIGNED_OUT", null);
        return { error: null };
      },

      async updateUser({ password, data }: { password?: string; data?: Record<string, unknown> }) {
        const session = readStoredSession();
        const userId = fixedUserId ?? session?.user.id;
        if (!userId) {
          return { data: { user: null }, error: { message: "Not authenticated" } };
        }
        const res = await dispatchOp<{ user: MockSession["user"] | null }>({
          kind: "auth",
          action: "updateUser",
          userId,
          ...(password !== undefined ? { password } : {}),
          ...(data !== undefined ? { data } : {}),
        });
        if (!res.error) {
          if (session && res.data?.user) {
            const nextSession = { ...session, user: res.data.user };
            writeStoredSession(nextSession);
            notifyAuthListeners("USER_UPDATED", nextSession);
          } else {
            notifyAuthListeners("USER_UPDATED", session);
          }
        }
        return res;
      },

      onAuthStateChange(callback: AuthListener) {
        authListeners.add(callback);
        return {
          data: {
            subscription: {
              unsubscribe() {
                authListeners.delete(callback);
              },
            },
          },
        };
      },

      admin: {
        createUser({
          email,
          password,
          user_metadata,
        }: {
          email: string;
          password: string;
          email_confirm?: boolean;
          user_metadata?: { username?: string };
        }) {
          return dispatchOp({
            kind: "auth",
            action: "adminCreateUser",
            email,
            password,
            ...(user_metadata?.username !== undefined ? { username: user_metadata.username } : {}),
          });
        },
        updateUserById(userId: string, { password }: { password?: string }) {
          return dispatchOp({
            kind: "auth",
            action: "adminUpdateUserById",
            userId,
            ...(password !== undefined ? { password } : {}),
          });
        },
        deleteUser(userId: string) {
          return dispatchOp({
            kind: "auth",
            action: "adminDeleteUser",
            userId,
          });
        },
      },
    },
  };

  return client as unknown as SupabaseClient<Database>;
}

import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import {
  getMissingServerSupabaseVars,
  isMockDatabaseAllowed,
} from "./integrations/supabase/config";
import { checkSupabaseHealthServer } from "./integrations/supabase/health.server";
import {
  executeMockOperation,
  getMockStoredFile,
  type MockOperation,
} from "./integrations/supabase/mock-store";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

async function handleMockSupabaseRequest(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/__mock-supabase" && url.pathname !== "/__mock-supabase/file") {
    return null;
  }

  if (!isMockDatabaseAllowed()) {
    const missingVars = getMissingServerSupabaseVars();
    return Response.json(
      {
        data: null,
        error: {
          code: "SUPABASE_NOT_CONFIGURED",
          message:
            missingVars.length > 0
              ? `Persistent Supabase database is not configured (missing ${missingVars.join(", ")}). Mock Database is disabled.`
              : "Mock Database endpoint is disabled in production.",
        },
      },
      { status: 503 },
    );
  }

  if (url.pathname === "/__mock-supabase" && request.method === "POST") {
    try {
      const op = (await request.json()) as MockOperation;
      return Response.json(executeMockOperation(op));
    } catch (err) {
      return Response.json(
        {
          data: null,
          error: { message: err instanceof Error ? err.message : "Invalid mock operation" },
        },
        { status: 400 },
      );
    }
  }
  if (url.pathname === "/__mock-supabase/file" && request.method === "GET") {
    const bucket = url.searchParams.get("bucket") ?? "";
    const path = url.searchParams.get("path") ?? "";
    const file = getMockStoredFile(bucket, path);
    if (!file) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(file.bytes), {
      status: 200,
      headers: { "content-type": file.contentType, "cache-control": "private, max-age=300" },
    });
  }
  return null;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/api/health" && request.method === "GET") {
        const status = await checkSupabaseHealthServer();
        return Response.json(status, {
          status: status.ok ? 200 : 503,
          headers: { "cache-control": "no-store" },
        });
      }
      if (url.pathname === "/api/meet-events" && request.method === "GET") {
        const { handleMeetEventsStreamRequest } = await import("./lib/meet-events.server");
        return await handleMeetEventsStreamRequest(request);
      }
      const mockResponse = await handleMockSupabaseRequest(request);
      if (mockResponse) return mockResponse;
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};

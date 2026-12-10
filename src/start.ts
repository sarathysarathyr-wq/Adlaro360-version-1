import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";
import {
  getMissingServerSupabaseVars,
  isMockDatabaseAllowed,
} from "@/integrations/supabase/config";
import { checkSupabaseHealthServer } from "@/integrations/supabase/health.server";
import {
  executeMockOperation,
  getMockStoredFile,
  type MockOperation,
} from "@/integrations/supabase/mock-store";

const mockSupabaseMiddleware = createMiddleware().server(async ({ request, pathname, next }) => {
  if (pathname === "/api/health" && request.method === "GET") {
    const status = await checkSupabaseHealthServer();
    return Response.json(status, {
      status: status.ok ? 200 : 503,
      headers: { "cache-control": "no-store" },
    });
  }

  if (pathname === "/__mock-supabase" || pathname === "/__mock-supabase/file") {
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
                : "Mock Database endpoint is disabled in runtime/production mode.",
          },
        },
        { status: 503 },
      );
    }

    if (pathname === "/__mock-supabase" && request.method === "POST") {
      try {
        const op = (await request.json()) as MockOperation;
        const result = executeMockOperation(op);
        return Response.json(result);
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

    if (pathname === "/__mock-supabase/file" && request.method === "GET") {
      const url = new URL(request.url);
      const bucket = url.searchParams.get("bucket") ?? "";
      const path = url.searchParams.get("path") ?? "";
      const file = getMockStoredFile(bucket, path);
      if (!file) {
        return new Response("Not found", { status: 404 });
      }
      return new Response(new Uint8Array(file.bytes), {
        status: 200,
        headers: { "content-type": file.contentType, "cache-control": "private, max-age=300" },
      });
    }
  }
  return next();
});

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

// requestMiddleware runs on every request; functionMiddleware only on server functions, where
// client sendContext is unvalidated input. Append to these arrays, never replace them.
// Enabling Lovable Cloud adds functionMiddleware: [attachSupabaseAuth], the bearer token that
// requireSupabaseAuth server functions need. Add it by hand only if Lovable Cloud or a
// user-managed Supabase project is connected, no middleware here sets Authorization, and the
// project did not intentionally replace it.
export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [mockSupabaseMiddleware, errorMiddleware, csrfMiddleware],
}));

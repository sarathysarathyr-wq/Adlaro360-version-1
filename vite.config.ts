// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import type { Plugin } from "vite";

function isMockAllowedInVite(): boolean {
  return process.env["VITEST"] === "true" || process.env["NODE_ENV"] === "test";
}

function mockSupabaseDevPlugin(): Plugin {
  return {
    name: "matchqa:mock-supabase-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.originalUrl || req.url || "";
        const parsed = new URL(rawUrl, "http://localhost");

        if (parsed.pathname === "/api/health" && req.method === "GET") {
          try {
            const mod = (await server.ssrLoadModule(
              "/src/integrations/supabase/health.server.ts",
            )) as typeof import("./src/integrations/supabase/health.server");
            const status = await mod.checkSupabaseHealthServer();
            res.statusCode = status.ok ? 200 : 503;
            res.setHeader("content-type", "application/json");
            res.setHeader("cache-control", "no-store");
            res.end(JSON.stringify(status));
          } catch (err) {
            res.statusCode = 503;
            res.setHeader("content-type", "application/json");
            res.end(
              JSON.stringify({
                ok: false,
                mode: "unreachable",
                configured: false,
                mockFallbackActive: false,
                dbReachable: false,
                storageReady: false,
                projectId: null,
                missingServerVars: [],
                missingClientVars: [],
                message: err instanceof Error ? err.message : "Database health check failed.",
              }),
            );
          }
          return;
        }

        if (parsed.pathname !== "/__mock-supabase" && parsed.pathname !== "/__mock-supabase/file") {
          return next();
        }

        if (!isMockAllowedInVite()) {
          res.statusCode = 503;
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              data: null,
              error: {
                code: "SUPABASE_NOT_CONFIGURED",
                message:
                  "Persistent Supabase database is required. Mock Database fallback is disabled.",
              },
            }),
          );
          return;
        }

        if (parsed.pathname === "/__mock-supabase" && req.method === "POST") {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const bodyText = Buffer.concat(chunks).toString("utf8");
          try {
            const mod = (await server.ssrLoadModule(
              "/src/integrations/supabase/mock-store.ts",
            )) as typeof import("./src/integrations/supabase/mock-store");
            const op = JSON.parse(
              bodyText,
            ) as import("./src/integrations/supabase/mock-store").MockOperation;
            const result = mod.executeMockOperation(op);
            res.statusCode = 200;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify(result));
          } catch (err) {
            res.statusCode = 400;
            res.setHeader("content-type", "application/json");
            res.end(
              JSON.stringify({
                data: null,
                error: { message: err instanceof Error ? err.message : "Invalid mock operation" },
              }),
            );
          }
          return;
        }

        if (parsed.pathname === "/__mock-supabase/file" && req.method === "GET") {
          const bucket = parsed.searchParams.get("bucket") ?? "";
          const path = parsed.searchParams.get("path") ?? "";
          const mod = (await server.ssrLoadModule(
            "/src/integrations/supabase/mock-store.ts",
          )) as typeof import("./src/integrations/supabase/mock-store");
          const file = mod.getMockStoredFile(bucket, path);
          if (!file) {
            res.statusCode = 404;
            res.end("Not found");
            return;
          }
          res.statusCode = 200;
          res.setHeader("content-type", file.contentType);
          res.setHeader("cache-control", "private, max-age=300");
          res.end(Buffer.from(file.bytes));
          return;
        }

        return next();
      });
    },
  };
}

const SERVER_FN_MODULES = [
  "/src/lib/meet.functions.ts",
  "/src/lib/push.functions.ts",
  "/src/lib/match.functions.ts",
  "/src/lib/team.functions.ts",
  "/src/lib/avatar.functions.ts",
  "/src/lib/monthly-sheet-sync.functions.ts",
  "/src/lib/training.functions.ts",
];

function meetEventsDevPlugin(): Plugin {
  return {
    name: "matchqa:meet-events-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.originalUrl || req.url || "";
        const parsed = new URL(rawUrl, "http://localhost");
        if (parsed.pathname !== "/api/meet-events" || req.method !== "GET") {
          return next();
        }

        const abortController = new AbortController();
        const onClose = () => abortController.abort();
        req.on("close", onClose);
        res.on("close", onClose);

        try {
          const mod = (await server.ssrLoadModule(
            "/src/lib/meet-events.server.ts",
          )) as typeof import("./src/lib/meet-events.server");
          const headers = new Headers();
          if (typeof req.headers.authorization === "string") {
            headers.set("authorization", req.headers.authorization);
          }
          const webReq = new Request(parsed.toString(), {
            method: "GET",
            headers,
            signal: abortController.signal,
          });
          const webRes = await mod.handleMeetEventsStreamRequest(webReq);
          res.statusCode = webRes.status;
          webRes.headers.forEach((value, key) => {
            if (key.toLowerCase() !== "connection") {
              res.setHeader(key, value);
            }
          });
          if (!webRes.body) {
            res.end();
            return;
          }
          res.flushHeaders?.();
          const reader = webRes.body.getReader();
          try {
            while (!abortController.signal.aborted) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value && value.byteLength > 0 && !res.writableEnded) {
                res.write(Buffer.from(value));
              }
            }
          } finally {
            try {
              await reader.cancel();
            } catch {
              // ignore cancel error
            }
            if (!res.writableEnded) res.end();
          }
        } catch {
          if (!res.headersSent) {
            res.statusCode = 500;
          }
          if (!res.writableEnded) res.end();
        } finally {
          req.off("close", onClose);
          res.off("close", onClose);
        }
      });
    },
  };
}

function decodeServerFnSourceFile(pathname: string): string | null {
  if (!pathname.startsWith("/_serverFn/")) return null;
  const rawId = pathname.slice("/_serverFn/".length).split("/")[0];
  if (!rawId) return null;
  try {
    const decoded = JSON.parse(Buffer.from(rawId, "base64url").toString("utf8")) as {
      file?: unknown;
    };
    if (typeof decoded.file !== "string") return null;
    const cleanFile = decoded.file.split("?")[0] ?? "";
    if (!cleanFile.startsWith("/src/")) return null;
    return cleanFile;
  } catch {
    return null;
  }
}

function serverFnWarmupDevPlugin(): Plugin {
  return {
    name: "matchqa:server-fn-warmup-dev",
    apply: "serve",
    configureServer(server) {
      const warmed = new Set<string>();
      const inFlight = new Map<string, Promise<void>>();

      const ensureSsrTransformed = async (fileUrl: string): Promise<void> => {
        const ssrEnv = server.environments["ssr"];
        if (!ssrEnv) return;
        const mod =
          ssrEnv.moduleGraph.getModuleById(`${process.cwd()}${fileUrl}`) ??
          (await ssrEnv.moduleGraph.getModuleByUrl(fileUrl));
        if (warmed.has(fileUrl) && mod?.transformResult) return;

        let pending = inFlight.get(fileUrl);
        if (!pending) {
          pending = (async () => {
            try {
              await ssrEnv.transformRequest(fileUrl);
              warmed.add(fileUrl);
            } catch {
              // Let TanStack Start surface any real compile/runtime error
            } finally {
              inFlight.delete(fileUrl);
            }
          })();
          inFlight.set(fileUrl, pending);
        }
        await pending;
      };

      server.httpServer?.once("listening", () => {
        void Promise.all(SERVER_FN_MODULES.map((m) => ensureSsrTransformed(m)));
      });

      server.middlewares.use(async (req, _res, next) => {
        const rawUrl = req.originalUrl || req.url || "";
        const parsed = new URL(rawUrl, "http://localhost");
        const targetFile = decodeServerFnSourceFile(parsed.pathname);
        if (targetFile) {
          await ensureSsrTransformed(targetFile);
        }
        next();
      });
    },
  };
}

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  nitro: {
    preset: "node-server",
    output: {
      dir: "dist",
      serverDir: "dist/server",
      publicDir: "dist/public",
    },
  },
  plugins: [serverFnWarmupDevPlugin(), meetEventsDevPlugin(), mockSupabaseDevPlugin()],
  vite: {
    define: {
      "import.meta.env.VITE_FORCE_MOCK_SUPABASE": JSON.stringify(""),
    },
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
    },
  },
});

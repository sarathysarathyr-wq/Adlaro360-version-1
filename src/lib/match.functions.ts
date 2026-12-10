import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { matchProducts } from "@/lib/match/match";
import type { MatchResult } from "@/lib/match/types";

type MatchInput = {
  projectId: string;
  url1: string;
  url2: string;
  title1?: string | undefined;
  title2?: string | undefined;
};

export const runProductMatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown): MatchInput => {
    const value = (input ?? {}) as Partial<Record<keyof MatchInput, unknown>>;
    const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 4000) : "");
    const title1 = text(value.title1);
    const title2 = text(value.title2);
    return {
      projectId: text(value.projectId),
      url1: text(value.url1),
      url2: text(value.url2),
      title1: title1 || undefined,
      title2: title2 || undefined,
    };
  })
  .handler(async ({ data, context }): Promise<MatchResult> => {
    const hasSide1 = Boolean(data.url1 || data.title1);
    const hasSide2 = Boolean(data.url2 || data.title2);
    if (!hasSide1 || !hasSide2) {
      return {
        verdict: "Not Verified",
        statusLabel: "UNABLE TO VERIFY",
        comparisonMethod: "Title",
        reason: "Both products need at least a product URL or product title to compare.",
        feedback:
          "Marked UNABLE TO VERIFY because one or both products have neither a URL nor a title.",
        attributes: null,
      };
    }

    let { data: project } = await context.supabase
      .from("projects")
      .select("id, name, instructions")
      .eq("id", data.projectId)
      .maybeSingle();

    if (!project) {
      const { hasSupabaseAdminKey, supabaseAdmin } =
        await import("@/integrations/supabase/client.server");
      if (hasSupabaseAdminKey()) {
        const { data: isMember } = await context.supabase.rpc("is_team_member", {
          _user_id: context.userId,
        });
        if (isMember) {
          ({ data: project } = await supabaseAdmin
            .from("projects")
            .select("id, name, instructions")
            .eq("id", data.projectId)
            .maybeSingle());
        }
      }
    }

    if (!project) {
      return {
        verdict: "Not Verified",
        statusLabel: "UNABLE TO VERIFY",
        comparisonMethod: "Title",
        reason: "You don't have access to this project.",
        feedback: "Marked UNABLE TO VERIFY because the selected project could not be accessed.",
        attributes: null,
      };
    }

    let result: MatchResult;
    try {
      result = await matchProducts(project.instructions, data.url1, data.url2, {
        title1: data.title1,
        title2: data.title2,
      });
    } catch (err) {
      result = {
        verdict: "Not Verified",
        statusLabel: "UNABLE TO VERIFY",
        comparisonMethod: "Title",
        reason:
          "The matching service encountered an unexpected error: " +
          (err instanceof Error ? err.message : "unknown error"),
        feedback: "Marked UNABLE TO VERIFY because an unexpected matching error occurred.",
        attributes: null,
      };
    }

    await context.supabase.from("match_logs").insert({
      project_id: project.id,
      project_name: project.name,
      user_id: context.userId,
      url1: data.url1 || data.title1 || "",
      url2: data.url2 || data.title2 || "",
      verdict: result.verdict,
      reason: result.reason,
      attributes: JSON.parse(JSON.stringify(result.attributes)),
    });
    return result;
  });

export const checkMatchEngine = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => ({ ok: true, service: "match-product" }));

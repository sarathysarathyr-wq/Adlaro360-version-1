import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isMissingColumnError } from "@/lib/profile-query";
import type { Role } from "@/lib/types";
import { usernameToLoginEmail, validateUsername } from "@/lib/username";
import {
  canAddTeamMember,
  isValidRole,
  MAX_TEAM_MEMBERS,
  validatePassword,
} from "@/lib/team-rules";

type Credentials = { username: string; password: string };

function readCredentials(input: unknown): Credentials {
  const value = (input ?? {}) as Partial<Credentials>;
  const username = typeof value.username === "string" ? value.username.trim() : "";
  const password = typeof value.password === "string" ? value.password : "";
  const usernameError = validateUsername(username);
  if (usernameError) throw new Error(usernameError);
  const passwordError = validatePassword(password);
  if (passwordError) throw new Error(passwordError);
  return { username, password };
}

function readIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v));
}

function readOptionalText(value: unknown, maxLen = 80): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.trim().slice(0, maxLen);
}

function friendlyAuthError(message: string): string {
  if (/already (been )?registered|already exists/i.test(message)) return "That username is taken.";
  if (/pwned|leaked|weak|known to be/i.test(message)) {
    return "That password has appeared in a data breach. Choose a different one.";
  }
  if (/password/i.test(message)) return message;
  return "Could not save this account. Please try again.";
}

type AdminClient = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

async function createAccount(
  supabaseAdmin: AdminClient,
  input: Credentials & {
    fullName?: string | undefined;
    sourceUserId?: string | undefined;
    isActive?: boolean | undefined;
  },
  role: Role,
): Promise<string> {
  const { username, password } = input;
  const { data: taken } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .ilike(
      "username",
      username.replace(/[\\%_]/g, (c) => `\\${c}`),
    )
    .maybeSingle();
  if (taken) throw new Error("That username is taken.");

  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email: usernameToLoginEmail(username),
    password,
    email_confirm: true,
    user_metadata: { username },
  });
  if (error || !data.user) throw new Error(friendlyAuthError(error?.message ?? ""));
  const userId = data.user.id;
  const fullName = input.fullName?.trim() || username;
  const sourceUserId =
    input.sourceUserId?.trim() ||
    (role === "admin" ? "ADM-001" : `USR-${userId.slice(0, 6).toUpperCase()}`);
  const isActive = input.isActive ?? true;

  let { error: profileError } = await supabaseAdmin.from("profiles").insert({
    id: userId,
    username,
    full_name: fullName,
    source_user_id: sourceUserId,
    is_active: isActive,
  });
  if (profileError && isMissingColumnError(profileError)) {
    ({ error: profileError } = await supabaseAdmin.from("profiles").insert({
      id: userId,
      username,
      source_user_id: sourceUserId,
    }));
  }
  const { error: roleError } = profileError
    ? { error: profileError }
    : await supabaseAdmin.from("user_roles").insert({ user_id: userId, role });
  if (profileError || roleError) {
    await supabaseAdmin.auth.admin.deleteUser(userId);
    throw new Error("Could not save this account. Please try again.");
  }
  return userId;
}

async function requireAdmin(context: { supabase: SupabaseClient<Database>; userId: string }) {
  const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error || !isAdmin) throw new Error("Only administrators can manage users.");
}

/** First-time setup: creates the admin account. Refuses once any admin exists. */
export const createFirstAdmin = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const creds = readCredentials(input);
    const value = (input ?? {}) as { fullName?: unknown };
    return {
      ...creds,
      fullName: readOptionalText(value.fullName),
    };
  })
  .handler(async ({ data }) => {
    const { hasSupabaseAdminKey, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    if (!hasSupabaseAdminKey()) {
      throw new Error(
        "Creating the administrator account requires SUPABASE_SERVICE_ROLE_KEY to be configured on the server.",
      );
    }
    const { count, error } = await supabaseAdmin
      .from("user_roles")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin");
    if (error) throw new Error("Setup is unavailable right now. Please try again.");
    if ((count ?? 0) > 0)
      throw new Error("This workspace already has an administrator. Please sign in.");
    await createAccount(
      supabaseAdmin,
      {
        ...data,
        fullName: data.fullName || data.username,
        sourceUserId: "ADM-001",
        isActive: true,
      },
      "admin",
    );
    return { ok: true };
  });

export const createTeamMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const value = (input ?? {}) as {
      name?: unknown;
      sourceUserId?: unknown;
      role?: unknown;
      isActive?: unknown;
      projectIds?: unknown;
    };
    const role: Role =
      value.role === undefined
        ? "user"
        : isValidRole(value.role)
          ? value.role
          : (() => {
              throw new Error("Select a valid role.");
            })();
    return {
      ...readCredentials(input),
      name: readOptionalText(value.name),
      sourceUserId: readOptionalText(value.sourceUserId, 40),
      role,
      isActive: typeof value.isActive === "boolean" ? value.isActive : true,
      projectIds: readIds(value.projectIds),
    };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { hasSupabaseAdminKey, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    if (!hasSupabaseAdminKey()) {
      throw new Error(
        "Creating team member accounts requires SUPABASE_SERVICE_ROLE_KEY to be configured on the server.",
      );
    }
    if (data.role !== "admin") {
      const { count } = await supabaseAdmin
        .from("user_roles")
        .select("id", { count: "exact", head: true })
        .neq("role", "admin");
      if (!canAddTeamMember(count ?? 0))
        throw new Error(`You already have ${MAX_TEAM_MEMBERS} users.`);
    }

    const userId = await createAccount(
      supabaseAdmin,
      {
        username: data.username,
        password: data.password,
        fullName: data.name || data.username,
        sourceUserId: data.sourceUserId,
        isActive: data.isActive,
      },
      data.role,
    );
    const { data: allProjects } = await supabaseAdmin.from("projects").select("id");
    const sharedProjectIds = Array.from(
      new Set([...data.projectIds, ...(allProjects ?? []).map((p) => p.id)]),
    );
    if (sharedProjectIds.length > 0) {
      await supabaseAdmin
        .from("project_members")
        .insert(sharedProjectIds.map((projectId) => ({ project_id: projectId, user_id: userId })));
    }
    return { id: userId };
  });

export const updateTeamMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const value = (input ?? {}) as {
      userId?: unknown;
      name?: unknown;
      sourceUserId?: unknown;
      role?: unknown;
      isActive?: unknown;
      password?: unknown;
      projectIds?: unknown;
    };
    const userId = readIds([value.userId])[0];
    if (!userId) throw new Error("That user could not be found.");
    const password = typeof value.password === "string" ? value.password : "";
    if (password) {
      const passwordError = validatePassword(password);
      if (passwordError) throw new Error(passwordError);
    }
    let role: Role | undefined;
    if (value.role !== undefined) {
      if (!isValidRole(value.role)) throw new Error("Select a valid role.");
      role = value.role;
    }
    return {
      userId,
      name: readOptionalText(value.name),
      sourceUserId: readOptionalText(value.sourceUserId, 40),
      role,
      isActive: typeof value.isActive === "boolean" ? value.isActive : undefined,
      password,
      projectIds: readIds(value.projectIds),
    };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    if (data.userId === context.userId && data.role && data.role !== "admin") {
      throw new Error("You can't change your own administrator role.");
    }
    if (data.userId === context.userId && data.isActive === false) {
      throw new Error("You can't deactivate your own account.");
    }
    const { hasSupabaseAdminKey, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const hasAdminKey = hasSupabaseAdminKey();
    const db = hasAdminKey ? supabaseAdmin : context.supabase;

    const [{ data: target }, { data: existingProfile }] = await Promise.all([
      db.from("user_roles").select("role").eq("user_id", data.userId).maybeSingle(),
      db
        .from("profiles")
        .select("full_name, source_user_id, is_active")
        .eq("id", data.userId)
        .maybeSingle(),
    ]);
    if (!target) throw new Error("That user could not be found.");

    const profileUpdates: Database["public"]["Tables"]["profiles"]["Update"] = {};
    if (
      data.name !== undefined &&
      data.name.length > 0 &&
      data.name !== (existingProfile?.full_name ?? "")
    ) {
      profileUpdates.full_name = data.name;
    }
    if (
      data.sourceUserId !== undefined &&
      data.sourceUserId.length > 0 &&
      data.sourceUserId !== (existingProfile?.source_user_id ?? "")
    ) {
      profileUpdates.source_user_id = data.sourceUserId;
    }
    if (data.isActive !== undefined && data.isActive !== (existingProfile?.is_active ?? true)) {
      profileUpdates.is_active = data.isActive;
    }

    if (
      !hasAdminKey &&
      (data.password ||
        Object.keys(profileUpdates).length > 0 ||
        (data.role && data.role !== target.role))
    ) {
      throw new Error(
        "Updating user profiles, roles, or passwords requires SUPABASE_SERVICE_ROLE_KEY to be configured on the server.",
      );
    }

    if (Object.keys(profileUpdates).length > 0) {
      let { error: profileError } = await supabaseAdmin
        .from("profiles")
        .update(profileUpdates)
        .eq("id", data.userId);
      if (profileError && isMissingColumnError(profileError)) {
        const legacyUpdates: Database["public"]["Tables"]["profiles"]["Update"] = {};
        if (profileUpdates.source_user_id !== undefined) {
          legacyUpdates.source_user_id = profileUpdates.source_user_id;
        }
        profileError =
          Object.keys(legacyUpdates).length > 0
            ? (await supabaseAdmin.from("profiles").update(legacyUpdates).eq("id", data.userId))
                .error
            : null;
      }
      if (profileError) throw new Error("Could not update user details.");
    }

    if (data.role && data.role !== target.role) {
      const { error: roleError } = await supabaseAdmin
        .from("user_roles")
        .update({ role: data.role })
        .eq("user_id", data.userId);
      if (roleError) throw new Error("Could not update user role.");
    }

    if (data.password) {
      const { error } = await supabaseAdmin.auth.admin.updateUserById(data.userId, {
        password: data.password,
      });
      if (error) throw new Error(friendlyAuthError(error.message));
    }

    const { data: allProjects } = await db.from("projects").select("id");
    const sharedProjectIds = Array.from(
      new Set([...data.projectIds, ...(allProjects ?? []).map((p) => p.id)]),
    );
    const { error: clearError } = await db
      .from("project_members")
      .delete()
      .eq("user_id", data.userId);
    if (clearError) throw new Error("Could not update project assignments.");
    if (sharedProjectIds.length > 0) {
      const { error: insertError } = await db
        .from("project_members")
        .insert(
          sharedProjectIds.map((projectId) => ({ project_id: projectId, user_id: data.userId })),
        );
      if (insertError) throw new Error("Could not update project assignments.");
    }
    return { ok: true };
  });

export const removeTeamMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => {
    const userId = readIds([(input as { userId?: unknown } | null)?.userId])[0];
    if (!userId) throw new Error("That user could not be found.");
    return { userId };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    if (data.userId === context.userId) throw new Error("You can't remove your own account.");
    const { hasSupabaseAdminKey, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    if (!hasSupabaseAdminKey()) {
      throw new Error(
        "Removing team member accounts requires SUPABASE_SERVICE_ROLE_KEY to be configured on the server.",
      );
    }
    const { data: target } = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", data.userId)
      .maybeSingle();
    if (!target) throw new Error("That user could not be found.");
    if (target.role === "admin") throw new Error("Administrator accounts can't be removed here.");
    try {
      const { archiveRecordsBeforeDeleteServer } = await import("@/lib/backup.server");
      await archiveRecordsBeforeDeleteServer({
        actorUserId: context.userId,
        entityType: "user_profile",
        ids: [data.userId],
        client: supabaseAdmin,
      });
    } catch {
      // Best-effort recovery archive should not prevent a valid admin removal.
    }
    const { error } = await supabaseAdmin.auth.admin.deleteUser(data.userId);
    if (error) throw new Error("Could not remove this user. Please try again.");
    return { ok: true };
  });

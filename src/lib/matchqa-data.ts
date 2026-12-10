import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isSupabaseUnavailableError } from "@/integrations/supabase/config";
import { archiveDeletedRecords } from "@/lib/backup.functions";
import { selectAllProfiles, selectUserProfile } from "@/lib/profile-query";
import type { Me, Project, Role, TeamMember } from "@/lib/types";

function resolveRole(roles: { role: Role }[]): Role {
  if (roles.some((r) => r.role === "admin")) return "admin";
  if (roles.some((r) => r.role === "qc")) return "qc";
  return "user";
}

function roleRank(role: Role): number {
  if (role === "admin") return 3;
  if (role === "qc") return 2;
  return 1;
}

export const meQuery = (userId: string) =>
  queryOptions({
    queryKey: ["me", userId],
    queryFn: async (): Promise<Me | null> => {
      const [profileRes, rolesRes] = await Promise.all([
        selectUserProfile(supabase, userId),
        supabase.from("user_roles").select("role").eq("user_id", userId),
      ]);
      if (profileRes.error) {
        if (isSupabaseUnavailableError(profileRes.error)) throw profileRes.error;
        throw new Error("Could not load your workspace profile. Please try again.");
      }
      if (rolesRes.error) {
        if (isSupabaseUnavailableError(rolesRes.error)) throw rolesRes.error;
        throw new Error("Could not verify your workspace access. Please try again.");
      }
      const profile = profileRes.data;
      const roles = rolesRes.data;
      if (!profile || !roles || roles.length === 0) return null;
      return {
        id: profile.id,
        username: profile.username,
        name: profile.full_name?.trim() || profile.username,
        role: resolveRole(roles),
        isActive: profile.is_active !== false,
      };
    },
  });

export const projectsQuery = () =>
  queryOptions({
    queryKey: ["projects"],
    queryFn: async (): Promise<Project[]> => {
      const { data, error } = await supabase
        .from("projects")
        .select("id, name, website, instructions")
        .order("created_at");
      if (error) throw new Error("Could not load projects.");
      return data ?? [];
    },
  });

export const teamQuery = () =>
  queryOptions({
    queryKey: ["team"],
    queryFn: async (): Promise<TeamMember[]> => {
      const [profiles, roles, members] = await Promise.all([
        selectAllProfiles(supabase),
        supabase.from("user_roles").select("user_id, role"),
        supabase.from("project_members").select("project_id, user_id"),
      ]);
      if (profiles.error) throw new Error("Could not load the team.");
      const roleById = new Map<string, Role>();
      for (const r of roles.data ?? []) {
        const existing = roleById.get(r.user_id);
        if (!existing || roleRank(r.role) > roleRank(existing)) {
          roleById.set(r.user_id, r.role);
        }
      }
      return profiles.data
        .filter((p) => roleById.has(p.id))
        .map((p) => ({
          id: p.id,
          userCode: p.source_user_id?.trim() || p.id.slice(0, 8).toUpperCase(),
          name: p.full_name?.trim() || p.username,
          username: p.username,
          role: roleById.get(p.id) ?? "user",
          isActive: p.is_active !== false,
          projectIds: (members.data ?? [])
            .filter((m) => m.user_id === p.id)
            .map((m) => m.project_id),
        }));
    },
  });

export async function ensureProjectsSharedWithAllUsers(
  projectsInput?: Project[],
): Promise<boolean> {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId) return false;

  const { data: isAdmin } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (!isAdmin) return false;

  const projectsPromise = projectsInput
    ? Promise.resolve({ data: projectsInput, error: null })
    : supabase.from("projects").select("id, name, website, instructions");

  const [projectsRes, rolesRes, membersRes] = await Promise.all([
    projectsPromise,
    supabase.from("user_roles").select("user_id"),
    supabase.from("project_members").select("project_id, user_id"),
  ]);

  if (projectsRes.error || rolesRes.error || membersRes.error) return false;

  const projectIds = (projectsRes.data ?? []).map((p) => p.id).filter(Boolean);
  const userIds = Array.from(new Set((rolesRes.data ?? []).map((r) => r.user_id).filter(Boolean)));
  if (projectIds.length === 0 || userIds.length === 0) return false;

  const existing = new Set((membersRes.data ?? []).map((m) => `${m.project_id}:${m.user_id}`));
  const missing: Array<{ project_id: string; user_id: string }> = [];
  for (const pid of projectIds) {
    for (const uid of userIds) {
      if (!existing.has(`${pid}:${uid}`)) {
        missing.push({ project_id: pid, user_id: uid });
      }
    }
  }

  if (missing.length === 0) return false;

  const { error } = await supabase.from("project_members").insert(missing);
  if (error) {
    // Fallback row-by-row insert in case a concurrent insert caused a duplicate key error.
    let anyAdded = false;
    for (const pair of missing) {
      const { error: singleErr } = await supabase.from("project_members").insert(pair);
      if (!singleErr) anyAdded = true;
    }
    return anyAdded;
  }
  return true;
}

export async function saveProject(
  id: string | null,
  values: { name: string; website: string; instructions: string },
): Promise<Project | null> {
  const query = id
    ? supabase.from("projects").update(values).eq("id", id)
    : supabase.from("projects").insert(values);
  const { data, error } = await query.select("id, name, website, instructions").maybeSingle();
  if (error) throw new Error("Could not save the project.");
  const saved = (data as Project | null) ?? null;
  try {
    await ensureProjectsSharedWithAllUsers(saved ? [saved] : undefined);
  } catch {
    // Best-effort auto-share should not block saving a project.
  }
  return saved;
}

export async function deleteProject(id: string): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (userId) {
    const { data: isAdmin } = await supabase.rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Only administrators can delete projects.");
  }
  try {
    await archiveDeletedRecords({ data: { entityType: "project", ids: [id] } });
  } catch {
    // Best-effort recovery archive before confirmed Admin deletion.
  }
  const { error } = await supabase.from("projects").delete().eq("id", id);
  if (error) throw new Error("Could not delete the project.");
}

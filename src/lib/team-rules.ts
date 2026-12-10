import type { Role } from "@/lib/types";

export const MAX_TEAM_MEMBERS = 15;
export const PASSWORD_MIN_LENGTH = 6;

export const VALID_ROLES: readonly Role[] = ["admin", "qc", "user"];

export function isValidRole(value: unknown): value is Role {
  return value === "admin" || value === "qc" || value === "user";
}

export function roleLabel(role: Role): string {
  if (role === "admin") return "Admin";
  if (role === "qc") return "QC";
  return "Team Member";
}

export function canAddTeamMember(currentTeamMembers: number): boolean {
  return currentTeamMembers < MAX_TEAM_MEMBERS;
}

export function validatePassword(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Passwords need at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  return null;
}

export type Role = "admin" | "qc" | "user";

export interface TeamMember {
  id: string;
  userCode: string;
  name: string;
  username: string;
  role: Role;
  isActive: boolean;
  projectIds: string[];
}

export interface Project {
  id: string;
  name: string;
  website: string;
  instructions: string;
}

export interface Me {
  id: string;
  username: string;
  name: string;
  role: Role;
  isActive: boolean;
}

export type {
  ComparisonMethod,
  MatchResult,
  MatchStatusLabel,
  ProductAttributes,
  Verdict,
} from "@/lib/match/types";

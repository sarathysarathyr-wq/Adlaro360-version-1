import type { MatchResult, MatchStatusLabel, Verdict } from "@/lib/types";

export function verdictClass(v: string): string {
  if (v === "Correct" || v === "CORRECT MATCH") return "correct";
  if (v === "Wrong" || v === "WRONG MATCH") return "wrong";
  return "notverified";
}

export function verdictStatusLabel(v: Verdict | MatchStatusLabel | string): MatchStatusLabel {
  if (v === "Correct" || v === "CORRECT MATCH") return "CORRECT MATCH";
  if (v === "Wrong" || v === "WRONG MATCH") return "WRONG MATCH";
  return "UNABLE TO VERIFY";
}

export function verdictDisplayLabel(result: MatchResult): MatchStatusLabel {
  return result.statusLabel ?? verdictStatusLabel(result.verdict);
}

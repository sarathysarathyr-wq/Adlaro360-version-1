import { describe, expect, it } from "vitest";
import {
  buildVerificationBody,
  canVerify,
  displayBody,
  latestVerifications,
  parseVerification,
} from "@/lib/verification";

const SHOT_A = "11111111-1111-4111-8111-111111111111";
const SHOT_B = "22222222-2222-4222-8222-222222222222";
const img = { type: "image/png" };
const msg = (id: string, author: string, body: string, createdAt: string, attachment: { type: string } | null = null) =>
  ({ id, author, body, createdAt, attachment });

describe("screenshot verification", () => {
  it("offers exactly Correct Match, Wrong Match and Skip", () => {
    expect(displayBody(buildVerificationBody("correct", SHOT_A))).toBe("\u2705 Correct Match");
    expect(displayBody(buildVerificationBody("wrong", SHOT_A))).toBe("\u274C Wrong Match");
    expect(displayBody(buildVerificationBody("skip", SHOT_A))).toBe("\u23ED\uFE0F Skip");
  });

  it("links each answer to the exact screenshot it was given for", () => {
    expect(parseVerification(buildVerificationBody("wrong", SHOT_B))).toEqual({ choice: "wrong", screenshotId: SHOT_B });
  });

  it("the sender cannot verify their own screenshot; others can", () => {
    const shot = msg(SHOT_A, "priya", "", "2026-01-01T10:00:00Z", img);
    expect(canVerify(shot, "priya")).toBe(false);
    expect(canVerify(shot, "ravi")).toBe(true);
  });

  it("text messages have no verification buttons", () => {
    expect(canVerify(msg(SHOT_A, "priya", "hello", "2026-01-01T10:00:00Z"), "ravi")).toBe(false);
  });

  it("keeps each screenshot's result separate and uses the latest choice", () => {
    const list = [
      msg(SHOT_A, "priya", "", "2026-01-01T10:00:00Z", img),
      msg(SHOT_B, "priya", "", "2026-01-01T10:01:00Z", img),
      msg("v1", "ravi", buildVerificationBody("correct", SHOT_A), "2026-01-01T10:02:00Z"),
      msg("v2", "ravi", buildVerificationBody("skip", SHOT_B), "2026-01-01T10:03:00Z"),
      msg("v3", "admin", buildVerificationBody("wrong", SHOT_A), "2026-01-01T10:04:00Z"),
    ];
    const map = latestVerifications(list);
    expect(map.get(SHOT_A)?.choice).toBe("wrong");
    expect(map.get(SHOT_A)?.author).toBe("admin");
    expect(map.get(SHOT_B)?.choice).toBe("skip");
  });

  it("ignores a sender verifying their own screenshot", () => {
    const list = [
      msg(SHOT_A, "priya", "", "2026-01-01T10:00:00Z", img),
      msg("v1", "priya", buildVerificationBody("correct", SHOT_A), "2026-01-01T10:02:00Z"),
    ];
    expect(latestVerifications(list).has(SHOT_A)).toBe(false);
  });

  it("leaves normal messages unchanged", () => {
    expect(parseVerification("Correct Match")).toBeNull();
    expect(displayBody("Is this a match?")).toBe("Is this a match?");
  });
});

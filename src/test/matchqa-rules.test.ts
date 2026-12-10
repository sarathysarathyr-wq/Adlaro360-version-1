import { describe, expect, it } from "vitest";
import { usernameToLoginEmail, validateUsername } from "@/lib/username";
import { canAddTeamMember, MAX_TEAM_MEMBERS } from "@/lib/team-rules";
import { buildDashboard, istDateKey } from "@/lib/queryDeskStats";

describe("username sign-in", () => {
  it("signs in case-insensitively, like the original app", () => {
    expect(usernameToLoginEmail("Priya")).toBe(usernameToLoginEmail("priya"));
  });

  it("gives different usernames different logins", () => {
    expect(usernameToLoginEmail("priya")).not.toBe(usernameToLoginEmail("priya2"));
    expect(usernameToLoginEmail("Priya S")).not.toBe(usernameToLoginEmail("priyas"));
  });

  it("rejects an empty username", () => {
    expect(validateUsername("   ")).not.toBeNull();
  });
});

describe("team size limit", () => {
  it("allows up to 15 team members", () => {
    expect(MAX_TEAM_MEMBERS).toBe(15);
    expect(canAddTeamMember(14)).toBe(true);
    expect(canAddTeamMember(15)).toBe(false);
  });
});

describe("Queries dashboard", () => {
  it("counts a doubt as replied only when someone else answers it", () => {
    const stats = buildDashboard(
      [
        { id: "d1", author_username: "asha", reply_to: null },
        { id: "r1", author_username: "admin", reply_to: "d1" },
        { id: "d2", author_username: "asha", reply_to: null },
        { id: "r2", author_username: "asha", reply_to: "d2" },
      ],
      ["asha", "ravi"],
      [],
      "2026-11-21",
    );
    expect(stats.totals).toEqual({ totalDoubts: 2, repliedDoubts: 1, pendingDoubts: 1, totalMessages: 4 });
    expect(stats.users.find((u) => u.username === "ravi")?.doubtsPosted).toBe(0);

    const withVerified = buildDashboard(
      [
        { id: "d1", author_username: "asha", reply_to: null },
        { id: "d2", author_username: "asha", reply_to: null },
      ],
      ["asha", "ravi"],
      [],
      "2026-11-21",
      ["d1"],
    );
    expect(withVerified.totals).toEqual({ totalDoubts: 2, repliedDoubts: 1, pendingDoubts: 1, totalMessages: 2 });
  });

  it("totals today's screenshots per person", () => {
    const stats = buildDashboard(
      [],
      [],
      [
        { upload_date: "2026-11-21", author_username: "asha" },
        { upload_date: "2026-11-21", author_username: "asha" },
        { upload_date: "2026-11-20", author_username: "ravi" },
      ],
      "2026-11-21",
    );
    expect(stats.screenshots.todayTotal).toBe(2);
    expect(stats.screenshots.grandTotal).toBe(3);
    expect(stats.screenshots.monthly.map((m) => [m.month, m.total])).toEqual([["2026-11", 3]]);
  });

  it("totals each person's screenshots for the month", () => {
    const stats = buildDashboard(
      [],
      [],
      [
        { upload_date: "2026-11-02", author_username: "asha" },
        { upload_date: "2026-11-21", author_username: "asha" },
        { upload_date: "2026-11-21", author_username: "ravi" },
        { upload_date: "2026-10-31", author_username: "ravi" },
      ],
      "2026-11-21",
    );
    const nov = stats.screenshots.monthly.find((m) => m.month === "2026-11");
    expect(nov?.users).toEqual([{ username: "asha", total: 2 }, { username: "ravi", total: 1 }]);
    expect(nov?.days).toEqual([{ date: "2026-11-21", total: 2 }, { date: "2026-11-02", total: 1 }]);
    expect(stats.screenshots.monthly.find((m) => m.month === "2026-10")?.total).toBe(1);
  });

  it("starts a new screenshot day at midnight India time", () => {
    expect(istDateKey(new Date("2026-11-21T18:29:00Z"))).toBe("2026-11-21");
    expect(istDateKey(new Date("2026-11-21T18:31:00Z"))).toBe("2026-11-22");
  });
});

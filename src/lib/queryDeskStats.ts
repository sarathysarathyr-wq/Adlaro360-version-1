export interface QueryDeskMemberStats {
  username: string;
  doubtsPosted: number;
  repliedDoubts: number;
  pendingDoubts: number;
  repliesSent: number;
}
export interface ScreenshotUserTotal {
  username: string;
  total: number;
}
export interface ScreenshotDayTotal {
  date: string;
  total: number;
  users: ScreenshotUserTotal[];
}
export interface ScreenshotMonthTotal {
  month: string;
  total: number;
  users: ScreenshotUserTotal[];
  days: { date: string; total: number }[];
}
export interface ScreenshotStats {
  todayTotal: number;
  todayByUser: ScreenshotUserTotal[];
  grandTotal: number;
  daily: ScreenshotDayTotal[];
  monthly: ScreenshotMonthTotal[];
}
export interface QueryDeskDashboard {
  totals: { totalDoubts: number; repliedDoubts: number; pendingDoubts: number; totalMessages: number };
  users: QueryDeskMemberStats[];
  screenshots: ScreenshotStats;
}

export interface StatsMessageRow {
  id: string;
  author_username: string;
  reply_to: string | null;
}
export interface ScreenshotLogRow {
  upload_date: string;
  author_username: string;
}

/**
 * A doubt (top-level message) counts as replied once someone other than its author answers it.
 * Team members (non-admins) always appear, plus anyone who has posted.
 */
export function buildDashboard(
  rows: StatsMessageRow[],
  teamMemberUsernames: string[],
  screenshotLogs: ScreenshotLogRow[],
  today: string = istDateKey(),
  verifiedDoubtIds: Iterable<string> = [],
): QueryDeskDashboard {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const repliedDoubtIds = new Set<string>();
  const repliesSent = new Map<string, number>();

  const resolveRoot = (startId: string) => {
    let current = byId.get(startId);
    const seen = new Set<string>();
    while (current?.reply_to && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.reply_to);
    }
    return current;
  };

  for (const row of rows) {
    if (!row.reply_to) continue;
    repliesSent.set(row.author_username, (repliesSent.get(row.author_username) ?? 0) + 1);
    const doubt = resolveRoot(row.reply_to);
    if (doubt && doubt.author_username.trim().toLowerCase() !== row.author_username.trim().toLowerCase()) {
      repliedDoubtIds.add(doubt.id);
    }
  }

  for (const id of verifiedDoubtIds) {
    const doubt = resolveRoot(id);
    if (doubt) repliedDoubtIds.add(doubt.id);
  }

  const doubts = rows.filter((r) => !r.reply_to);
  const repliedDoubts = doubts.filter((d) => repliedDoubtIds.has(d.id)).length;

  const names = new Set<string>(teamMemberUsernames);
  rows.forEach((r) => names.add(r.author_username));

  const users: QueryDeskMemberStats[] = Array.from(names).map((username) => {
    const posted = doubts.filter((d) => d.author_username === username);
    const replied = posted.filter((d) => repliedDoubtIds.has(d.id)).length;
    return {
      username,
      doubtsPosted: posted.length,
      repliedDoubts: replied,
      pendingDoubts: posted.length - replied,
      repliesSent: repliesSent.get(username) ?? 0,
    };
  });

  return {
    totals: {
      totalDoubts: doubts.length,
      repliedDoubts,
      pendingDoubts: doubts.length - repliedDoubts,
      totalMessages: rows.length,
    },
    users,
    screenshots: buildScreenshotStats(screenshotLogs, today),
  };
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Screenshot days follow India time (IST, UTC+5:30), matching how the database stamps them. */
export function istDateKey(at: Date = new Date()): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function buildScreenshotStats(logs: ScreenshotLogRow[], today: string): ScreenshotStats {
  const dayUserMap = new Map<string, Map<string, number>>();
  const monthMap = new Map<string, number>();

  for (const log of logs) {
    let userMap = dayUserMap.get(log.upload_date);
    if (!userMap) {
      userMap = new Map();
      dayUserMap.set(log.upload_date, userMap);
    }
    userMap.set(log.author_username, (userMap.get(log.author_username) ?? 0) + 1);
    const monthKey = log.upload_date.slice(0, 7);
    monthMap.set(monthKey, (monthMap.get(monthKey) ?? 0) + 1);
  }

  const sortUsers = (m: Map<string, number>) =>
    [...m.entries()].map(([username, total]) => ({ username, total })).sort((a, b) => b.total - a.total);

  const todayUserMap = dayUserMap.get(today);
  const todayByUser = todayUserMap ? sortUsers(todayUserMap) : [];

  const daily = [...dayUserMap.entries()]
    .map(([date, userMap]) => ({
      date,
      total: [...userMap.values()].reduce((a, b) => a + b, 0),
      users: sortUsers(userMap),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));

  const monthly = [...monthMap.entries()]
    .map(([month, total]) => {
      const monthDays = daily.filter((d) => d.date.startsWith(month));
      const userTotals = new Map<string, number>();
      for (const d of monthDays) for (const u of d.users) userTotals.set(u.username, (userTotals.get(u.username) ?? 0) + u.total);
      return {
        month,
        total,
        users: sortUsers(userTotals),
        days: monthDays.map((d) => ({ date: d.date, total: d.total })),
      };
    })
    .sort((a, b) => b.month.localeCompare(a.month));

  return {
    todayTotal: todayByUser.reduce((a, b) => a + b.total, 0),
    todayByUser,
    grandTotal: logs.length,
    daily,
    monthly,
  };
}

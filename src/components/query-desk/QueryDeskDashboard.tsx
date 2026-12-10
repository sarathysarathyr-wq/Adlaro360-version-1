import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { ScreenshotTracking } from "@/components/query-desk/ScreenshotTracking";
import { fetchQueryDeskDashboard, type QueryDeskDashboard } from "@/lib/queryDesk";


const REFRESH_INTERVAL_MS = 15000;

export default function QueryDeskDashboardPage() {
  const [stats, setStats] = useState<QueryDeskDashboard | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      setStats(await fetchQueryDeskDashboard());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The dashboard could not be loaded.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return (
    <div className="qd-dashboard">
      <div className="page-head">
        <div>
          <h1>Chat activity</h1>
          <p>Doubts raised in Queries chat. A doubt counts as replied once a teammate other than its author responds.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm qd-refresh" onClick={() => void refresh()} disabled={refreshing}>
          {refreshing ? <Loader2 size={14} className="qd-spin" /> : <RefreshCw size={14} />}
          Refresh
        </button>
      </div>

      {error && <div className="error-box" role="alert">{error}</div>}

      {!stats && !error && <div className="qd-empty">Loading dashboard…</div>}

      {stats && (
        <>
          <div className="stat-row">
            <div className="stat-card">
              <div className="num">{stats.totals.totalDoubts}</div>
              <div className="lbl">Total doubts</div>
            </div>
            <div className="stat-card">
              <div className="num qd-good">{stats.totals.repliedDoubts}</div>
              <div className="lbl">Replied doubts</div>
            </div>
            <div className="stat-card">
              <div className="num qd-warn">{stats.totals.pendingDoubts}</div>
              <div className="lbl">Pending doubts</div>
            </div>
            <div className="stat-card">
              <div className="num">{stats.totals.totalMessages}</div>
              <div className="lbl">Total messages</div>
            </div>
          </div>

          <div className="card">
            <h2 className="qd-card-title">Counts by user</h2>
            {stats.users.length === 0 ? (
              <div className="empty-state">No team members yet.</div>
            ) : (
              <div className="qd-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Doubts posted</th>
                      <th>Replied</th>
                      <th>Pending</th>
                      <th>Replies sent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.users.map((u) => (
                      <tr key={u.username}>
                        <td><strong>{u.username}</strong></td>
                        <td>{u.doubtsPosted}</td>
                        <td>{u.repliedDoubts}</td>
                        <td className={u.pendingDoubts > 0 ? "qd-warn" : ""}>{u.pendingDoubts}</td>
                        <td>{u.repliesSent}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <ScreenshotTracking stats={stats.screenshots} onChanged={() => void refresh()} />
        </>
      )}
    </div>
  );
}

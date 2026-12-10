import { useEffect, useMemo, useState } from "react";
import { Camera, ExternalLink, Loader2, Trash2 } from "lucide-react";
import {
  deleteScreenshotRecords,
  fetchScreenshotImageUrl,
  fetchScreenshotRecords,
  type ScreenshotRecord,
  type ScreenshotStats,
} from "@/lib/queryDesk";
import { istDateKey } from "@/lib/queryDeskStats";
import ScreenshotPreview from "@/components/query-desk/ScreenshotPreview";
import { ConfirmDeleteModal } from "@/components/matchqa/ConfirmDeleteModal";

function formatDay(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
function formatMonth(month: string): string {
  const [y, m] = month.split("-");
  return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString([], {
    month: "long",
    year: "numeric",
  });
}

function ScreenshotThumb({ record }: { record: ScreenshotRecord }) {
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetchScreenshotImageUrl(record.path).then((u) => {
      if (cancelled) return;
      if (u) setUrl(u);
      else setMissing(true);
    });
    return () => {
      cancelled = true;
    };
  }, [record.path]);
  return (
    <div className="qd-shot">
      <div className="qd-shot-img">
        {url ? (
          <button
            type="button"
            className="qd-shot-thumb-btn"
            onClick={() => setPreview(true)}
            aria-label={`View ${record.name} full screen`}
          >
            <img src={url} alt={`Screenshot from ${record.author}`} loading="lazy" />
          </button>
        ) : missing ? (
          <span>File removed</span>
        ) : (
          <Loader2 size={16} className="qd-spin" />
        )}
      </div>
      <div className="qd-shot-meta">
        <strong>{record.author}</strong>
        <span>
          {new Date(record.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            title="Open full size"
            aria-label="Open full size"
          >
            <ExternalLink size={12} />
          </a>
        )}
      </div>
      {preview && url && (
        <ScreenshotPreview url={url} name={record.name} onClose={() => setPreview(false)} />
      )}
    </div>
  );
}

export function ScreenshotTracking({
  stats,
  onChanged,
}: {
  stats: ScreenshotStats;
  onChanged: () => void;
}) {
  const today = istDateKey();
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [records, setRecords] = useState<ScreenshotRecord[] | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [reload, setReload] = useState(0);

  const day = stats.daily.find((d) => d.date === date);
  const monthStats = stats.monthly.find((m) => m.month === month);
  const dayTotal = day?.total ?? 0;

  useEffect(() => {
    let cancelled = false;
    setRecords(null);
    setError("");
    fetchScreenshotRecords(date)
      .then((r) => {
        if (!cancelled) setRecords(r);
      })
      .catch((e) => {
        if (!cancelled)
          setError(e instanceof Error ? e.message : "Screenshots could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [date, reload, dayTotal]);

  const handleConfirmDelete = async () => {
    setDeleting(true);
    setError("");
    try {
      await deleteScreenshotRecords(date);
      setConfirmDeleteOpen(false);
      setReload((n) => n + 1);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Records could not be deleted.");
      setConfirmDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const recentDays = useMemo(() => stats.daily.slice(0, 14), [stats.daily]);

  return (
    <div style={{ marginTop: 28 }}>
      <div className="page-head" style={{ marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: 18, display: "flex", alignItems: "center", gap: 8 }}>
            <Camera size={20} /> Screenshot tracking
          </h1>
          <p>
            Only successfully uploaded images count. Days follow India time. Records stay until an
            admin deletes them.
          </p>
        </div>
      </div>

      <div className="stat-row">
        <div className="stat-card">
          <div className="num" style={{ color: "var(--accent)" }}>
            {stats.todayTotal}
          </div>
          <div className="lbl">Screenshots today</div>
        </div>
        <div className="stat-card">
          <div className="num">
            {stats.monthly.find((m) => m.month === today.slice(0, 7))?.total ?? 0}
          </div>
          <div className="lbl">This month</div>
        </div>
        <div className="stat-card">
          <div className="num">{stats.grandTotal}</div>
          <div className="lbl">All time</div>
        </div>
        <div className="stat-card">
          <div className="num">{stats.daily.length}</div>
          <div className="lbl">Days with uploads</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="qd-track-head">
          <h2 className="qd-card-title" style={{ margin: 0 }}>
            Daily count by user
          </h2>
          <label className="qd-track-picker">
            Date
            <input
              type="date"
              value={date}
              max={today}
              onChange={(e) => e.target.value && setDate(e.target.value)}
            />
          </label>
          {date !== today && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDate(today)}>
              Today
            </button>
          )}
          {dayTotal > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm qd-danger-text"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deleting}
              style={{ marginLeft: "auto" }}
            >
              {deleting ? <Loader2 size={13} className="qd-spin" /> : <Trash2 size={13} />} Delete
              this day's records
            </button>
          )}
        </div>
        <p className="muted" style={{ fontSize: 13, margin: "8px 0 12px" }}>
          {formatDay(date)}: <strong>{dayTotal}</strong>{" "}
          {dayTotal === 1 ? "screenshot" : "screenshots"}
        </p>
        {!day ? (
          <div className="empty-state">No screenshots uploaded on this day.</div>
        ) : (
          <div className="qd-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Screenshots</th>
                </tr>
              </thead>
              <tbody>
                {day.users.map((u) => (
                  <tr key={u.username}>
                    <td>
                      <strong>{u.username}</strong>
                    </td>
                    <td>{u.total}</td>
                  </tr>
                ))}
                <tr>
                  <td className="muted">Total</td>
                  <td>
                    <strong>{day.total}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {error && (
          <div className="error-box" role="alert" style={{ marginTop: 12 }}>
            {error}
          </div>
        )}
        {records && records.length > 0 && (
          <>
            <h3 className="qd-track-sub">Screenshots uploaded</h3>
            <div className="qd-shot-grid">
              {records.map((r) => (
                <ScreenshotThumb key={r.id} record={r} />
              ))}
            </div>
          </>
        )}
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="qd-track-head">
          <h2 className="qd-card-title" style={{ margin: 0 }}>
            Monthly statistics
          </h2>
          <label className="qd-track-picker">
            Month
            <input
              type="month"
              value={month}
              max={today.slice(0, 7)}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
            />
          </label>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: "8px 0 12px" }}>
          {formatMonth(month)}: <strong>{monthStats?.total ?? 0}</strong> screenshots across{" "}
          {monthStats?.days.length ?? 0} days
        </p>
        {!monthStats ? (
          <div className="empty-state">No screenshots uploaded this month.</div>
        ) : (
          <div className="grid-2">
            <div className="qd-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Month total</th>
                  </tr>
                </thead>
                <tbody>
                  {monthStats.users.map((u) => (
                    <tr key={u.username}>
                      <td>
                        <strong>{u.username}</strong>
                      </td>
                      <td>{u.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="qd-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {monthStats.days.map((d) => (
                    <tr key={d.date}>
                      <td>
                        <button
                          type="button"
                          className="qd-link-btn"
                          onClick={() => setDate(d.date)}
                        >
                          {formatDay(d.date)}
                        </button>
                      </td>
                      <td>{d.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="qd-card-title">Recent days</h2>
        {recentDays.length === 0 ? (
          <div className="empty-state">No screenshots uploaded yet.</div>
        ) : (
          <div className="qd-screenshot-grid">
            {recentDays.map((d) => (
              <button
                type="button"
                key={d.date}
                className="qd-screenshot-day-card qd-day-btn"
                onClick={() => setDate(d.date)}
              >
                <div className="qd-screenshot-day-date">{formatDay(d.date)}</div>
                <div className="qd-screenshot-day-total">{d.total}</div>
                {d.users.map((u) => (
                  <div key={u.username} className="qd-screenshot-user-row">
                    <span className="qd-screenshot-user-name">{u.username}</span>
                    <span className="qd-screenshot-user-count">{u.total}</span>
                  </div>
                ))}
              </button>
            ))}
          </div>
        )}
      </div>

      <ConfirmDeleteModal
        open={confirmDeleteOpen}
        title="Delete screenshot records?"
        description={`Delete all ${dayTotal} screenshot records for ${formatDay(date)}? Counts for this day will be removed, and a recovery snapshot will be saved. Chat messages are not affected.`}
        confirmLabel="Delete records"
        busy={deleting}
        onCancel={() => {
          if (!deleting) setConfirmDeleteOpen(false);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}

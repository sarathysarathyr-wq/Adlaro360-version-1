import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { MonthlyComputedStats, UserMonthlyComputed } from "@/lib/monthly-summary-rules";

const TOOLTIP_STYLE = {
  backgroundColor: "var(--panel)",
  border: "1px solid var(--border)",
  borderRadius: "10px",
  color: "var(--text)",
  fontSize: "12.5px",
  boxShadow: "var(--shadow-toast)",
};

function formatChartPct1(val: unknown): string {
  const num = Number(val);
  if (!Number.isFinite(num)) return "";
  return `${(Math.round(num * 10) / 10).toFixed(1)}%`;
}

function formatChartPct2(val: unknown): string {
  const num = Math.round(Number(val) * 100) / 100;
  if (!Number.isFinite(num)) return "";
  return Math.abs(num * 10 - Math.round(num * 10)) > 1e-6
    ? `${num.toFixed(2)}%`
    : `${num.toFixed(1)}%`;
}

function percentDomainMax(values: ReadonlyArray<number | null | undefined>): number {
  const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const maxVal = nums.length > 0 ? Math.max(...nums) : 100;
  return maxVal > 100 ? Math.ceil(maxVal / 10) * 10 : 100;
}

function shortenLabel(name: string, maxLen = 14): string {
  const trimmed = name.trim();
  if (trimmed.length <= maxLen) return trimmed;
  const parts = trimmed.split(/\s+/);
  if (parts.length >= 2 && (parts[0]?.length ?? 0) + 3 <= maxLen) {
    return `${parts[0]} ${parts[1]!.charAt(0)}.`;
  }
  return `${trimmed.slice(0, maxLen - 1)}…`;
}

export function OverallProductionChart({ stats }: { stats: MonthlyComputedStats }) {
  if (stats.completionPercentage === null && stats.overallProductionMinusPercentage === null) {
    return (
      <div className="ms-chart-empty">
        Connect a Google Sheet or enter production metrics to render the team production chart.
      </div>
    );
  }

  const prod = stats.completionPercentage ?? 0;
  const minus = stats.overallProductionMinusPercentage ?? 0;
  const data = [
    { metric: "Production %", percentage: prod, fill: "url(#msProdBlueGrad)" },
    { metric: "Minus / Deficit %", percentage: minus, fill: "url(#msProdRoseGrad)" },
  ];
  const yMax = percentDomainMax([prod, minus, 100]);
  const achievedShare = Math.min(100, Math.max(0, prod));
  const deficitShare = Math.min(100 - achievedShare, Math.max(0, minus));

  return (
    <div className="ms-chart-panel">
      <div className="ms-split-meter" aria-hidden="true">
        <div className="ms-split-segment ms-split-prod" style={{ width: `${achievedShare}%` }} />
        {deficitShare > 0 && (
          <div
            className="ms-split-segment ms-split-prod-minus"
            style={{ width: `${deficitShare}%` }}
          />
        )}
      </div>

      <div className="ms-chart-box" aria-label="Overall team production chart">
        <ResponsiveContainer width="100%" height={224} minWidth={200}>
          <BarChart data={data} margin={{ top: 22, right: 14, left: 0, bottom: 2 }}>
            <defs>
              <linearGradient id="msProdBlueGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#60A5FA" />
                <stop offset="100%" stopColor="#3B82F6" />
              </linearGradient>
              <linearGradient id="msProdRoseGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FB7185" />
                <stop offset="100%" stopColor="#E11D48" />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--border-soft)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="metric"
              stroke="var(--text-faint)"
              tick={{ fill: "var(--text-dim)", fontSize: 12 }}
              tickLine={false}
            />
            <YAxis
              domain={[0, yMax]}
              unit="%"
              stroke="var(--text-faint)"
              tick={{ fill: "var(--text-dim)", fontSize: 11 }}
              tickLine={false}
              width={46}
            />
            <ReferenceLine y={100} stroke="#6366F1" strokeDasharray="4 4" strokeOpacity={0.55} />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              cursor={{ fill: "rgba(91, 140, 255, 0.08)" }}
              formatter={(val: unknown) => [formatChartPct1(val), "Team Production"]}
            />
            <Bar dataKey="percentage" name="Percentage" radius={[8, 8, 0, 0]} maxBarSize={74}>
              {data.map((entry) => (
                <Cell key={entry.metric} fill={entry.fill} />
              ))}
              <LabelList
                dataKey="percentage"
                position="top"
                formatter={formatChartPct1}
                style={{ fill: "var(--text)", fontSize: 11.5, fontWeight: 600 }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function buildOverallQualityChartData(stats: MonthlyComputedStats) {
  const quality = stats.overallQualityPercentage ?? 0;
  const minus = stats.overallQualityMinusPercentage ?? 0;
  return [
    { metric: "Overall Quality %", percentage: quality, fill: "#38C793" },
    { metric: "Quality Minus %", percentage: minus, fill: "#F0637A" },
  ];
}

export function OverallQualityChart({ stats }: { stats: MonthlyComputedStats }) {
  if (stats.overallQualityPercentage === null && stats.overallQualityMinusPercentage === null) {
    return (
      <div className="ms-chart-empty">
        Connect a Google Sheet or enter QC metrics to render the overall quality chart.
      </div>
    );
  }

  const data = buildOverallQualityChartData(stats);
  const quality = stats.overallQualityPercentage ?? 0;
  const minus = stats.overallQualityMinusPercentage ?? 0;
  const qualityShare = Math.min(100, Math.max(0, quality));
  const deficitShare = Math.min(100 - qualityShare, Math.max(0, minus));

  return (
    <div className="ms-chart-panel">
      <div className="ms-split-meter" aria-hidden="true">
        <div className="ms-split-segment ms-split-qual" style={{ width: `${qualityShare}%` }} />
        {deficitShare > 0 && (
          <div
            className="ms-split-segment ms-split-qual-minus"
            style={{ width: `${deficitShare}%` }}
          />
        )}
      </div>

      <div className="ms-chart-box" aria-label="Overall team quality chart">
        <ResponsiveContainer width="100%" height={224} minWidth={200}>
          <BarChart data={data} margin={{ top: 22, right: 14, left: 0, bottom: 2 }}>
            <defs>
              <linearGradient id="msQualEmeraldGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#34D399" />
                <stop offset="100%" stopColor="#0D9488" />
              </linearGradient>
              <linearGradient id="msQualAmberGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FBBF24" />
                <stop offset="100%" stopColor="#EA580C" />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--border-soft)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="metric"
              stroke="var(--text-faint)"
              tick={{ fill: "var(--text-dim)", fontSize: 12 }}
              tickLine={false}
            />
            <YAxis
              domain={[0, 100]}
              unit="%"
              stroke="var(--text-faint)"
              tick={{ fill: "var(--text-dim)", fontSize: 11 }}
              tickLine={false}
              width={46}
            />
            <ReferenceLine y={100} stroke="#10B981" strokeDasharray="4 4" strokeOpacity={0.55} />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              cursor={{ fill: "rgba(16, 185, 129, 0.08)" }}
              formatter={(val: unknown) => [formatChartPct2(val), "Team Quality"]}
            />
            <Bar dataKey="percentage" name="Percentage" radius={[8, 8, 0, 0]} maxBarSize={74}>
              {data.map((entry, index) => (
                <Cell
                  key={entry.metric}
                  fill={index === 0 ? "url(#msQualEmeraldGrad)" : "url(#msQualAmberGrad)"}
                />
              ))}
              <LabelList
                dataKey="percentage"
                position="top"
                formatter={formatChartPct2}
                style={{ fill: "var(--text)", fontSize: 11.5, fontWeight: 600 }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

type IndividualChartMode = "comparison" | "ranking";

function productivityBarColor(standing: UserMonthlyComputed["productivityStanding"]): string {
  if (standing === "highest") return "url(#msIndivHighestGrad)";
  if (standing === "lowest") return "url(#msIndivLowestGrad)";
  return "url(#msIndivProdIndigoGrad)";
}

function qualityBarColor(standing: UserMonthlyComputed["qualityStanding"]): string {
  if (standing === "highest") return "url(#msIndivQualBestGrad)";
  if (standing === "lowest") return "url(#msIndivLowestGrad)";
  return "url(#msIndivQualVioletGrad)";
}

export function IndividualProductivityChart({
  rows,
}: {
  rows: ReadonlyArray<UserMonthlyComputed>;
}) {
  const [mode, setMode] = useState<IndividualChartMode>("comparison");

  const charted = rows.filter((u) => u.completionPercentage !== null || u.minusPercentage !== null);
  if (charted.length === 0) {
    return (
      <div className="ms-chart-empty">
        No employee productivity data recorded for this month yet.
      </div>
    );
  }

  const data = charted.map((u, idx) => ({
    name: u.displayName,
    shortName: shortenLabel(u.displayName, 12),
    rankLabel: `#${idx + 1} ${shortenLabel(u.displayName, 14)}`,
    "Productivity %": u.completionPercentage ?? 0,
    "Minus %": u.minusPercentage ?? 0,
    standing: u.productivityStanding,
  }));
  const yMax = percentDomainMax(data.flatMap((d) => [d["Productivity %"], d["Minus %"]]));
  const rankHeight = Math.max(220, Math.min(360, data.length * 32 + 44));

  return (
    <div className="ms-chart-panel">
      <div className="ms-chart-head-bar">
        <span className="ms-chart-sub-label">
          {mode === "comparison"
            ? "Productivity vs. deficit comparison (95% target)"
            : "Employee ranking from highest to lowest"}
        </span>
        <div className="ms-chart-mode-group" role="group" aria-label="Productivity chart view">
          <button
            type="button"
            className={`ms-chart-mode-btn ${mode === "comparison" ? "active" : ""}`}
            onClick={() => setMode("comparison")}
          >
            Comparison
          </button>
          <button
            type="button"
            className={`ms-chart-mode-btn ${mode === "ranking" ? "active" : ""}`}
            onClick={() => setMode("ranking")}
          >
            Ranking
          </button>
        </div>
      </div>

      <div className="ms-chart-box" aria-label="Individual productivity comparison chart">
        {mode === "comparison" ? (
          <ResponsiveContainer width="100%" height={248} minWidth={200}>
            <BarChart data={data} margin={{ top: 14, right: 12, left: 0, bottom: 4 }}>
              <defs>
                <linearGradient id="msIndivHighestGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#34D399" />
                  <stop offset="100%" stopColor="#10B981" />
                </linearGradient>
                <linearGradient id="msIndivLowestGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FB7185" />
                  <stop offset="100%" stopColor="#E11D48" />
                </linearGradient>
                <linearGradient id="msIndivProdIndigoGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#60A5FA" />
                  <stop offset="100%" stopColor="#6366F1" />
                </linearGradient>
                <linearGradient id="msIndivMinusAmberGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FBBF24" />
                  <stop offset="100%" stopColor="#D97706" />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--border-soft)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="shortName"
                stroke="var(--text-faint)"
                tick={{ fill: "var(--text-dim)", fontSize: 11 }}
                tickLine={false}
                interval={0}
                angle={data.length > 5 ? -20 : 0}
                textAnchor={data.length > 5 ? "end" : "middle"}
                height={data.length > 5 ? 44 : 28}
              />
              <YAxis
                domain={[0, yMax]}
                unit="%"
                stroke="var(--text-faint)"
                tick={{ fill: "var(--text-dim)", fontSize: 11 }}
                tickLine={false}
                width={44}
              />
              <ReferenceLine y={95} stroke="#38BDF8" strokeDasharray="4 4" strokeOpacity={0.7} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                cursor={{ fill: "rgba(99, 102, 241, 0.08)" }}
                labelFormatter={(_label, payload) => String(payload?.[0]?.payload?.name ?? _label)}
                formatter={(val: unknown, name: unknown) => [formatChartPct1(val), String(name)]}
              />
              <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "4px" }} />
              <Bar dataKey="Productivity %" radius={[6, 6, 0, 0]} maxBarSize={36}>
                {data.map((entry) => (
                  <Cell key={entry.name} fill={productivityBarColor(entry.standing)} />
                ))}
              </Bar>
              <Bar
                dataKey="Minus %"
                fill="url(#msIndivMinusAmberGrad)"
                radius={[6, 6, 0, 0]}
                maxBarSize={26}
              />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height={rankHeight} minWidth={200}>
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 6, right: 44, left: 4, bottom: 6 }}
            >
              <defs>
                <linearGradient id="msIndivHighestGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#10B981" />
                  <stop offset="100%" stopColor="#34D399" />
                </linearGradient>
                <linearGradient id="msIndivLowestGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#E11D48" />
                  <stop offset="100%" stopColor="#FB7185" />
                </linearGradient>
                <linearGradient id="msIndivProdIndigoGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#6366F1" />
                  <stop offset="100%" stopColor="#60A5FA" />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--border-soft)" strokeDasharray="3 3" horizontal={false} />
              <XAxis
                type="number"
                domain={[0, yMax]}
                unit="%"
                stroke="var(--text-faint)"
                tick={{ fill: "var(--text-dim)", fontSize: 11 }}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="rankLabel"
                width={118}
                stroke="var(--text-faint)"
                tick={{ fill: "var(--text-dim)", fontSize: 11.5 }}
                tickLine={false}
              />
              <ReferenceLine x={95} stroke="#38BDF8" strokeDasharray="4 4" strokeOpacity={0.7} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(_label, payload) => String(payload?.[0]?.payload?.name ?? _label)}
                formatter={(val: unknown) => [formatChartPct1(val), "Productivity"]}
              />
              <Bar dataKey="Productivity %" radius={[0, 6, 6, 0]} maxBarSize={22}>
                {data.map((entry) => (
                  <Cell key={entry.name} fill={productivityBarColor(entry.standing)} />
                ))}
                <LabelList
                  dataKey="Productivity %"
                  position="right"
                  formatter={formatChartPct1}
                  style={{ fill: "var(--text)", fontSize: 11, fontWeight: 600 }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

export function IndividualQualityChart({ rows }: { rows: ReadonlyArray<UserMonthlyComputed> }) {
  const [mode, setMode] = useState<IndividualChartMode>("comparison");

  const charted = rows.filter((u) => u.qualityPercentage !== null);
  if (charted.length === 0) {
    return (
      <div className="ms-chart-empty">
        No employee overall quality data recorded for this month yet.
      </div>
    );
  }

  const data = charted.map((u, idx) => ({
    name: u.displayName,
    shortName: shortenLabel(u.displayName, 12),
    rankLabel: `#${idx + 1} ${shortenLabel(u.displayName, 14)}`,
    "Overall Quality %": u.qualityPercentage ?? 0,
    "Deficit (98% Min)": u.qualityMinusPercentage ?? 0,
    standing: u.qualityStanding,
  }));
  const rankHeight = Math.max(220, Math.min(360, data.length * 32 + 44));

  return (
    <div className="ms-chart-panel">
      <div className="ms-chart-head-bar">
        <span className="ms-chart-sub-label">
          {mode === "comparison"
            ? "Overall quality vs. 98% minimum criterion"
            : "Quality ranking from highest to lowest"}
        </span>
        <div className="ms-chart-mode-group" role="group" aria-label="Quality chart view">
          <button
            type="button"
            className={`ms-chart-mode-btn ${mode === "comparison" ? "active" : ""}`}
            onClick={() => setMode("comparison")}
          >
            Comparison
          </button>
          <button
            type="button"
            className={`ms-chart-mode-btn ${mode === "ranking" ? "active" : ""}`}
            onClick={() => setMode("ranking")}
          >
            Ranking
          </button>
        </div>
      </div>

      <div className="ms-chart-box" aria-label="Individual quality comparison chart">
        {mode === "comparison" ? (
          <ResponsiveContainer width="100%" height={248} minWidth={200}>
            <BarChart data={data} margin={{ top: 14, right: 12, left: 0, bottom: 4 }}>
              <defs>
                <linearGradient id="msIndivQualBestGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2DD4BF" />
                  <stop offset="100%" stopColor="#0D9488" />
                </linearGradient>
                <linearGradient id="msIndivQualVioletGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#A78BFA" />
                  <stop offset="100%" stopColor="#7C3AED" />
                </linearGradient>
                <linearGradient id="msIndivQualDeficitGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FB923C" />
                  <stop offset="100%" stopColor="#EA580C" />
                </linearGradient>
                <linearGradient id="msIndivLowestGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FB7185" />
                  <stop offset="100%" stopColor="#E11D48" />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--border-soft)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="shortName"
                stroke="var(--text-faint)"
                tick={{ fill: "var(--text-dim)", fontSize: 11 }}
                tickLine={false}
                interval={0}
                angle={data.length > 5 ? -20 : 0}
                textAnchor={data.length > 5 ? "end" : "middle"}
                height={data.length > 5 ? 44 : 28}
              />
              <YAxis
                domain={[0, 100]}
                unit="%"
                stroke="var(--text-faint)"
                tick={{ fill: "var(--text-dim)", fontSize: 11 }}
                tickLine={false}
                width={44}
              />
              <ReferenceLine y={98} stroke="#2DD4BF" strokeDasharray="4 4" strokeOpacity={0.75} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                cursor={{ fill: "rgba(139, 92, 246, 0.08)" }}
                labelFormatter={(_label, payload) => String(payload?.[0]?.payload?.name ?? _label)}
                formatter={(val: unknown, name: unknown) => [formatChartPct2(val), String(name)]}
              />
              <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "4px" }} />
              <Bar dataKey="Overall Quality %" radius={[6, 6, 0, 0]} maxBarSize={36}>
                {data.map((entry) => (
                  <Cell key={entry.name} fill={qualityBarColor(entry.standing)} />
                ))}
              </Bar>
              <Bar
                dataKey="Deficit (98% Min)"
                fill="url(#msIndivQualDeficitGrad)"
                radius={[6, 6, 0, 0]}
                maxBarSize={24}
              />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height={rankHeight} minWidth={200}>
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 6, right: 48, left: 4, bottom: 6 }}
            >
              <defs>
                <linearGradient id="msIndivQualBestGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#0D9488" />
                  <stop offset="100%" stopColor="#2DD4BF" />
                </linearGradient>
                <linearGradient id="msIndivQualVioletGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#7C3AED" />
                  <stop offset="100%" stopColor="#A78BFA" />
                </linearGradient>
                <linearGradient id="msIndivLowestGrad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#E11D48" />
                  <stop offset="100%" stopColor="#FB7185" />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--border-soft)" strokeDasharray="3 3" horizontal={false} />
              <XAxis
                type="number"
                domain={[80, 100]}
                unit="%"
                stroke="var(--text-faint)"
                tick={{ fill: "var(--text-dim)", fontSize: 11 }}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="rankLabel"
                width={118}
                stroke="var(--text-faint)"
                tick={{ fill: "var(--text-dim)", fontSize: 11.5 }}
                tickLine={false}
              />
              <ReferenceLine x={98} stroke="#2DD4BF" strokeDasharray="4 4" strokeOpacity={0.75} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(_label, payload) => String(payload?.[0]?.payload?.name ?? _label)}
                formatter={(val: unknown) => [formatChartPct2(val), "Overall Quality"]}
              />
              <Bar dataKey="Overall Quality %" radius={[0, 6, 6, 0]} maxBarSize={22}>
                {data.map((entry) => (
                  <Cell key={entry.name} fill={qualityBarColor(entry.standing)} />
                ))}
                <LabelList
                  dataKey="Overall Quality %"
                  position="right"
                  formatter={formatChartPct2}
                  style={{ fill: "var(--text)", fontSize: 11, fontWeight: 600 }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

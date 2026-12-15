import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Api, Bucket, Link, Stats } from "../api";

const RANGES = [7, 30, 90];

export default function StatsPanel({ api, link, demo = false }: { api: Api; link: Link; demo?: boolean }) {
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStats(null);
    setError(null);
    api
      .stats(link.code, days)
      .then((s) => !cancelled && setStats(s))
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [api, link.code, days]);

  const inRange = stats?.daily.reduce((sum, d) => sum + d.clicks, 0) ?? 0;

  return (
    <div className="card stats">
      <div className="stats-head">
        <div>
          <a className="code big-code" href={link.shortUrl} target="_blank" rel="noreferrer">
            /{link.code}
          </a>
          <p className="dest muted" title={link.url}>
            {link.url}
          </p>
        </div>
        <div className="seg" role="group" aria-label="Date range">
          {RANGES.map((d) => (
            <button key={d} className={d === days ? "on" : ""} onClick={() => setDays(d)}>
              {d}d
            </button>
          ))}
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      {!stats && !error && (
        <div className="crunching">
          <div className="spinner" />
          <p className="muted">Running Athena queries over the click logs…</p>
        </div>
      )}

      {stats && (
        <>
          <div className="kpis">
            <Kpi label={demo ? `Clicks in chart, last ${days}d (incl. sample)` : `Human clicks, last ${days}d`} value={inRange} />
            <Kpi label={demo ? "Real clicks recorded, all-time" : "All-time clicks (incl. bots)"} value={stats.totalClicks} />
            <Kpi label="Top source" text={stats.referrer[0]?.label ?? "None yet"} />
          </div>

          <div className="chart">
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={stats.daily} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis
                  dataKey="date"
                  tickFormatter={(d: string) => d.slice(5)}
                  tick={{ fontSize: 11, fill: "var(--muted)" }}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={16}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: "var(--hover)" }}
                  contentStyle={{ borderRadius: 8, border: "1px solid var(--line)", fontSize: 12 }}
                  labelFormatter={(d) => String(d)}
                />
                <Bar dataKey="clicks" fill="var(--ink)" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            <p className="note muted">Clicks appear about a minute after they happen (Firehose batches them).</p>
          </div>

          <div className="breakdowns">
            <Breakdown title="Source" rows={stats.referrer} />
            <Breakdown title="Device" rows={stats.device} />
            <Breakdown title="Browser" rows={stats.browser} />
            <Breakdown title="OS" rows={stats.os} />
          </div>
        </>
      )}
    </div>
  );
}

function Kpi({ label, value, text }: { label: string; value?: number; text?: string }) {
  return (
    <div className="kpi">
      <span className="kpi-value">{text ?? value?.toLocaleString()}</span>
      <span className="kpi-label">{label}</span>
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Bucket[] }) {
  const total = rows.reduce((s, r) => s + r.clicks, 0);
  return (
    <div className="breakdown">
      <h3>{title}</h3>
      {rows.length === 0 && <p className="muted small-text">No data yet</p>}
      {rows.slice(0, 5).map((r) => (
        <div className="bd-row" key={r.label}>
          <div className="bd-bar" style={{ width: `${total ? (r.clicks / total) * 100 : 0}%` }} />
          <span className="bd-label">{r.label}</span>
          <span className="bd-value">{r.clicks}</span>
        </div>
      ))}
    </div>
  );
}

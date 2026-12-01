import type { ResultSet } from "@aws-sdk/client-athena";

/** Quote a value as a SQL string literal for Athena's ExecutionParameters (' becomes ''). */
export const sqlString = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** YYYY-MM-DD in UTC, matching the dt=... folders Firehose writes. */
export function daysAgo(days: number, now = new Date()): string {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Athena returns the header as the first row and every value as a string. */
export function rowsToObjects(rs: ResultSet | undefined): Record<string, string | null>[] {
  const rows = rs?.Rows ?? [];
  if (rows.length === 0) return [];
  const header = (rows[0].Data ?? []).map((c) => c.VarCharValue ?? "");
  return rows.slice(1).map((r) =>
    Object.fromEntries(header.map((h, i) => [h, r.Data?.[i]?.VarCharValue ?? null])),
  );
}

export interface Breakdowns {
  device: { label: string; clicks: number }[];
  browser: { label: string; clicks: number }[];
  os: { label: string; clicks: number }[];
  referrer: { label: string; clicks: number }[];
  country: { label: string; clicks: number }[];
}

/** Turn rows of {dim, label, clicks} from the UNION ALL query into one sorted list per dimension. */
export function shapeBreakdowns(rows: Record<string, string | null>[]): Breakdowns {
  const out: Breakdowns = { device: [], browser: [], os: [], referrer: [], country: [] };
  for (const r of rows) {
    const dim = r.dim as keyof Breakdowns;
    if (!(dim in out)) continue;
    out[dim].push({ label: r.label ?? "unknown", clicks: Number(r.clicks ?? 0) });
  }
  for (const list of Object.values(out) as Breakdowns[keyof Breakdowns][]) {
    list.sort((a, b) => b.clicks - a.clicks);
  }
  return out;
}

/** Fill in days with no clicks so the chart has a continuous x-axis. */
export function fillDays(rows: Record<string, string | null>[], from: string, to: string) {
  const counts = new Map(rows.map((r) => [r.dt, Number(r.clicks ?? 0)]));
  const days: { date: string; clicks: number }[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    days.push({ date, clicks: counts.get(date) ?? 0 });
  }
  return days;
}

export const DAILY_SQL = `
SELECT dt, count(*) AS clicks
FROM clicks
WHERE code = ? AND dt >= ? AND status = 302 AND device <> 'bot'
GROUP BY dt`;

export const BREAKDOWN_SQL = `
WITH c AS (
  SELECT * FROM clicks
  WHERE code = ? AND dt >= ? AND status = 302 AND device <> 'bot'
)
SELECT 'device' AS dim, device AS label, count(*) AS clicks FROM c GROUP BY device
UNION ALL SELECT 'browser', browser, count(*) FROM c GROUP BY browser
UNION ALL SELECT 'os', os, count(*) FROM c GROUP BY os
UNION ALL SELECT 'referrer', coalesce(referrer, '(direct)'), count(*) FROM c GROUP BY coalesce(referrer, '(direct)')
UNION ALL SELECT 'country', coalesce(country, 'unknown'), count(*) FROM c GROUP BY coalesce(country, 'unknown')`;

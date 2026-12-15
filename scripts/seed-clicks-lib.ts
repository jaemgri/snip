import type { ClickEvent } from "../lambda/shared/clicks";

/** Small seeded random number generator, so the same seed always gives the same data. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Weighted<T> = [T, number][];

export function pick<T>(rand: () => number, options: Weighted<T>): T {
  const total = options.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [value, weight] of options) {
    r -= weight;
    if (r < 0) return value;
  }
  return options[options.length - 1][0];
}

const DEVICES: Weighted<{ device: ClickEvent["device"]; os: Weighted<string>; browser: Weighted<string> }> = [
  [
    {
      device: "mobile",
      os: [["iOS", 70], ["Android", 30]],
      browser: [["Instagram", 35], ["Safari", 35], ["Chrome", 25], ["LINE", 5]],
    },
    65,
  ],
  [
    {
      device: "desktop",
      os: [["macOS", 55], ["Windows", 40], ["Linux", 5]],
      browser: [["Chrome", 65], ["Safari", 20], ["Edge", 8], ["Firefox", 7]],
    },
    30,
  ],
  [{ device: "tablet", os: [["iOS", 100]], browser: [["Safari", 100]] }, 5],
];

const REFERRERS: Weighted<string | null> = [
  ["instagram.com", 38],
  [null, 25], // direct: typed, QR code or a messaging app
  ["linkedin.com", 14],
  ["github.com", 10],
  ["t.co", 7],
  ["google.com", 6],
];

const COUNTRIES: Weighted<string> = [
  ["JP", 45],
  ["AU", 20],
  ["US", 12],
  ["GB", 6],
  ["SG", 5],
  ["KR", 4],
  ["NZ", 3],
  ["CA", 3],
  ["DE", 2],
];

/** Hour of the day in Japan time: quiet overnight, busiest in the evening. */
const JST_HOURS: Weighted<number> = Array.from({ length: 24 }, (_, h): [number, number] => [
  h,
  h < 7 ? 1 : h < 12 ? 4 : h < 18 ? 6 : h < 23 ? 10 : 3,
]);

/**
 * How many clicks fall on each of the last `days` days (oldest first), totalling roughly `total`.
 * Weekends are a bit busier, and one day gets a spike, like a post going out.
 */
export function dailyCounts(rand: () => number, days: number, total: number, endDate: Date): number[] {
  const weights = Array.from({ length: days }, (_, i) => {
    const d = new Date(endDate);
    d.setUTCDate(d.getUTCDate() - (days - 1 - i));
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
    return (weekend ? 1.4 : 1) * (0.6 + rand() * 0.8);
  });
  const spike = Math.floor(days * 0.6 + rand() * days * 0.3);
  if (spike < days) weights[spike] *= 3.5;
  const sum = weights.reduce((s, w) => s + w, 0);
  return weights.map((w) => Math.round((w / sum) * total));
}

/** One day's worth of realistic-looking click events for `code`, as newline-delimited JSON rows. */
export function clicksForDay(rand: () => number, code: string, date: string, count: number): ClickEvent[] {
  const events: ClickEvent[] = [];
  for (let i = 0; i < count; i++) {
    const d = pick(rand, DEVICES);
    // Pick a JST hour, then convert to UTC, keeping the event on the same UTC date as its folder.
    const utcHour = (pick(rand, JST_HOURS) + 24 - 9) % 24;
    const ts = new Date(`${date}T00:00:00Z`);
    ts.setUTCHours(utcHour, Math.floor(rand() * 60), Math.floor(rand() * 60));
    events.push({
      code,
      ts: ts.toISOString(),
      status: 302,
      country: pick(rand, COUNTRIES),
      device: d.device,
      browser: pick(rand, d.browser),
      os: pick(rand, d.os),
      referrer: pick(rand, REFERRERS),
    });
  }
  return events.sort((a, b) => a.ts.localeCompare(b.ts));
}

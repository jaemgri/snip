import { describe, expect, it } from "vitest";
import { clicksForDay, dailyCounts, mulberry32 } from "../scripts/seed-clicks-lib";

describe("sample click seeding", () => {
  it("is repeatable for the same seed", () => {
    const a = clicksForDay(mulberry32(1), "demo", "2026-12-01", 50);
    const b = clicksForDay(mulberry32(1), "demo", "2026-12-01", 50);
    expect(a).toEqual(b);
  });

  it("spreads roughly the requested total across the days", () => {
    const counts = dailyCounts(mulberry32(7), 30, 600, new Date("2026-12-14T00:00:00Z"));
    expect(counts).toHaveLength(30);
    const sum = counts.reduce((s, c) => s + c, 0);
    expect(sum).toBeGreaterThan(580);
    expect(sum).toBeLessThan(620);
    expect(Math.max(...counts)).toBeGreaterThan(2 * (sum / 30)); // there's a spike day
  });

  it("keeps every event on its folder's date and looks like a real human click", () => {
    const events = clicksForDay(mulberry32(3), "demo", "2026-12-01", 300);
    for (const e of events) {
      expect(e.ts.startsWith("2026-12-01")).toBe(true);
      expect(e.status).toBe(302);
      expect(e.device).not.toBe("bot");
      expect(e.code).toBe("demo");
    }
    const mobile = events.filter((e) => e.device === "mobile").length / events.length;
    expect(mobile).toBeGreaterThan(0.5);
    expect(mobile).toBeLessThan(0.8);
  });
});

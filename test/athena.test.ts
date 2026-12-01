import { describe, expect, it } from "vitest";
import { daysAgo, fillDays, rowsToObjects, shapeBreakdowns, sqlString } from "../lambda/shared/athena";

describe("sqlString", () => {
  it("quotes values and escapes single quotes", () => {
    expect(sqlString("james")).toBe("'james'");
    expect(sqlString("a'; DROP TABLE clicks; --")).toBe("'a''; DROP TABLE clicks; --'");
  });
});

describe("daysAgo", () => {
  it("counts back in UTC days", () => {
    const now = new Date("2026-12-01T03:00:00Z");
    expect(daysAgo(0, now)).toBe("2026-12-01");
    expect(daysAgo(1, now)).toBe("2026-11-30");
    expect(daysAgo(30, now)).toBe("2026-11-01");
  });
});

describe("rowsToObjects", () => {
  it("uses the first row as the header", () => {
    const rs = {
      Rows: [
        { Data: [{ VarCharValue: "dt" }, { VarCharValue: "clicks" }] },
        { Data: [{ VarCharValue: "2026-11-30" }, { VarCharValue: "4" }] },
        { Data: [{ VarCharValue: "2026-12-01" }, {}] },
      ],
    };
    expect(rowsToObjects(rs)).toEqual([
      { dt: "2026-11-30", clicks: "4" },
      { dt: "2026-12-01", clicks: null },
    ]);
  });

  it("handles empty results", () => {
    expect(rowsToObjects(undefined)).toEqual([]);
    expect(rowsToObjects({ Rows: [] })).toEqual([]);
  });
});

describe("shapeBreakdowns", () => {
  it("groups by dimension and sorts by clicks", () => {
    const out = shapeBreakdowns([
      { dim: "device", label: "desktop", clicks: "2" },
      { dim: "device", label: "mobile", clicks: "7" },
      { dim: "referrer", label: "(direct)", clicks: "9" },
      { dim: "nonsense", label: "x", clicks: "1" },
    ]);
    expect(out.device).toEqual([
      { label: "mobile", clicks: 7 },
      { label: "desktop", clicks: 2 },
    ]);
    expect(out.referrer).toEqual([{ label: "(direct)", clicks: 9 }]);
    expect(out.browser).toEqual([]);
  });
});

describe("fillDays", () => {
  it("adds zero days so the chart has no gaps", () => {
    expect(fillDays([{ dt: "2026-11-29", clicks: "3" }], "2026-11-28", "2026-11-30")).toEqual([
      { date: "2026-11-28", clicks: 0 },
      { date: "2026-11-29", clicks: 3 },
      { date: "2026-11-30", clicks: 0 },
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { parseDemoCodes, TtlCache } from "../lambda/shared/demo";
import { parseDays } from "../lambda/shared/stats";

describe("parseDemoCodes", () => {
  it("splits, trims and drops invalid codes", () => {
    expect(parseDemoCodes(" demo, portfolio ,,x, bad code")).toEqual(["demo", "portfolio"]);
  });
  it("handles missing config", () => {
    expect(parseDemoCodes(undefined)).toEqual([]);
    expect(parseDemoCodes("")).toEqual([]);
  });
});

describe("TtlCache", () => {
  it("returns values until they expire", () => {
    let t = 0;
    const cache = new TtlCache<string>(1000, () => t);
    cache.set("a", "hello");
    t = 999;
    expect(cache.get("a")).toBe("hello");
    t = 1001;
    expect(cache.get("a")).toBeUndefined();
  });
});

describe("parseDays", () => {
  it("defaults to 30 and clamps to 1..365", () => {
    expect(parseDays(undefined)).toBe(30);
    expect(parseDays("7")).toBe(7);
    expect(parseDays("0")).toBe(30);
    expect(parseDays("-5")).toBe(1);
    expect(parseDays("9999")).toBe(365);
    expect(parseDays("abc")).toBe(30);
  });
});

import { describe, expect, it } from "vitest";
import { CODE_LENGTH, generateCode, isValidAlias, normalizeUrl } from "../lambda/shared/links";

describe("generateCode", () => {
  it("makes base62 codes of the right length", () => {
    const code = generateCode();
    expect(code).toHaveLength(CODE_LENGTH);
    expect(code).toMatch(/^[0-9a-zA-Z]+$/);
  });

  it("doesn't repeat itself across many codes", () => {
    const codes = new Set(Array.from({ length: 10_000 }, () => generateCode()));
    expect(codes.size).toBe(10_000);
  });
});

describe("isValidAlias", () => {
  it.each(["my-link", "Tokyo_2026", "abc"])("accepts %s", (a) => expect(isValidAlias(a)).toBe(true));
  it.each(["ab", "has space", "emoji🔥", "links", "ADMIN", "x".repeat(33)])("rejects %s", (a) =>
    expect(isValidAlias(a)).toBe(false),
  );
});

describe("normalizeUrl", () => {
  it("accepts http and https", () => {
    expect(normalizeUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(normalizeUrl("  http://example.com ")).toBe("http://example.com/");
  });

  it.each(["javascript:alert(1)", "ftp://x.com", "not a url", "", 42, null])("rejects %s", (u) =>
    expect(normalizeUrl(u)).toBeNull(),
  );
});

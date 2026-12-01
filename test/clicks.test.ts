import { describe, expect, it } from "vitest";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { buildClickEvent, parseUserAgent, referrerHost } from "../lambda/shared/clicks";

const UA = {
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  instagram:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0",
  macChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  windowsEdge:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  ipad: "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  slackbot: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
  curl: "curl/8.7.1",
  k6: "k6/1.4.0 (https://k6.io/)",
};

describe("parseUserAgent", () => {
  it.each([
    [UA.iphoneSafari, "mobile", "Safari", "iOS"],
    [UA.instagram, "mobile", "Instagram", "iOS"],
    [UA.macChrome, "desktop", "Chrome", "macOS"],
    [UA.androidChrome, "mobile", "Chrome", "Android"],
    [UA.windowsEdge, "desktop", "Edge", "Windows"],
    [UA.ipad, "tablet", "Safari", "iOS"],
    [UA.slackbot, "bot", "other", "other"],
    [UA.curl, "bot", "curl", "other"],
    [UA.k6, "bot", "k6", "other"],
  ])("%s", (ua, device, browser, os) => {
    expect(parseUserAgent(ua)).toEqual({ device, browser, os });
  });

  it("handles a missing user agent", () => {
    expect(parseUserAgent(undefined)).toEqual({ device: "unknown", browser: "unknown", os: "unknown" });
  });
});

describe("referrerHost", () => {
  it("keeps just the hostname, without www", () => {
    expect(referrerHost("https://www.instagram.com/p/abc?x=1")).toBe("instagram.com");
  });
  it("returns null for missing or junk referrers", () => {
    expect(referrerHost(undefined)).toBeNull();
    expect(referrerHost("not a url")).toBeNull();
  });
});

describe("buildClickEvent", () => {
  it("builds a full row from request headers", () => {
    const event = {
      headers: {
        "user-agent": UA.iphoneSafari,
        referer: "https://t.co/xyz",
        "cloudfront-viewer-country": "JP",
      },
    } as unknown as APIGatewayProxyEventV2;

    const click = buildClickEvent(event, "james", 302);
    expect(click).toMatchObject({
      code: "james",
      status: 302,
      country: "JP",
      device: "mobile",
      browser: "Safari",
      os: "iOS",
      referrer: "t.co",
    });
    expect(new Date(click.ts).toString()).not.toBe("Invalid Date");
  });
});

import type { APIGatewayProxyEventV2 } from "aws-lambda";

/** One row in the click log. Field names match the Glue table in lib/snip-stack.ts. */
export interface ClickEvent {
  code: string;
  ts: string; // ISO timestamp
  status: number; // 302 = redirected, 404 = unknown code
  country: string | null; // filled in once CloudFront sits in front (CloudFront-Viewer-Country)
  device: "mobile" | "tablet" | "desktop" | "bot" | "unknown";
  browser: string;
  os: string;
  referrer: string | null; // hostname only, e.g. "instagram.com"
}

export function parseUserAgent(ua: string | undefined): Pick<ClickEvent, "device" | "browser" | "os"> {
  if (!ua) return { device: "unknown", browser: "unknown", os: "unknown" };

  const device: ClickEvent["device"] = /bot|crawl|spider|slurp|facebookexternalhit|preview|curl|wget|k6\//i.test(ua)
    ? "bot"
    : /ipad|tablet/i.test(ua)
      ? "tablet"
      : /mobi|iphone|android/i.test(ua)
        ? "mobile"
        : "desktop";

  // Order matters: Instagram/Edge/Chrome UAs also contain "Safari".
  const browser = /Instagram/.test(ua)
    ? "Instagram"
    : /Line\//.test(ua)
      ? "LINE"
      : /Edg\//.test(ua)
        ? "Edge"
        : /Firefox|FxiOS/.test(ua)
          ? "Firefox"
          : /Chrome|CriOS/.test(ua)
            ? "Chrome"
            : /Safari/.test(ua)
              ? "Safari"
              : /curl/i.test(ua)
                ? "curl"
                : /k6\//.test(ua)
                  ? "k6"
                  : "other";

  const os = /iPhone|iPad|iOS/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X|Macintosh/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "other";

  return { device, browser, os };
}

export function referrerHost(referer: string | undefined): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function buildClickEvent(event: APIGatewayProxyEventV2, code: string, status: number): ClickEvent {
  const h = event.headers ?? {};
  return {
    code,
    ts: new Date().toISOString(),
    status,
    country: h["cloudfront-viewer-country"] ?? null,
    ...parseUserAgent(h["user-agent"]),
    referrer: referrerHost(h["referer"]),
  };
}

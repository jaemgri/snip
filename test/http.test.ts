import { afterEach, describe, expect, it } from "vitest";
import { shortUrlFor } from "../lambda/shared/http";

const event = { requestContext: { domainName: "abc.execute-api.ap-southeast-2.amazonaws.com" } };

describe("shortUrlFor", () => {
  afterEach(() => {
    delete process.env.SHORT_BASE_URL;
  });

  it("uses the CloudFront / custom domain when configured", () => {
    process.env.SHORT_BASE_URL = "https://snp.to";
    expect(shortUrlFor(event, "jobs")).toBe("https://snp.to/jobs");
  });

  it("falls back to the API's own domain", () => {
    expect(shortUrlFor(event, "jobs")).toBe("https://abc.execute-api.ap-southeast-2.amazonaws.com/jobs");
  });
});

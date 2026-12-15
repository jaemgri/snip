// Load test for the redirect path: `k6 run loadtest/redirect.js`
//
//   BASE_URL  your short-link domain (the ShortLinkBaseUrl deploy output)
//   CODE      an existing short code to hit (create one called "loadtest" in the dashboard)
//
// k6 identifies itself as "k6/...", which snip logs as a bot, so dashboard stats stay clean.
// The rate stays under the API's 50 req/s throttle on purpose.
import http from "k6/http";
import { check } from "k6";

const BASE_URL = __ENV.BASE_URL;
const CODE = __ENV.CODE || "loadtest";

if (!BASE_URL) throw new Error("Set BASE_URL, e.g. BASE_URL=https://d123.cloudfront.net");

export const options = {
  scenarios: {
    warmup: {
      executor: "constant-arrival-rate",
      rate: 5,
      timeUnit: "1s",
      duration: "15s",
      preAllocatedVUs: 10,
    },
    steady: {
      executor: "constant-arrival-rate",
      rate: 40, // requests per second
      timeUnit: "1s",
      duration: "60s",
      startTime: "15s",
      preAllocatedVUs: 50,
      maxVUs: 100,
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"], // under 1% errors
    "http_req_duration{scenario:steady}": ["p(95)<500"], // Tokyo → Sydney: ~140 ms of this is network distance
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

export default function () {
  // Don't follow the redirect: we're measuring snip, not the destination site.
  const res = http.get(`${BASE_URL}/${CODE}`, { redirects: 0, tags: { name: "redirect" } });
  check(res, {
    "is 302": (r) => r.status === 302,
    "has Location": (r) => !!r.headers["Location"],
  });
}

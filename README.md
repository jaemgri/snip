# snip

A serverless link shortener with click analytics, built on AWS with TypeScript and CDK.
Sign in, shorten a link, share it, and see who clicked: device, browser, OS, where they came from, and when.

```
                 ┌──────────── redirect path (fast) ────────────┐
Visitor ──▶ API Gateway ──▶ Redirect Lambda ──▶ DynamoDB (lookup + counter, one call)
                                    │
                                    └──▶ Firehose ──▶ S3 clicks/dt=YYYY-MM-DD/ ──▶ Athena
                                                                                      ▲
Dashboard (React, S3 + CloudFront) ──▶ API Gateway + Cognito JWT ──▶ Stats Lambda ────┘
                 └──────────── analytics path (async) ──────────┘
```

## Features

- **Short links** with random 7-character codes or custom aliases
- **302 redirects** served by Lambda, with a click counter updated in the same DynamoDB call
- **Click analytics**: every click is logged through Firehose into S3 and queried with SQL in Athena
- **Dashboard**: React app with Cognito sign-in, your links, daily click chart, and source/device/browser/OS breakdowns
- **Everything is infrastructure as code** in `lib/snip-stack.ts`: one `cdk deploy` builds the whole thing

## Stack

| Layer | Services |
| --- | --- |
| Redirects | API Gateway (HTTP API), Lambda (Node 22, ARM64), DynamoDB |
| Analytics | Kinesis Data Firehose, S3, Glue Data Catalog, Athena |
| Auth | Cognito user pool, hosted sign-in, JWT authorizer on API Gateway |
| Frontend | React + TypeScript + Vite, Recharts, served from private S3 via CloudFront (OAC) |
| Tooling | AWS CDK (TypeScript), Vitest |

## Design decisions

- **302, not 301.** Browsers cache 301s forever, which would hide repeat clicks.
- **Collision-safe codes.** 7-character base62 codes (about 3.5 trillion combinations), written with `attribute_not_exists(code)` so a collision is retried instead of overwriting a link.
- **One DynamoDB call per redirect.** `UpdateItem` with `ReturnValues: ALL_NEW` increments the counter and returns the URL in the same round trip.
- **Analytics never breaks a redirect.** Click logging failures are caught and logged; the visitor is still redirected.
- **Partition projection.** Click files land in `dt=YYYY-MM-DD/` folders and Athena works out partitions itself: no Glue crawler, and queries only scan the days they ask for.
- **Parameterised Athena queries.** User input goes through `ExecutionParameters`, never into the SQL text.
- **Cost guardrails.** The `snip` Athena workgroup caps each query at 1 GB scanned; old query results expire after 7 days.
- **Owner-scoped data.** Links store the Cognito user id. Listing uses a `byOwner` GSI (no scans), and other users' links return 404, so codes can't be probed.
- **Least-privilege IAM.** Each Lambda gets only the actions it uses (e.g. the redirect Lambda can `UpdateItem` and `PutRecord`, nothing else).
- **Runtime config.** The dashboard reads `config.json`, which CDK writes at deploy time, so the same build works in any AWS account.
- **Lazy-loaded charts.** The chart library is split into its own bundle and only loads when a link is opened.

## API

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| `GET` | `/{code}` | public | 302 redirect + click log |
| `POST` | `/links` | JWT | Create a link `{ url, alias? }` |
| `GET` | `/links` | JWT | List your links |
| `DELETE` | `/links/{code}` | JWT | Delete one of your links |
| `GET` | `/links/{code}/stats?days=30` | JWT | Daily clicks + breakdowns (Athena) |

## Run it

```bash
npm install
npm test               # backend unit tests (vitest)
npx cdk bootstrap      # first time only, per account/region
npm run deploy         # builds the dashboard, then deploys everything
```

Open the `DashboardUrl` from the deploy output, create an account, and start snipping.

Local dashboard development against your deployed backend:

```bash
curl https://YOUR-DASHBOARD.cloudfront.net/config.json > web/public/config.json
npm run dev:web        # http://localhost:5173 (already allowed as a Cognito callback URL)
```

Sample SQL for the Athena console is in `analytics/queries.sql` (workgroup `snip`).
Tear everything down with `npx cdk destroy`.

## Roadmap

- [x] Redirects, custom aliases, click counter
- [x] Click events → Firehose → S3 → Athena
- [x] React dashboard with Cognito sign-in
- [ ] Custom short domain + CloudFront in front of redirects (also fills in visitor country)
- [ ] WAF rate limiting and Safe Browsing check on new links
- [ ] GitHub Actions deploy via OIDC (no stored AWS keys)
- [ ] k6 load test with latency numbers in this README

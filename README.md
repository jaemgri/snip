# snip

[![CI / Deploy](https://github.com/jaemgri/snip/actions/workflows/deploy.yml/badge.svg)](https://github.com/jaemgri/snip/actions/workflows/deploy.yml)

A serverless link shortener with click analytics, built on AWS with TypeScript and CDK.
Sign in, shorten a link, share it, and see who clicked: device, browser, OS, country, where they came from, and when.

## Demo

### ▶ [Open the live demo](https://d1cvf18zny9yi9.cloudfront.net/demo)

No sign-up needed. The demo is read-only and shows real short links with real click data.

**Try it in 60 seconds**

1. **Open the demo.** The first link's analytics load straight away. That's Athena querying the raw click logs in S3 live, so it takes 3–5 seconds.
2. **Click a short link.** Press **Copy** on a link and open it in a new tab, or on your phone. You're redirected to the destination.
3. **Watch your click arrive.** After about a minute (Firehose delivers clicks in one-minute batches), press **Refresh** or switch between 7d / 30d. Your click shows up in the chart with your device, browser, OS and country.
4. **Make your own links.** Use **Sign in to make your own** (email + verification code).

The public demo only serves links owned by the project account, is read-only, caches results for 5 minutes, and has its own tight rate limit, so it can't be used to run up Athena costs.

![Dashboard](docs/screenshots/dashboard.png)
<sub>Screenshot uses sample data.</sub>

```
                 ┌──────────── redirect path (fast) ────────────┐
Visitor ──▶ CloudFront ──▶ API Gateway ──▶ Redirect Lambda ──▶ DynamoDB (lookup + counter, one call)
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
| Redirects | CloudFront, API Gateway (HTTP API), Lambda (Node 22, ARM64), DynamoDB |
| Analytics | Kinesis Data Firehose, S3, Glue Data Catalog, Athena |
| Auth | Cognito user pool, hosted sign-in, JWT authorizer on API Gateway |
| Frontend | React + TypeScript + Vite, Recharts, served from private S3 via CloudFront (OAC) |
| Tooling | AWS CDK (TypeScript), Vitest, GitHub Actions (OIDC), k6 |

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
- **CloudFront in front of redirects, with caching off.** Every click still reaches the Lambda (so it's counted), but visitors connect to a nearby edge, and CloudFront adds the visitor's country. A custom origin request policy forwards only `User-Agent`, `Referer` and `CloudFront-Viewer-Country`, never `Host`, which API Gateway needs for itself.
- **Keyless CI/CD.** GitHub Actions gets temporary AWS credentials through OIDC. The deploy role trusts only GitHub's ID-based subject for this repo's main branch (repo:jaemgri@…/snip@…:ref:refs/heads/main), so a deleted or renamed repo can't be recreated by someone else to deploy here.
- **A public demo that's safe to share.** `/demo` needs no account. It only serves codes listed in `cdk.json` *and* owned by the configured owner (so nobody can sneak a link onto it by creating the same alias), never returns owner ids, caches Athena results for 5 minutes, and has per-route throttling of 2 req/s.
- **Lazy-loaded charts.** The chart library is split into its own bundle and only loads when a link is opened.

## API

| Method | Path | Auth | What it does |
| --- | --- | --- | --- |
| `GET` | `/{code}` | public | 302 redirect + click log |
| `POST` | `/links` | JWT | Create a link `{ url, alias? }` |
| `GET` | `/links` | JWT | List your links |
| `DELETE` | `/links/{code}` | JWT | Delete one of your links |
| `GET` | `/links/{code}/stats?days=30` | JWT | Daily clicks + breakdowns (Athena) |
| `GET` | `/demo/links` | public | Links in the read-only demo |
| `GET` | `/demo/links/{code}/stats?days=30` | public | Stats for a demo link (cached 5 min, 2 req/s limit) |

## Load test

[k6](https://k6.io) script in `loadtest/redirect.js`: 15s warm-up, then 60s at a constant 40 requests/second against the redirect path (under the API's 50 req/s throttle). k6 is detected as a bot, so test traffic doesn't pollute the dashboard.

| Metric | 256 MB Lambda | 1024 MB Lambda |
| --- | --- | --- |
| Requests (steady, 40 req/s) | 2,477 | 2,476 |
| Error rate | 0.00% | 0.00% |
| p50 latency | 175 ms | 171 ms |
| p90 latency | 336 ms | 258 ms |
| p95 latency | 417 ms | 390 ms |
| p99 latency | 642 ms | 573 ms |

<sub>Measured from Tokyo to ap-southeast-2 (Sydney) through CloudFront. The ~140 ms floor is network distance;
raising Lambda memory (which also raises CPU) cut tail latency, e.g. p90 −23%. Next step for a lower median:
serve redirects at the edge with CloudFront Functions + KeyValueStore.</sub>

## Run it

```bash
npm install
npm test               # backend unit tests (vitest)
npx cdk bootstrap      # first time only, per account/region
npm run deploy         # builds the dashboard, then deploys everything
```

Open the `DashboardUrl` from the deploy output, create an account, and start snipping.

### Continuous deployment (GitHub Actions)

```bash
npm run deploy:ci        # once, from your laptop: creates the GitHub OIDC role
gh variable set AWS_DEPLOY_ROLE_ARN --body "<DeployRoleArn output>"
gh variable set AWS_REGION --body "ap-southeast-2"
```

After that, every pull request runs the tests and every push to `main` deploys.

### Custom short domain (optional)

1. Request a certificate for your domain in **ACM in us-east-1** (CloudFront only accepts certificates from there) and validate it with the DNS record ACM gives you.
2. Put the domain and certificate ARN in `cdk.json` under `context` (`domainName`, `certificateArn`) and deploy.
3. At your domain registrar, point the domain at the `LinksCloudFrontDomain` output (a CNAME, or an ALIAS/flattened record for a root domain).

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
- [x] CloudFront in front of redirects (visitor country)
- [x] GitHub Actions deploy via OIDC (no stored AWS keys)
- [x] k6 load test
- [x] Public read-only demo
- [ ] Custom short domain
- [ ] WAF rate limiting and Safe Browsing check on new links
- [ ] QR code for each link

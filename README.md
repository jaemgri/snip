# snip

A serverless link shortener with click analytics, built on AWS with TypeScript and CDK.

```
Visitor → API Gateway → Redirect Lambda → DynamoDB  (lookup + click count in one call)
                                    ↘ 302 redirect to the long URL
```

## What's built so far (v0.2)

- `POST /links` creates a short link, with an optional custom alias
- `GET /{code}` redirects to the long URL and counts the click
- Every click is logged (device, browser, OS, referrer, time) through Firehose into S3, queryable with SQL in Athena
- Everything is defined as code in `lib/snip-stack.ts`

```
Redirect Lambda → Firehose (batches 60s, gzip) → S3 clicks/dt=YYYY-MM-DD/ → Athena (Glue table)
```

## Design decisions

- **302, not 301.** Browsers cache 301s forever, which would hide repeat clicks.
- **7-character base62 codes** (about 3.5 trillion combinations), written with `attribute_not_exists(code)` so a collision is retried instead of overwriting an existing link.
- **One DynamoDB call per redirect.** `UpdateItem` with `ReturnValues: ALL_NEW` increments the counter and returns the URL in the same round trip.
- **Least-privilege IAM.** The create Lambda can only `PutItem`; the redirect Lambda can only `UpdateItem`.
- **Analytics never slows down or breaks a redirect.** Click logging failures are caught and logged; the redirect still happens.
- **Partition projection.** Click files land in `dt=YYYY-MM-DD/` folders and Athena works out the partitions itself, so there's no Glue crawler to run and queries only scan the days they ask for.
- **Cost guardrail on queries.** The `snip` Athena workgroup caps every query at 1 GB scanned.
- **ARM64 Lambdas**, because they're cheaper and start quickly.

## Run it

```bash
npm install
npm test                 # unit tests (vitest)
npx cdk bootstrap        # first time only, per account/region
npx cdk deploy -c alertEmail=you@example.com
```

Try it with the `ApiUrl` from the deploy output:

```bash
curl -X POST $API_URL/links -H 'content-type: application/json' \
  -d '{"url":"https://github.com/jaemgri","alias":"james"}'

curl -i $API_URL/james   # → 302 Location: https://github.com/jaemgri
```

Sample analytics queries are in `analytics/queries.sql`. Run them in the Athena console with the `snip` workgroup.

Tear everything down with `npx cdk destroy`.

## Roadmap

- [x] Click events → Firehose → S3 → Athena (device, browser, OS, referrer, time; country once CloudFront is added)
- [ ] React dashboard with Cognito login
- [ ] CloudFront + custom short domain, WAF rate limiting
- [ ] GitHub Actions deploy via OIDC (no stored AWS keys)
- [ ] k6 load test with latency numbers in this README

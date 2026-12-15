/**
 * Adds labelled sample clicks to a demo link, so the public demo has a month of data to show.
 *
 *   npx tsx scripts/seed-demo-clicks.ts --bucket <AnalyticsBucketName> --code demo [--days 30] [--total 600]
 *
 * Writes one gzipped file per day straight into the analytics bucket, at
 * clicks/dt=YYYY-MM-DD/seed-<code>.json.gz, the same layout Firehose uses, so Athena reads them
 * like real clicks. Re-running replaces the same files (no duplicates). Remove them all with:
 *
 *   aws s3 rm s3://<bucket>/clicks/ --recursive --exclude "*" --include "*seed-*"
 *
 * The DynamoDB click counter is left alone, so "All-time clicks" stays real.
 */
import { gzipSync } from "zlib";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { clicksForDay, dailyCounts, mulberry32 } from "./seed-clicks-lib";

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const value = i >= 0 ? process.argv[i + 1] : fallback;
  if (!value) {
    console.error(`Missing --${name}`);
    process.exit(1);
  }
  return value;
}

async function main() {
  const bucket = arg("bucket");
  const code = arg("code", "demo");
  const days = Number(arg("days", "30"));
  const total = Number(arg("total", "600"));
  const rand = mulberry32(Number(arg("seed", "2026")));

  // Stop at yesterday, so today's chart bar is only real clicks.
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const counts = dailyCounts(rand, days, total, end);

  const s3 = new S3Client({});
  let written = 0;
  for (let i = 0; i < days; i++) {
    const d = new Date(end);
    d.setUTCDate(d.getUTCDate() - (days - 1 - i));
    const date = d.toISOString().slice(0, 10);
    const rows = clicksForDay(rand, code, date, counts[i]);
    if (rows.length === 0) continue;

    const body = gzipSync(rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: `clicks/dt=${date}/seed-${code}.json.gz`,
        Body: body,
        ContentType: "application/json",
        ContentEncoding: "gzip",
      }),
    );
    written += rows.length;
    console.log(`${date}  ${String(rows.length).padStart(4)} clicks`);
  }
  console.log(`\nDone: ${written} sample clicks for /${code} across ${days} days in s3://${bucket}/clicks/`);
  console.log("The demo caches stats for 5 minutes, so give it a moment before refreshing.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

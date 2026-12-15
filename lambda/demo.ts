import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { BatchGetCommand, DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { json, shortUrlFor } from "./shared/http";
import { computeStats, parseDays } from "./shared/stats";
import { parseDemoCodes, TtlCache } from "./shared/demo";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE_NAME = process.env.TABLE_NAME!;
const DEMO_CODES = parseDemoCodes(process.env.DEMO_CODES);
// Only links owned by this user (your Cognito sub) are ever shown, so nobody can
// put their own link on the demo page by creating one with a demo alias.
const DEMO_OWNER = process.env.DEMO_OWNER ?? "";

// Public and unauthenticated, so results are cached: a busy demo can't turn into a pile of Athena queries.
const statsCache = new TtlCache<unknown>(5 * 60 * 1000);

/**
 * Read-only public demo, so people can see real data without signing up.
 *   GET /demo/links                 the links listed in DEMO_CODES
 *   GET /demo/links/{code}/stats    stats for one of them (anything else is 404)
 * Owner ids are never returned.
 */
export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const code = event.pathParameters?.code;
  if (DEMO_CODES.length === 0 || !DEMO_OWNER) return json(404, { error: "Demo not configured" });

  if (!code) {
    const { Responses } = await db.send(
      new BatchGetCommand({
        RequestItems: {
          [TABLE_NAME]: {
            Keys: DEMO_CODES.map((c) => ({ code: c })),
            ProjectionExpression: "code, #u, createdAt, clicks, #o",
            ExpressionAttributeNames: { "#u": "url", "#o": "owner" },
          },
        },
      }),
    );
    const found = new Map(
      (Responses?.[TABLE_NAME] ?? []).filter((l) => l.owner === DEMO_OWNER).map((l) => [l.code as string, l]),
    );
    const links = DEMO_CODES.filter((c) => found.has(c)).map((c) => {
      const l = found.get(c)!;
      return { code: c, url: l.url, createdAt: l.createdAt, clicks: l.clicks ?? 0, shortUrl: shortUrlFor(event, c) };
    });
    return json(200, { links });
  }

  if (!DEMO_CODES.includes(code)) return json(404, { error: "Not found" });

  const days = parseDays(event.queryStringParameters?.days);
  const key = `${code}:${days}`;
  const cached = statsCache.get(key);
  if (cached) return json(200, cached);

  const { Responses } = await db.send(
    new BatchGetCommand({ RequestItems: { [TABLE_NAME]: { Keys: [{ code }] } } }),
  );
  const item = Responses?.[TABLE_NAME]?.[0];
  if (!item || item.owner !== DEMO_OWNER) return json(404, { error: "Not found" });

  try {
    const stats = await computeStats({ code, url: item.url, clicks: item.clicks }, days);
    statsCache.set(key, stats);
    return json(200, stats);
  } catch (err) {
    console.error(err);
    return json(502, { error: "Analytics query failed" });
  }
}

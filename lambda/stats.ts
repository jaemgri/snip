import type { APIGatewayProxyResultV2 } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { type AuthedEvent, json, ownerOf } from "./shared/http";
import { computeStats, parseDays } from "./shared/stats";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE_NAME = process.env.TABLE_NAME!;

/** GET /links/{code}/stats?days=30 */
export async function handler(event: AuthedEvent): Promise<APIGatewayProxyResultV2> {
  const owner = ownerOf(event);
  const code = event.pathParameters?.code;
  if (!code) return json(400, { error: "Missing code" });

  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { code } }));
  if (!Item || Item.owner !== owner) return json(404, { error: "Not found" });

  try {
    return json(200, await computeStats({ code, url: Item.url, clicks: Item.clicks }, parseDays(event.queryStringParameters?.days)));
  } catch (err) {
    console.error(err);
    return json(502, { error: "Analytics query failed" });
  }
}

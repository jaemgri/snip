import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { DynamoDBClient, ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { generateCode, isValidAlias, normalizeUrl } from "./shared/links";

// Created once per container and reused across invocations (faster warm starts).
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE_NAME = process.env.TABLE_NAME!;
const MAX_ATTEMPTS = 3;

const json = (statusCode: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  let body: { url?: unknown; alias?: unknown };
  try {
    body = JSON.parse(event.body ?? "{}");
  } catch {
    return json(400, { error: "Body must be JSON" });
  }

  const url = normalizeUrl(body.url);
  if (!url) return json(400, { error: "url must be a valid http(s) URL" });

  const alias = typeof body.alias === "string" && body.alias !== "" ? body.alias : undefined;
  if (alias !== undefined && !isValidAlias(alias)) {
    return json(400, { error: "alias must be 3-32 letters, numbers, - or _" });
  }

  // A custom alias gets one try; a random code retries on the (rare) collision.
  const attempts = alias ? 1 : MAX_ATTEMPTS;
  for (let i = 0; i < attempts; i++) {
    const code = alias ?? generateCode();
    try {
      await db.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: { code, url, createdAt: new Date().toISOString(), clicks: 0 },
          // Never overwrite an existing link.
          ConditionExpression: "attribute_not_exists(code)",
        }),
      );
      const shortUrl = `https://${event.requestContext.domainName}/${code}`;
      return json(201, { code, url, shortUrl });
    } catch (err) {
      if (!(err instanceof ConditionalCheckFailedException)) throw err;
      if (alias) return json(409, { error: "That alias is already taken" });
    }
  }
  return json(503, { error: "Could not generate a unique code, try again" });
}

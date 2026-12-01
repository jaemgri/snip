import type { APIGatewayProxyResultV2 } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { type AuthedEvent, json, ownerOf, shortUrlFor } from "./shared/http";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE_NAME = process.env.TABLE_NAME!;

/** GET /links: the signed-in user's links, newest first (via the byOwner index, no table scan). */
export async function handler(event: AuthedEvent): Promise<APIGatewayProxyResultV2> {
  const owner = ownerOf(event);
  const { Items = [] } = await db.send(
    new QueryCommand({
      TableName: TABLE_NAME,
      IndexName: "byOwner",
      KeyConditionExpression: "#o = :o",
      ExpressionAttributeNames: { "#o": "owner" },
      ExpressionAttributeValues: { ":o": owner },
      ScanIndexForward: false,
      Limit: 200,
    }),
  );

  return json(200, {
    links: Items.map((l) => ({
      code: l.code,
      url: l.url,
      createdAt: l.createdAt,
      clicks: l.clicks ?? 0,
      shortUrl: shortUrlFor(event, l.code),
    })),
  });
}

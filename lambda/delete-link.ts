import type { APIGatewayProxyResultV2 } from "aws-lambda";
import { DynamoDBClient, ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { type AuthedEvent, json, ownerOf } from "./shared/http";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE_NAME = process.env.TABLE_NAME!;

/** DELETE /links/{code}: only the owner can delete. Click history in S3 is kept. */
export async function handler(event: AuthedEvent): Promise<APIGatewayProxyResultV2> {
  const owner = ownerOf(event);
  const code = event.pathParameters?.code;
  if (!code) return json(400, { error: "Missing code" });

  try {
    await db.send(
      new DeleteCommand({
        TableName: TABLE_NAME,
        Key: { code },
        // Someone else's link looks exactly like a missing one, so codes can't be probed.
        ConditionExpression: "#o = :o",
        ExpressionAttributeNames: { "#o": "owner" },
        ExpressionAttributeValues: { ":o": owner },
      }),
    );
    return { statusCode: 204 };
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) return json(404, { error: "Not found" });
    throw err;
  }
}

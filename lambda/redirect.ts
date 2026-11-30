import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { DynamoDBClient, ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE_NAME = process.env.TABLE_NAME!;

const notFound: APIGatewayProxyResultV2 = {
  statusCode: 404,
  headers: { "content-type": "text/html; charset=utf-8" },
  body: "<!doctype html><title>Not found</title><h1>This snip doesn't exist</h1>",
};

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const code = event.pathParameters?.code;
  if (!code) return notFound;

  try {
    // One round trip: bump the click counter AND get the destination URL back.
    const { Attributes } = await db.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { code },
        UpdateExpression: "ADD clicks :one",
        ConditionExpression: "attribute_exists(code)",
        ExpressionAttributeValues: { ":one": 1 },
        ReturnValues: "ALL_NEW",
      }),
    );

    return {
      statusCode: 302, // 302 (not 301) so browsers don't cache it and every click is counted
      headers: { location: Attributes!.url as string, "cache-control": "no-store" },
    };
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) return notFound;
    throw err;
  }
}

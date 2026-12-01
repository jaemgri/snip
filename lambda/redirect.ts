import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { DynamoDBClient, ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { FirehoseClient, PutRecordCommand } from "@aws-sdk/client-firehose";
import { buildClickEvent } from "./shared/clicks";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const firehose = new FirehoseClient({});
const TABLE_NAME = process.env.TABLE_NAME!;
const STREAM_NAME = process.env.CLICK_STREAM_NAME!;
const DASHBOARD_URL = process.env.DASHBOARD_URL;

const notFound: APIGatewayProxyResultV2 = {
  statusCode: 404,
  headers: { "content-type": "text/html; charset=utf-8" },
  body: "<!doctype html><title>Not found</title><h1>This snip doesn't exist</h1>",
};

/** Look up the URL and bump the counter in one DynamoDB round trip. Returns null if the code doesn't exist. */
async function resolve(code: string): Promise<string | null> {
  try {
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
    return Attributes!.url as string;
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) return null;
    throw err;
  }
}

/** Analytics must never break a redirect, so failures are logged and swallowed. */
async function logClick(event: APIGatewayProxyEventV2, code: string, status: number): Promise<void> {
  try {
    const record = JSON.stringify(buildClickEvent(event, code, status)) + "\n"; // newline-delimited JSON for Athena
    await firehose.send(
      new PutRecordCommand({ DeliveryStreamName: STREAM_NAME, Record: { Data: Buffer.from(record) } }),
    );
  } catch (err) {
    console.error("click log failed", err);
  }
}

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const code = event.pathParameters?.code;
  if (!code) {
    // The bare short domain ("/") sends people to the dashboard.
    return DASHBOARD_URL ? { statusCode: 302, headers: { location: DASHBOARD_URL } } : notFound;
  }

  const url = await resolve(code);
  // Logged after the lookup so we know the status; Firehose PutRecord is ~10ms.
  await logClick(event, code, url ? 302 : 404);

  if (!url) return notFound;
  return {
    statusCode: 302, // 302 (not 301) so browsers don't cache it and every click is counted
    headers: { location: url, "cache-control": "no-store" },
  };
}

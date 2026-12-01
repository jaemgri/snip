import type { APIGatewayProxyResultV2 } from "aws-lambda";
import {
  AthenaClient,
  GetQueryExecutionCommand,
  GetQueryResultsCommand,
  StartQueryExecutionCommand,
} from "@aws-sdk/client-athena";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { type AuthedEvent, json, ownerOf } from "./shared/http";
import {
  BREAKDOWN_SQL,
  DAILY_SQL,
  daysAgo,
  fillDays,
  rowsToObjects,
  shapeBreakdowns,
  sqlString,
} from "./shared/athena";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const athena = new AthenaClient({});
const TABLE_NAME = process.env.TABLE_NAME!;
const WORKGROUP = process.env.ATHENA_WORKGROUP!;
const DATABASE = process.env.ATHENA_DATABASE!;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Athena is asynchronous: start the query, poll until it finishes, then fetch the rows. */
async function runQuery(sql: string, params: string[]) {
  const { QueryExecutionId } = await athena.send(
    new StartQueryExecutionCommand({
      QueryString: sql,
      WorkGroup: WORKGROUP,
      QueryExecutionContext: { Database: DATABASE },
      // Parameterised, so user input is never pasted into the SQL text.
      ExecutionParameters: params.map(sqlString),
    }),
  );

  for (let waited = 0; waited < 25_000; waited += 400) {
    const { QueryExecution } = await athena.send(new GetQueryExecutionCommand({ QueryExecutionId }));
    const state = QueryExecution?.Status?.State;
    if (state === "SUCCEEDED") {
      const { ResultSet } = await athena.send(new GetQueryResultsCommand({ QueryExecutionId }));
      return rowsToObjects(ResultSet);
    }
    if (state === "FAILED" || state === "CANCELLED") {
      throw new Error(`Athena query ${state}: ${QueryExecution?.Status?.StateChangeReason}`);
    }
    await sleep(400);
  }
  throw new Error("Athena query timed out");
}

/** GET /links/{code}/stats?days=30 */
export async function handler(event: AuthedEvent): Promise<APIGatewayProxyResultV2> {
  const owner = ownerOf(event);
  const code = event.pathParameters?.code;
  if (!code) return json(400, { error: "Missing code" });

  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { code } }));
  if (!Item || Item.owner !== owner) return json(404, { error: "Not found" });

  const days = Math.min(Math.max(Number(event.queryStringParameters?.days ?? 30) || 30, 1), 365);
  const from = daysAgo(days - 1);
  const to = daysAgo(0);

  try {
    const [dailyRows, breakdownRows] = await Promise.all([
      runQuery(DAILY_SQL, [code, from]),
      runQuery(BREAKDOWN_SQL, [code, from]),
    ]);
    return json(200, {
      code,
      url: Item.url,
      totalClicks: Item.clicks ?? 0, // DynamoDB counter: every click, including bots
      range: { from, to, days },
      daily: fillDays(dailyRows, from, to),
      ...shapeBreakdowns(breakdownRows),
    });
  } catch (err) {
    console.error(err);
    return json(502, { error: "Analytics query failed" });
  }
}

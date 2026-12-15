import {
  AthenaClient,
  GetQueryExecutionCommand,
  GetQueryResultsCommand,
  StartQueryExecutionCommand,
} from "@aws-sdk/client-athena";
import {
  BREAKDOWN_SQL,
  DAILY_SQL,
  daysAgo,
  fillDays,
  rowsToObjects,
  shapeBreakdowns,
  sqlString,
} from "./athena";

const athena = new AthenaClient({});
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

/** Clamp ?days= to 1..365, default 30. */
export const parseDays = (raw: string | undefined) => Math.min(Math.max(Number(raw ?? 30) || 30, 1), 365);

/** Daily clicks + breakdowns for one link. Shared by the signed-in stats route and the public demo. */
export async function computeStats(link: { code: string; url: string; clicks?: number }, days: number) {
  const from = daysAgo(days - 1);
  const to = daysAgo(0);
  const [dailyRows, breakdownRows] = await Promise.all([
    runQuery(DAILY_SQL, [link.code, from]),
    runQuery(BREAKDOWN_SQL, [link.code, from]),
  ]);
  return {
    code: link.code,
    url: link.url,
    totalClicks: link.clicks ?? 0, // DynamoDB counter: every click, including bots
    range: { from, to, days },
    daily: fillDays(dailyRows, from, to),
    ...shapeBreakdowns(breakdownRows),
  };
}

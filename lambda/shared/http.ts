import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from "aws-lambda";

export type AuthedEvent = APIGatewayProxyEventV2WithJWTAuthorizer;

export const json = (statusCode: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** The Cognito user id (`sub`). API Gateway has already verified the token before the Lambda runs. */
export function ownerOf(event: AuthedEvent): string {
  const sub = event.requestContext.authorizer?.jwt?.claims?.sub;
  if (typeof sub !== "string" || !sub) throw new Error("Missing sub claim");
  return sub;
}

/** Short links use the CloudFront (or custom) domain when configured, otherwise the API's own domain. */
export const shortUrlFor = (event: { requestContext: { domainName: string } }, code: string) =>
  `${process.env.SHORT_BASE_URL ?? `https://${event.requestContext.domainName}`}/${code}`;

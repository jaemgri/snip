import * as path from "path";
import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as budgets from "aws-cdk-lib/aws-budgets";

export interface SnipStackProps extends cdk.StackProps {
  alertEmail?: string;
}

export class SnipStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: SnipStackProps = {}) {
    super(scope, id, props);

    // One row per short link: { code, url, createdAt, clicks }
    const links = new dynamodb.Table(this, "LinksTable", {
      partitionKey: { name: "code", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      // Portfolio project: `cdk destroy` removes everything. Use RETAIN for real data.
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const fnDefaults: Partial<nodejs.NodejsFunctionProps> = {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64, // cheaper than x86
      memorySize: 256,
      timeout: cdk.Duration.seconds(5),
      environment: { TABLE_NAME: links.tableName },
      bundling: { minify: true, sourceMap: true },
    };

    const createLinkFn = new nodejs.NodejsFunction(this, "CreateLinkFn", {
      ...fnDefaults,
      entry: path.join(__dirname, "../lambda/create-link.ts"),
      logGroup: new logs.LogGroup(this, "CreateLinkLogs", {
        retention: logs.RetentionDays.TWO_WEEKS,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });

    const redirectFn = new nodejs.NodejsFunction(this, "RedirectFn", {
      ...fnDefaults,
      entry: path.join(__dirname, "../lambda/redirect.ts"),
      logGroup: new logs.LogGroup(this, "RedirectLogs", {
        retention: logs.RetentionDays.TWO_WEEKS,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });

    // Least privilege: create can only write, redirect can only update.
    links.grant(createLinkFn, "dynamodb:PutItem");
    links.grant(redirectFn, "dynamodb:UpdateItem");

    const api = new apigw.HttpApi(this, "SnipApi", {
      apiName: "snip",
      corsPreflight: {
        allowOrigins: ["*"], // tighten to the dashboard domain later
        allowMethods: [apigw.CorsHttpMethod.POST],
        allowHeaders: ["content-type"],
      },
    });

    api.addRoutes({
      path: "/links",
      methods: [apigw.HttpMethod.POST],
      integration: new HttpLambdaIntegration("CreateLinkInt", createLinkFn),
    });

    api.addRoutes({
      path: "/{code}",
      methods: [apigw.HttpMethod.GET],
      integration: new HttpLambdaIntegration("RedirectInt", redirectFn),
    });

    // Basic abuse protection until WAF is added.
    const stage = api.defaultStage?.node.defaultChild as apigw.CfnStage;
    stage.defaultRouteSettings = { throttlingRateLimit: 50, throttlingBurstLimit: 100 };

    if (props.alertEmail) {
      new budgets.CfnBudget(this, "MonthlyBudget", {
        budget: {
          budgetName: "snip-monthly",
          budgetType: "COST",
          timeUnit: "MONTHLY",
          budgetLimit: { amount: 5, unit: "USD" },
        },
        notificationsWithSubscribers: [
          {
            notification: {
              notificationType: "ACTUAL",
              comparisonOperator: "GREATER_THAN",
              threshold: 80,
              thresholdType: "PERCENTAGE",
            },
            subscribers: [{ subscriptionType: "EMAIL", address: props.alertEmail }],
          },
        ],
      });
    }

    new cdk.CfnOutput(this, "ApiUrl", { value: api.apiEndpoint });
    new cdk.CfnOutput(this, "TableName", { value: links.tableName });
  }
}

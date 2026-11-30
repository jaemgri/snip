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
import * as s3 from "aws-cdk-lib/aws-s3";
import * as firehose from "aws-cdk-lib/aws-kinesisfirehose";
import * as glue from "aws-cdk-lib/aws-glue";
import * as athena from "aws-cdk-lib/aws-athena";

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

    // ---------- Click analytics: Lambda → Firehose → S3 → Athena ----------

    const analyticsBucket = new s3.Bucket(this, "AnalyticsBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [{ prefix: "athena-results/", expiration: cdk.Duration.days(7) }],
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Firehose batches clicks and writes one gzipped file per minute, partitioned by day.
    const clickStream = new firehose.DeliveryStream(this, "ClickStream", {
      destination: new firehose.S3Bucket(analyticsBucket, {
        dataOutputPrefix: "clicks/dt=!{timestamp:yyyy-MM-dd}/",
        errorOutputPrefix: "errors/!{firehose:error-output-type}/dt=!{timestamp:yyyy-MM-dd}/",
        bufferingInterval: cdk.Duration.seconds(60),
        bufferingSize: cdk.Size.mebibytes(1),
        compression: firehose.Compression.GZIP,
      }),
    });

    const glueDb = new glue.CfnDatabase(this, "AnalyticsDb", {
      catalogId: this.account,
      databaseInput: { name: "snip_analytics" },
    });

    // Partition projection: Athena works out the dt=YYYY-MM-DD folders itself,
    // so there's no crawler to run and no partitions to register.
    const clicksTable = new glue.CfnTable(this, "ClicksTable", {
      catalogId: this.account,
      databaseName: "snip_analytics",
      tableInput: {
        name: "clicks",
        tableType: "EXTERNAL_TABLE",
        partitionKeys: [{ name: "dt", type: "string" }],
        parameters: {
          classification: "json",
          "projection.enabled": "true",
          "projection.dt.type": "date",
          "projection.dt.format": "yyyy-MM-dd",
          "projection.dt.range": "2026-01-01,NOW",
          "projection.dt.interval": "1",
          "projection.dt.interval.unit": "DAYS",
          "storage.location.template": `s3://${analyticsBucket.bucketName}/clicks/dt=\${dt}/`,
        },
        storageDescriptor: {
          location: `s3://${analyticsBucket.bucketName}/clicks/`,
          inputFormat: "org.apache.hadoop.mapred.TextInputFormat",
          outputFormat: "org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat",
          serdeInfo: { serializationLibrary: "org.openx.data.jsonserde.JsonSerDe" },
          columns: [
            { name: "code", type: "string" },
            { name: "ts", type: "string" },
            { name: "status", type: "int" },
            { name: "country", type: "string" },
            { name: "device", type: "string" },
            { name: "browser", type: "string" },
            { name: "os", type: "string" },
            { name: "referrer", type: "string" },
          ],
        },
      },
    });
    clicksTable.addDependency(glueDb);

    // A dedicated workgroup with a 1 GB scan cap per query, so a bad query can't run up a bill.
    new athena.CfnWorkGroup(this, "AthenaWorkGroup", {
      name: "snip",
      recursiveDeleteOption: true,
      workGroupConfiguration: {
        enforceWorkGroupConfiguration: true,
        bytesScannedCutoffPerQuery: 1024 * 1024 * 1024,
        resultConfiguration: { outputLocation: `s3://${analyticsBucket.bucketName}/athena-results/` },
      },
    });

    // ---------- Links API ----------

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
      environment: { TABLE_NAME: links.tableName, CLICK_STREAM_NAME: clickStream.deliveryStreamName },
      logGroup: new logs.LogGroup(this, "RedirectLogs", {
        retention: logs.RetentionDays.TWO_WEEKS,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });

    // Least privilege: create can only write, redirect can only update.
    links.grant(createLinkFn, "dynamodb:PutItem");
    links.grant(redirectFn, "dynamodb:UpdateItem");
    clickStream.grantPutRecords(redirectFn);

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
    new cdk.CfnOutput(this, "AnalyticsBucketName", { value: analyticsBucket.bucketName });
  }
}

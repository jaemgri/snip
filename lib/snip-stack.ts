import * as fs from "fs";
import * as path from "path";
import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as iam from "aws-cdk-lib/aws-iam";
import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { HttpUserPoolAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as firehose from "aws-cdk-lib/aws-kinesisfirehose";
import * as glue from "aws-cdk-lib/aws-glue";
import * as athena from "aws-cdk-lib/aws-athena";
import * as acm from "aws-cdk-lib/aws-certificatemanager";

export interface SnipStackProps extends cdk.StackProps {
  alertEmail?: string;
  /** Optional custom short domain, e.g. "snp.to". Needs certificateArn too. */
  domainName?: string;
  /** ACM certificate for domainName. CloudFront requires it to be in us-east-1. */
  certificateArn?: string;
  /** Short codes shown in the public read-only demo, e.g. ["demo"]. */
  demoCodes?: string[];
  /** Cognito sub of the user who owns the demo links. The demo stays off until this is set. */
  demoOwner?: string;
}

const ATHENA_WORKGROUP = "snip";
const ATHENA_DATABASE = "snip_analytics";

export class SnipStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: SnipStackProps = {}) {
    super(scope, id, props);

    // ---------- Links table ----------

    // One row per short link: { code, url, owner, createdAt, clicks }
    const links = new dynamodb.Table(this, "LinksTable", {
      partitionKey: { name: "code", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      // Portfolio project: `cdk destroy` removes everything. Use RETAIN for real data.
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // "My links, newest first" without scanning the whole table.
    links.addGlobalSecondaryIndex({
      indexName: "byOwner",
      partitionKey: { name: "owner", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "createdAt", type: dynamodb.AttributeType.STRING },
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
      databaseInput: { name: ATHENA_DATABASE },
    });

    // Partition projection: Athena works out the dt=YYYY-MM-DD folders itself,
    // so there's no crawler to run and no partitions to register.
    const clicksTable = new glue.CfnTable(this, "ClicksTable", {
      catalogId: this.account,
      databaseName: ATHENA_DATABASE,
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
      name: ATHENA_WORKGROUP,
      recursiveDeleteOption: true,
      workGroupConfiguration: {
        enforceWorkGroupConfiguration: true,
        bytesScannedCutoffPerQuery: 1024 * 1024 * 1024,
        resultConfiguration: { outputLocation: `s3://${analyticsBucket.bucketName}/athena-results/` },
      },
    });

    // ---------- Dashboard hosting: private S3 bucket behind CloudFront ----------

    const siteBucket = new s3.Bucket(this, "SiteBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const site = new cloudfront.Distribution(this, "SiteDistribution", {
      comment: "snip dashboard",
      defaultBehavior: {
        // Origin Access Control: only CloudFront can read the bucket.
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      defaultRootObject: "index.html",
      // Single-page app: unknown paths serve index.html and React handles routing.
      errorResponses: [403, 404].map((httpStatus) => ({
        httpStatus,
        responseHttpStatus: 200,
        responsePagePath: "/index.html",
        ttl: cdk.Duration.seconds(0),
      })),
    });
    const siteUrl = `https://${site.distributionDomainName}`;

    // ---------- Auth: Cognito user pool with the hosted sign-in page ----------

    const userPool = new cognito.UserPool(this, "UserPool", {
      userPoolName: "snip-users",
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: { minLength: 8, requireSymbols: false },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const userPoolDomain = userPool.addDomain("UserPoolDomain", {
      cognitoDomain: { domainPrefix: `snip-${this.account}` },
    });

    const redirectUris = [`${siteUrl}/`, "http://localhost:5173/"];
    const webClient = userPool.addClient("WebClient", {
      generateSecret: false, // browser apps can't keep secrets; PKCE protects the code exchange
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: redirectUris,
        logoutUrls: redirectUris,
      },
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(30),
      preventUserExistenceErrors: true,
    });

    const authorizer = new HttpUserPoolAuthorizer("CognitoAuthorizer", userPool, {
      userPoolClients: [webClient],
    });

    // ---------- Lambdas ----------

    const makeFn = (id: string, file: string, environment: Record<string, string>, timeoutSeconds = 5, memorySize = 256) =>
      new nodejs.NodejsFunction(this, id, {
        entry: path.join(__dirname, `../lambda/${file}`),
        runtime: lambda.Runtime.NODEJS_22_X,
        architecture: lambda.Architecture.ARM_64, // cheaper than x86
        memorySize,
        timeout: cdk.Duration.seconds(timeoutSeconds),
        environment,
        bundling: { minify: true, sourceMap: true },
        logGroup: new logs.LogGroup(this, `${id}Logs`.replace("FnLogs", "Logs"), {
          retention: logs.RetentionDays.TWO_WEEKS,
          removalPolicy: cdk.RemovalPolicy.DESTROY,
        }),
      });

    const tableEnv = { TABLE_NAME: links.tableName };
    const createLinkFn = makeFn("CreateLinkFn", "create-link.ts", tableEnv);
    const listLinksFn = makeFn("ListLinksFn", "list-links.ts", tableEnv);
    const deleteLinkFn = makeFn("DeleteLinkFn", "delete-link.ts", tableEnv);

    const redirectFn = makeFn(
      "RedirectFn",
      "redirect.ts",
      {
        ...tableEnv,
        CLICK_STREAM_NAME: clickStream.deliveryStreamName,
        DASHBOARD_URL: siteUrl, // visiting the bare short domain goes to the dashboard
      },
      5,
      1024, // more memory = more CPU = faster redirects
    );

    const statsFn = makeFn(
      "StatsFn",
      "stats.ts",
      { ...tableEnv, ATHENA_WORKGROUP, ATHENA_DATABASE },
      28, // Athena queries take a few seconds; API Gateway's own limit is 30s
    );

    // Least privilege: each function gets only the calls it makes.
    links.grant(createLinkFn, "dynamodb:PutItem");
    links.grant(listLinksFn, "dynamodb:Query");
    links.grant(deleteLinkFn, "dynamodb:DeleteItem");
    links.grant(redirectFn, "dynamodb:UpdateItem");
    links.grant(statsFn, "dynamodb:GetItem");
    clickStream.grantPutRecords(redirectFn);

    // Athena runs queries with the caller's permissions: it needs the workgroup,
    // the Glue table definition, read access to clicks/ and write access for results.
    const grantAthena = (fn: lambda.IFunction) => {
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ["athena:StartQueryExecution", "athena:GetQueryExecution", "athena:GetQueryResults"],
          resources: [this.formatArn({ service: "athena", resource: "workgroup", resourceName: ATHENA_WORKGROUP })],
        }),
      );
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ["glue:GetDatabase", "glue:GetTable", "glue:GetPartitions"],
          resources: [
            this.formatArn({ service: "glue", resource: "catalog" }),
            this.formatArn({ service: "glue", resource: "database", resourceName: ATHENA_DATABASE }),
            this.formatArn({ service: "glue", resource: "table", resourceName: `${ATHENA_DATABASE}/clicks` }),
          ],
        }),
      );
      analyticsBucket.grantRead(fn);
      analyticsBucket.grantPut(fn, "athena-results/*");
      fn.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ["s3:GetBucketLocation", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"],
          resources: [analyticsBucket.bucketArn, analyticsBucket.arnForObjects("athena-results/*")],
        }),
      );
    };
    grantAthena(statsFn);

    // Public, read-only demo: only the codes listed in demoCodes, results cached for 5 minutes.
    const demoFn = makeFn(
      "DemoFn",
      "demo.ts",
      { ...tableEnv, ATHENA_WORKGROUP, ATHENA_DATABASE, DEMO_CODES: (props.demoCodes ?? []).join(","), DEMO_OWNER: props.demoOwner ?? "" },
      28,
    );
    links.grant(demoFn, "dynamodb:BatchGetItem");
    grantAthena(demoFn);

    // ---------- HTTP API ----------

    const api = new apigw.HttpApi(this, "SnipApi", {
      apiName: "snip",
      corsPreflight: {
        // Tokens travel in the Authorization header (not cookies), so a wildcard origin is safe here.
        allowOrigins: ["*"],
        allowMethods: [apigw.CorsHttpMethod.GET, apigw.CorsHttpMethod.POST, apigw.CorsHttpMethod.DELETE],
        allowHeaders: ["authorization", "content-type"],
        maxAge: cdk.Duration.hours(1),
      },
    });

    const route = (p: string, method: apigw.HttpMethod, fn: lambda.IFunction, id: string, authed: boolean) =>
      api.addRoutes({
        path: p,
        methods: [method],
        integration: new HttpLambdaIntegration(id, fn),
        ...(authed ? { authorizer } : {}),
      });

    route("/links", apigw.HttpMethod.POST, createLinkFn, "CreateLinkInt", true);
    route("/links", apigw.HttpMethod.GET, listLinksFn, "ListLinksInt", true);
    route("/links/{code}", apigw.HttpMethod.DELETE, deleteLinkFn, "DeleteLinkInt", true);
    route("/links/{code}/stats", apigw.HttpMethod.GET, statsFn, "StatsInt", true);
    const demoRoutes = [
      ...route("/demo/links", apigw.HttpMethod.GET, demoFn, "DemoLinksInt", false), // public, read-only
      ...route("/demo/links/{code}/stats", apigw.HttpMethod.GET, demoFn, "DemoStatsInt", false), // public, read-only
    ];
    route("/{code}", apigw.HttpMethod.GET, redirectFn, "RedirectInt", false); // public
    route("/", apigw.HttpMethod.GET, redirectFn, "RootInt", false); // public, sends people to the dashboard

    // Basic abuse protection until WAF is added.
    const stage = api.defaultStage?.node.defaultChild as apigw.CfnStage;
    stage.defaultRouteSettings = { throttlingRateLimit: 50, throttlingBurstLimit: 100 };
    // The public demo runs Athena queries, so it gets a much tighter limit.
    // routeSettings is passed to CloudFormation as raw JSON, so the keys must be PascalCase.
    stage.routeSettings = {
      "GET /demo/links": { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 },
      "GET /demo/links/{code}/stats": { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 5 },
    };
    // Route settings can only be applied to routes that already exist, so create the routes first.
    for (const r of demoRoutes) stage.addDependency(r.node.defaultChild as apigw.CfnRoute);

    // ---------- CloudFront in front of redirects ----------

    // Visitors hit the nearest CloudFront edge instead of going straight to Sydney.
    // CloudFront also tells us the visitor's country, which API Gateway alone can't.
    const apiHost = cdk.Fn.select(2, cdk.Fn.split("/", api.apiEndpoint));
    const linkHeaders = new cloudfront.OriginRequestPolicy(this, "LinkOriginRequestPolicy", {
      comment: "snip redirects: pass visitor details through to the API",
      // Not Host: API Gateway needs its own hostname.
      headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList(
        "User-Agent",
        "Referer",
        "CloudFront-Viewer-Country",
      ),
      queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.all(),
      cookieBehavior: cloudfront.OriginRequestCookieBehavior.none(),
    });

    const customDomain = props.domainName && props.certificateArn ? props.domainName : undefined;
    const linksCdn = new cloudfront.Distribution(this, "LinksDistribution", {
      comment: "snip short links",
      defaultBehavior: {
        origin: new origins.HttpOrigin(apiHost),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        // Never cache: every click has to reach the Lambda to be counted.
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: linkHeaders,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
      },
      ...(customDomain
        ? {
            domainNames: [customDomain],
            certificate: acm.Certificate.fromCertificateArn(this, "LinksCert", props.certificateArn!),
          }
        : {}),
    });

    const shortBaseUrl = customDomain ? `https://${customDomain}` : `https://${linksCdn.distributionDomainName}`;
    createLinkFn.addEnvironment("SHORT_BASE_URL", shortBaseUrl);
    listLinksFn.addEnvironment("SHORT_BASE_URL", shortBaseUrl);
    demoFn.addEnvironment("SHORT_BASE_URL", shortBaseUrl);

    // ---------- Deploy the dashboard ----------

    // The React app reads config.json at runtime, so the same build works in any account.
    const webDist = path.join(__dirname, "../web/dist");
    if (fs.existsSync(webDist)) {
      new s3deploy.BucketDeployment(this, "DeploySite", {
        destinationBucket: siteBucket,
        sources: [
          s3deploy.Source.asset(webDist),
          s3deploy.Source.jsonData("config.json", {
            apiUrl: api.apiEndpoint,
            region: this.region,
            userPoolId: userPool.userPoolId,
            clientId: webClient.userPoolClientId,
            cognitoDomain: userPoolDomain.baseUrl(),
          }),
        ],
        distribution: site,
        distributionPaths: ["/*"],
        // Keep old hashed JS/CSS files, so a browser holding a cached index.html still loads.
        prune: false,
      });
    } else {
      cdk.Annotations.of(this).addWarning("web/dist not found: run `npm run build:web` before deploying the dashboard.");
    }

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

    new cdk.CfnOutput(this, "DashboardUrl", { value: siteUrl });
    new cdk.CfnOutput(this, "ShortLinkBaseUrl", { value: shortBaseUrl });
    new cdk.CfnOutput(this, "LinksCloudFrontDomain", {
      value: linksCdn.distributionDomainName,
      description: "Point your custom domain's CNAME here",
    });
    new cdk.CfnOutput(this, "ApiUrl", { value: api.apiEndpoint });
    new cdk.CfnOutput(this, "TableName", { value: links.tableName });
    new cdk.CfnOutput(this, "AnalyticsBucketName", { value: analyticsBucket.bucketName });
    new cdk.CfnOutput(this, "UserPoolId", { value: userPool.userPoolId });
    new cdk.CfnOutput(this, "UserPoolClientId", { value: webClient.userPoolClientId });
    new cdk.CfnOutput(this, "CognitoDomain", { value: userPoolDomain.baseUrl() });
  }
}

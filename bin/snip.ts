#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { SnipStack } from "../lib/snip-stack";

const app = new cdk.App();

new SnipStack(app, "SnipStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? "ap-northeast-1",
  },
  // Optional: `cdk deploy -c alertEmail=you@example.com` adds a $5 monthly budget alert.
  alertEmail: app.node.tryGetContext("alertEmail"),
});

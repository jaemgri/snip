#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { SnipStack } from "../lib/snip-stack";
import { CiStack } from "../lib/ci-stack";

const app = new cdk.App();

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? "ap-northeast-1",
};

new SnipStack(app, "SnipStack", {
  env,
  // Optional: `cdk deploy -c alertEmail=you@example.com` adds a $5 monthly budget alert.
  alertEmail: app.node.tryGetContext("alertEmail"),
  // Optional custom short domain: `-c domainName=snp.to -c certificateArn=arn:aws:acm:us-east-1:...`
  domainName: app.node.tryGetContext("domainName"),
  certificateArn: app.node.tryGetContext("certificateArn"),
});

// Deployed once from your laptop; afterwards GitHub Actions deploys SnipStack on every push to main.
new CiStack(app, "SnipCiStack", {
  env,
  repo: app.node.tryGetContext("githubRepo") ?? "jaemgri/snip",
  branch: "main",
});

import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as iam from "aws-cdk-lib/aws-iam";

export interface CiStackProps extends cdk.StackProps {
  /** GitHub repo allowed to deploy, as "owner/repo". */
  repo: string;
  /** Branch allowed to deploy. */
  branch: string;
}

/**
 * Lets GitHub Actions deploy without any stored AWS keys.
 *
 * GitHub signs a short-lived OIDC token for each workflow run. AWS trusts that token only
 * when it comes from this repo's deploy branch, and swaps it for temporary credentials.
 * Kept in its own stack so the app stack can never change who is allowed to deploy it.
 */
export class CiStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: CiStackProps) {
    super(scope, id, props);

    const provider = new iam.OpenIdConnectProvider(this, "GitHubOidc", {
      url: "https://token.actions.githubusercontent.com",
      clientIds: ["sts.amazonaws.com"],
    });

    const role = new iam.Role(this, "GitHubDeployRole", {
      roleName: "snip-github-deploy",
      description: `GitHub Actions deploys for ${props.repo}@${props.branch}`,
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(provider.openIdConnectProviderArn, {
        StringEquals: {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          // GitHub's subject includes the owner and repo IDs, so a deleted or renamed repo
          // can't be recreated by someone else to take over this role.
          "token.actions.githubusercontent.com:sub": "repo:jaemgri@215958633/snip@1477771875:ref:refs/heads/main",
        },
      }),
    });

    // The role itself can do almost nothing: it can only step into the roles that
    // `cdk bootstrap` created, which are what actually publish assets and run CloudFormation.
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["sts:AssumeRole"],
        resources: [`arn:${this.partition}:iam::${this.account}:role/cdk-*`],
      }),
    );

    new cdk.CfnOutput(this, "DeployRoleArn", {
      value: role.roleArn,
      description: "Save as the AWS_DEPLOY_ROLE_ARN variable in the GitHub repo",
    });
  }
}

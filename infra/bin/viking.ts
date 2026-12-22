import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { App, Tags, Validations } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { acknowledgeAccepted } from '../lib/nag-acknowledgements.js';
import { PlatformStack } from '../lib/platform-stack.js';

const ACCOUNT = '147053416259'; // Viking-Prod (never the Superstar account)
const DOMAIN = 'viking.xolnet.in';
const HOSTED_ZONE_ID = 'Z08199293M5SCVHIJZS2Y';
const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '../..');

const app = new App();
// Infrastructure scan (spec §10): `npx cdk synth -c nag=true` reports AWS Solutions rule findings.
if (app.node.tryGetContext('nag') === 'true') Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
Tags.of(app).add('project', 'viking');
Tags.of(app).add('environment', 'prod');

// One stack in Mumbai. The us-east-1 pieces CloudFront needs (certificate, WAF ACL) are created
// from it through the ACM and WAF APIs, because the organization policy blocks CloudFormation there.
const platform = new PlatformStack(app, 'VikingPlatform', {
  env: { account: ACCOUNT, region: 'ap-south-1' },
  repoRoot,
  domainName: DOMAIN,
  hostedZoneId: HOSTED_ZONE_ID,
  description: 'Viking: network, database, auth, API and web hosting (ap-south-1)',
});
acknowledgeAccepted(platform);

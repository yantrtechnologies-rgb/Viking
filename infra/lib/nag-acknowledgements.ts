import { Validations, type Stack } from 'aws-cdk-lib';

/**
 * AWS Solutions (cdk-nag) findings that are accepted, each with the reason. Reviewed in Phase 6;
 * see docs/security/phase6-security-review.md. Anything not listed here fails the scan.
 */
export const ACCEPTED_FINDINGS: Array<{ id: string; reason: string }> = [
  { id: 'AwsSolutions-IAM4', reason: 'Lambda roles use AWSLambdaBasicExecutionRole (write to their own log groups only). Everything else is granted per resource.' },
  { id: 'AwsSolutions-IAM5', reason: 'Wildcards come from CDK grants scoped to one resource: objects in one bucket (bucket/*), indexes of one table (table/index/*), and the account\'s user pools for the token trigger (naming the pool would be a dependency cycle).' },
  { id: 'AwsSolutions-L1', reason: 'Functions run Node.js 24, the current long-term-support runtime; moving to a newer major is a planned upgrade, not a security gap.' },
  { id: 'AwsSolutions-APIG4', reason: 'Unauthenticated routes are /health and the GPS device and webhook endpoints, which authenticate in code with per-device or per-integration tokens (hashed at rest, constant-time compared).' },
  { id: 'AwsSolutions-APIG1', reason: 'The HTTP API has access logs. The WebSocket stage only carries live positions to signed-in viewers; its logs would need an account-wide API Gateway logging role.' },
  { id: 'AwsSolutions-COG1', reason: 'Passwords: at least 10 characters with upper and lower case and a number. A symbol rule adds little (ASVS favours length) and hurts drivers typing on phones.' },
  { id: 'AwsSolutions-COG2', reason: 'Two-step sign-in is enforced by the API for every account that can move money or manage users, and for platform admins. Drivers and helpers are not forced to use an authenticator app.' },
  { id: 'AwsSolutions-COG8', reason: 'Cognito Plus (threat protection) costs per active user; to be reviewed with the pilot numbers. Sign-in throttling and lockout come with the base tier.' },
  { id: 'AwsSolutions-RDS3', reason: 'Single-AZ database accepted in the approved design (gap G15): restore from point-in-time backup, RTO 30-60 minutes. Multi-AZ is a one-line change when the fleet grows.' },
  { id: 'AwsSolutions-RDS11', reason: 'The database is in isolated subnets with no internet route and a security group open only to the Lambda functions; a non-default port adds nothing.' },
  { id: 'AwsSolutions-SMG4', reason: 'Automatic rotation needs a rotation function that reaches Secrets Manager, i.e. a NAT gateway or interface endpoint, which the design rules out. The database password is rotated by redeploying; the sealing key cannot rotate without re-sealing stored integration secrets.' },
  { id: 'AwsSolutions-SQS3', reason: 'The flagged queues are themselves the dead-letter queues.' },
  { id: 'AwsSolutions-DDB3', reason: 'The outbox table holds events for at most 7 days and is rebuilt from the database; the tracking and telemetry tables have point-in-time recovery.' },
  { id: 'AwsSolutions-S1', reason: 'Bucket access is private (CloudFront origin access control and presigned URLs); server access logs add cost without a reviewer. To revisit with CloudTrail data events if needed.' },
  { id: 'AwsSolutions-CFR1', reason: 'No geographic restriction: owners and managers sign in while travelling, and the site is only the app shell.' },
  { id: 'AwsSolutions-CFR3', reason: 'The web distribution serves the static app; API calls, which carry data, are logged on the API.' },
];

export function acknowledgeAccepted(stack: Stack): void {
  for (const a of ACCEPTED_FINDINGS) Validations.of(stack).acknowledge(a);
}

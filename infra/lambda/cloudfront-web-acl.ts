/**
 * Custom resource: manages a CLOUDFRONT-scope WAF web ACL in us-east-1 from a stack in
 * ap-south-1. The organization's region policy blocks CloudFormation in us-east-1 but
 * allows the WAF API there, so the ACL is created through the API instead of a stack.
 */
import {
  CreateWebACLCommand,
  DeleteWebACLCommand,
  GetWebACLCommand,
  ListWebACLsCommand,
  UpdateWebACLCommand,
  WAFNonexistentItemException,
  WAFV2Client,
  type Rule,
} from '@aws-sdk/client-wafv2';
import type { CloudFormationCustomResourceEvent } from 'aws-lambda';

const waf = new WAFV2Client({ region: 'us-east-1' });
const SCOPE = 'CLOUDFRONT';

const visibility = (metricName: string) => ({
  SampledRequestsEnabled: true,
  CloudWatchMetricsEnabled: true,
  MetricName: metricName,
});

function rules(rateLimit: number): Rule[] {
  const managed = (Name: string, Priority: number): Rule => ({
    Name,
    Priority,
    OverrideAction: { None: {} },
    Statement: { ManagedRuleGroupStatement: { VendorName: 'AWS', Name } },
    VisibilityConfig: visibility(Name),
  });
  return [
    managed('AWSManagedRulesAmazonIpReputationList', 0),
    managed('AWSManagedRulesCommonRuleSet', 1),
    managed('AWSManagedRulesKnownBadInputsRuleSet', 2),
    {
      Name: 'RateLimitPerIp',
      Priority: 3,
      Action: { Block: {} },
      Statement: { RateBasedStatement: { Limit: rateLimit, AggregateKeyType: 'IP' } },
      VisibilityConfig: visibility('rate-limit'),
    },
  ];
}

async function findByName(name: string) {
  let marker: string | undefined;
  do {
    const page = await waf.send(new ListWebACLsCommand({ Scope: SCOPE, NextMarker: marker, Limit: 100 }));
    const hit = page.WebACLs?.find((a) => a.Name === name);
    if (hit) return hit;
    marker = page.NextMarker;
  } while (marker);
  return undefined;
}

export async function handler(event: CloudFormationCustomResourceEvent) {
  const name = String(event.ResourceProperties.Name);
  const rateLimit = Number(event.ResourceProperties.RateLimit ?? 2000);

  if (event.RequestType === 'Delete') {
    const existing = await findByName(name);
    if (existing?.Id) {
      try {
        const current = await waf.send(new GetWebACLCommand({ Scope: SCOPE, Name: name, Id: existing.Id }));
        await waf.send(new DeleteWebACLCommand({ Scope: SCOPE, Name: name, Id: existing.Id, LockToken: current.LockToken }));
      } catch (err) {
        if (!(err instanceof WAFNonexistentItemException)) throw err;
      }
    }
    return { PhysicalResourceId: event.PhysicalResourceId };
  }

  const existing = await findByName(name);
  if (existing?.Id) {
    const current = await waf.send(new GetWebACLCommand({ Scope: SCOPE, Name: name, Id: existing.Id }));
    await waf.send(
      new UpdateWebACLCommand({
        Scope: SCOPE,
        Name: name,
        Id: existing.Id,
        LockToken: current.LockToken,
        DefaultAction: { Allow: {} },
        Rules: rules(rateLimit),
        VisibilityConfig: visibility(name),
      }),
    );
    return { PhysicalResourceId: existing.ARN, Data: { Arn: existing.ARN } };
  }
  const created = await waf.send(
    new CreateWebACLCommand({
      Scope: SCOPE,
      Name: name,
      Description: 'Viking web application firewall for CloudFront',
      DefaultAction: { Allow: {} },
      Rules: rules(rateLimit),
      VisibilityConfig: visibility(name),
    }),
  );
  return { PhysicalResourceId: created.Summary!.ARN, Data: { Arn: created.Summary!.ARN } };
}

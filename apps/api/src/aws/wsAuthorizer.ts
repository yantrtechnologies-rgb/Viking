/**
 * WebSocket $connect authorizer (outside the VPC): verifies the Cognito ID token passed as
 * ?token=... (browsers cannot set headers on WebSocket requests) and hands the verified
 * identity to the connect handler, which checks the user and permissions in PostgreSQL.
 */
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { APIGatewayRequestAuthorizerEvent, APIGatewayAuthorizerResult } from 'aws-lambda';

const verifier = CognitoJwtVerifier.create({
  userPoolId: process.env.USER_POOL_ID as string,
  clientId: process.env.USER_POOL_CLIENT_ID as string,
  tokenUse: 'id',
});

export async function handler(event: APIGatewayRequestAuthorizerEvent): Promise<APIGatewayAuthorizerResult> {
  const token = event.queryStringParameters?.token;
  if (!token) throw new Error('Unauthorized');
  try {
    const claims = await verifier.verify(token);
    const groups = (claims['cognito:groups'] as string[] | undefined) ?? [];
    return {
      principalId: claims.sub,
      policyDocument: {
        Version: '2012-10-17',
        Statement: [{ Action: 'execute-api:Invoke', Effect: 'Allow', Resource: event.methodArn }],
      },
      context: {
        sub: claims.sub,
        email: String(claims.email ?? ''),
        tenantId: String(claims['custom:tenant_id'] ?? ''),
        platformAdmin: groups.includes('platform-admin') ? 'yes' : 'no',
      },
    };
  } catch {
    throw new Error('Unauthorized'); // API Gateway turns this into 401
  }
}

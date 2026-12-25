/**
 * Starts the one-time demo loader (see demoLoader.ts). Runs outside the VPC, where it can
 * read the RDS-managed master secret, and passes it to the in-VPC loader in the invocation
 * payload, the same way migrations get it. Invoked by hand, once:
 *
 *   { "emails": { "owner": "...", "ops": "...", "accounts": "...", "vendor": "..." } }
 */
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { NodeHttpHandler } from '@smithy/node-http-handler';

export async function handler(event: { emails?: unknown }): Promise<unknown> {
  const secret = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: process.env.DB_SECRET_ARN }));
  const s = JSON.parse(secret.SecretString ?? '{}') as { host: string; port: number; dbname?: string; username: string; password: string };
  // The load takes minutes: wait for it instead of giving up and starting a second one.
  const lambda = new LambdaClient({ maxAttempts: 1, requestHandler: new NodeHttpHandler({ requestTimeout: 14 * 60_000 }) });
  const res = await lambda.send(
    new InvokeCommand({
      FunctionName: process.env.LOADER_FUNCTION,
      Payload: Buffer.from(
        JSON.stringify({ host: s.host, port: s.port, dbname: s.dbname ?? process.env.DB_NAME, username: s.username, password: s.password, emails: event?.emails }),
      ),
    }),
  );
  const body = res.Payload ? JSON.parse(Buffer.from(res.Payload).toString('utf8')) : null;
  if (res.FunctionError) throw new Error(`Demo load failed: ${body?.errorMessage ?? res.FunctionError}`);
  return body;
}

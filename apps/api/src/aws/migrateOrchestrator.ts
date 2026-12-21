/**
 * Runs outside the VPC on every deployment (CDK trigger): reads the RDS-managed master
 * secret and invokes the in-VPC migration function synchronously. Fails the deployment
 * if a migration fails, so a broken schema never ships silently.
 */
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

export async function handler(): Promise<{ applied: string[] }> {
  const secret = await new SecretsManagerClient({}).send(
    new GetSecretValueCommand({ SecretId: process.env.DB_SECRET_ARN }),
  );
  const s = JSON.parse(secret.SecretString ?? '{}') as {
    host: string;
    port: number;
    dbname?: string;
    username: string;
    password: string;
  };
  const res = await new LambdaClient({}).send(
    new InvokeCommand({
      FunctionName: process.env.MIGRATE_FUNCTION,
      Payload: Buffer.from(
        JSON.stringify({
          host: s.host,
          port: s.port,
          dbname: s.dbname ?? process.env.DB_NAME,
          username: s.username,
          password: s.password,
        }),
      ),
    }),
  );
  const body = res.Payload ? JSON.parse(Buffer.from(res.Payload).toString('utf8')) : null;
  if (res.FunctionError) {
    throw new Error(`Database migration failed: ${body?.errorMessage ?? res.FunctionError}`);
  }
  console.log(JSON.stringify({ level: 'info', msg: 'migration run complete', applied: body?.applied }));
  return body;
}

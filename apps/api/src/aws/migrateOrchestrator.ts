/**
 * Runs outside the VPC on every deployment (CDK trigger): reads the RDS-managed master
 * secret and invokes the in-VPC migration function synchronously. Fails the deployment
 * if a migration fails, so a broken schema never ships silently.
 */
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

/**
 * Restore drill (docs/runbooks/restore-drill.md): invoke by hand with
 * { "drill": true } to count rows in the live database, or
 * { "drill": true, "restoreHost": "<restored endpoint>" } to count them in a restored copy.
 * Drill runs never migrate. The deployment trigger sends neither field.
 */
interface DrillRequest {
  drill?: boolean;
  restoreHost?: string;
}

export async function handler(event: DrillRequest = {}): Promise<unknown> {
  const drill = event?.drill === true;
  if (event?.restoreHost && !/^[a-z0-9-]+\.[a-z0-9]+\.ap-south-1\.rds\.amazonaws\.com$/.test(event.restoreHost)) {
    throw new Error('restoreHost must be an RDS endpoint in ap-south-1');
  }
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
          host: drill && event.restoreHost ? event.restoreHost : s.host,
          port: s.port,
          dbname: s.dbname ?? process.env.DB_NAME,
          username: s.username,
          password: s.password,
          verify: drill,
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

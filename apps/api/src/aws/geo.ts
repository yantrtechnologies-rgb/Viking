/**
 * Place search and route planning for the office screens. Runs outside the private network
 * (the business API has no internet access) and touches no company data; API Gateway lets
 * only signed-in office users (web app tokens) through, with a tight rate limit of its own.
 */
import { handle } from '@hono/aws-lambda';
import { Hono } from 'hono';
import { AppError, type ErrorCode } from '@viking/domain';
import { toResponse } from '../http.js';
import { geoRoutes } from '../routes/geo.js';
import { awsGeoProvider } from './geoProvider.js';

const app = new Hono();
app.onError((err, c) => {
  const { status, body } = toResponse(err);
  if (status >= 500) console.error(JSON.stringify({ level: 'error', msg: 'geo request failed', path: c.req.path, err: String((err as Error)?.stack ?? err) }));
  return c.json(body, status as 400);
});
app.notFound((c) => c.json({ error: 'NOT_FOUND', message: 'Not found' }, 404));
const CODES = new Set<string>(['UNAUTHENTICATED', 'FORBIDDEN', 'LIMIT_REACHED', 'TENANT_SUSPENDED', 'MFA_REQUIRED']);
app.route(
  '/v1',
  geoRoutes(
    () => awsGeoProvider,
    // The business API decides: permission, two-step sign-in, company status and the daily cap.
    // Anything but a clear yes refuses the lookup, so a fault there can never mean free use.
    async (c, kind) => {
      const res = await fetch(`${process.env.CORE_API_URL}/v1/geo-quota`, {
        method: 'POST',
        headers: { authorization: c.req.header('authorization') ?? '', 'content-type': 'application/json' },
        body: JSON.stringify({ kind }),
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) return;
      const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
      if (body?.error && CODES.has(body.error)) throw new AppError(body.error as ErrorCode, body.message ?? 'Not allowed');
      throw new Error(`geo-quota check failed with ${res.status}`);
    },
  ),
);

export const handler = handle(app);

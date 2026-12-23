/**
 * Place search and route planning for the office screens. Runs outside the private network
 * (the business API has no internet access) and touches no company data; API Gateway lets
 * only signed-in office users (web app tokens) through, with a tight rate limit of its own.
 */
import { handle } from '@hono/aws-lambda';
import { Hono } from 'hono';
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
app.route('/v1', geoRoutes(() => awsGeoProvider));

export const handler = handle(app);

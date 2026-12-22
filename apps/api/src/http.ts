import type { Context } from 'hono';
import { z } from 'zod';
import { AppError } from '@viking/domain';

export async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError('VALIDATION', 'Request body must be JSON');
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new AppError(
      'VALIDATION',
      'Invalid request',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}

const uuid = z.uuid();
export function idParam(c: Context, name = 'id'): string {
  const v = c.req.param(name);
  if (!uuid.safeParse(v).success) throw new AppError('NOT_FOUND', 'Not found');
  return v as string;
}

/** PostgreSQL error code, looking through driver wrappers (Drizzle wraps the original error). */
export function pgCode(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 5 && e; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * Runs an idempotent write; if a concurrent retry with the same key committed first (unique
 * violation), runs it once more so this caller gets the replayed result instead of an error.
 */
export async function onceOnly<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (pgCode(err) === '23505') return run();
    throw err;
  }
}

export function toResponse(err: unknown): { status: number; body: Record<string, unknown> } {
  if (err instanceof AppError) {
    return { status: err.status, body: { error: err.code, message: err.message, details: err.details } };
  }
  switch (pgCode(err)) {
    case '23505':
      return { status: 409, body: { error: 'CONFLICT', message: 'A record with these details already exists' } };
    case '23503':
      return { status: 400, body: { error: 'VALIDATION', message: 'A referenced record does not exist' } };
    case '23514':
      return { status: 400, body: { error: 'VALIDATION', message: 'A value is outside the allowed range' } };
    case '42501':
      return { status: 403, body: { error: 'FORBIDDEN', message: 'Not allowed' } };
    default:
      return { status: 500, body: { error: 'INTERNAL', message: 'Something went wrong' } };
  }
}

/** Optimistic locking: updates must name the version they read. */
export function assertFound<T>(row: T | undefined, what: string): T {
  if (!row) throw new AppError('NOT_FOUND', `${what} not found`);
  return row;
}

import { fetchAuthSession } from 'aws-amplify/auth';
import { getConfig } from './config';
import { isLocalDemo, localToken } from './devAuth';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Array<{ path: string; message: string }>,
  ) {
    super(message);
  }
}

/** Where the ID token comes from: the staff app (Amplify) or the driver app (PIN session). */
let tokenProvider: () => Promise<string | undefined> = async () => (isLocalDemo() ? localToken() : (await fetchAuthSession()).tokens?.idToken?.toString());
/** The current staff token (for the live map's connection). */
export const currentToken = () => tokenProvider();
export function setTokenProvider(fn: () => Promise<string | undefined>) {
  tokenProvider = fn;
}

/** Calls the Viking API with the Cognito ID token (the API's JWT authorizer expects it). */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await tokenProvider();
  if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.');
  const res = await fetch(`${getConfig().apiUrl}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data.error ?? 'ERROR', data.message ?? `Request failed (${res.status})`, data.details);
  }
  return data as T;
}

/** Turns an API validation error into per-field messages for forms. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || !err.details) return {};
  return Object.fromEntries(err.details.map((d) => [d.path, d.message]));
}

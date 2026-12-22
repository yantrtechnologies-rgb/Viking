import { driverLoginEmail } from '@viking/domain';
import { getConfig } from './config';

/**
 * Driver app sign-in: Employee ID + PIN through Cognito's custom challenge, called
 * directly (two small JSON requests), with the session kept on the phone so drivers stay
 * signed in for up to 90 days. The phone's own random ID goes with every attempt: the
 * login is tied to the first phone that signs in with it.
 */
const SESSION_KEY = 'viking.driver.session';
const DEVICE_KEY = 'viking.driver.device';

interface DriverSession {
  login: string;
  idToken: string;
  refreshToken: string;
  /** Epoch ms when the ID token stops working. */
  expiresAt: number;
}

export class SignInError extends Error {}

export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

function region(): string {
  return getConfig().userPoolId.split('_')[0]!;
}

async function cognito<T>(target: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(getConfig().cognitoEndpoint ?? `https://cognito-idp.${region()}.amazonaws.com/`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${target}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new SignInError('No internet connection. Move to a place with signal and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as T & { __type?: string; message?: string };
  if (!res.ok) {
    const type = String(data.__type ?? '');
    if (type.includes('NotAuthorized') || type.includes('UserNotFound') || type.includes('CodeMismatch')) {
      throw new SignInError(
        'Wrong company code, Employee ID or PIN. After 5 wrong PINs the login is locked for 30 minutes. If you changed phones or forgot your PIN, ask your office for a new PIN.',
      );
    }
    if (type.includes('TooManyRequests') || type.includes('LimitExceeded')) throw new SignInError('Too many attempts. Wait a few minutes and try again.');
    throw new SignInError(data.message || 'Sign-in failed. Try again.');
  }
  return data;
}

interface AuthResult {
  AuthenticationResult?: { IdToken: string; RefreshToken?: string; ExpiresIn: number };
  ChallengeName?: string;
  Session?: string;
}

function read(): DriverSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as DriverSession) : null;
  } catch {
    return null;
  }
}

function save(s: DriverSession) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(s));
}

export function isSignedIn(): boolean {
  return read() !== null;
}

export async function signIn(companyCode: string, employeeCode: string, pin: string): Promise<void> {
  const clientId = getConfig().driverClientId;
  if (!clientId) throw new SignInError('The driver app is not set up yet on this site.');
  const login = driverLoginEmail(companyCode, employeeCode);
  const meta = { deviceId: deviceId() };
  const start = await cognito<AuthResult>('InitiateAuth', { AuthFlow: 'CUSTOM_AUTH', ClientId: clientId, AuthParameters: { USERNAME: login }, ClientMetadata: meta });
  if (start.ChallengeName !== 'CUSTOM_CHALLENGE' || !start.Session) throw new SignInError('Sign-in failed. Try again.');
  const answer = await cognito<AuthResult>('RespondToAuthChallenge', {
    ChallengeName: 'CUSTOM_CHALLENGE',
    ClientId: clientId,
    Session: start.Session,
    ChallengeResponses: { USERNAME: login, ANSWER: pin },
    ClientMetadata: meta,
  });
  const r = answer.AuthenticationResult;
  if (!r?.RefreshToken) {
    // Cognito asks again after a wrong answer; the app starts afresh instead.
    throw new SignInError(
      'Wrong company code, Employee ID or PIN, or this login is tied to another phone. After 5 wrong PINs the login is locked for 30 minutes. Your office can give you a new PIN.',
    );
  }
  save({ login, idToken: r.IdToken, refreshToken: r.RefreshToken, expiresAt: Date.now() + r.ExpiresIn * 1000 });
}

let refreshing: Promise<string | undefined> | null = null;

/** A working ID token, refreshed when it is about to expire; undefined once signed out. */
export async function driverIdToken(): Promise<string | undefined> {
  const s = read();
  if (!s) return undefined;
  if (s.expiresAt - Date.now() > 120_000) return s.idToken;
  refreshing ??= (async () => {
    try {
      const r = await cognito<AuthResult>('InitiateAuth', {
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        ClientId: getConfig().driverClientId,
        AuthParameters: { REFRESH_TOKEN: s.refreshToken },
      });
      const a = r.AuthenticationResult;
      if (!a) throw new SignInError('Session ended');
      save({ ...s, idToken: a.IdToken, expiresAt: Date.now() + a.ExpiresIn * 1000 });
      return a.IdToken;
    } catch (err) {
      // No signal: keep the session and let the request fail as offline.
      if (err instanceof SignInError && err.message.startsWith('No internet')) return s.idToken;
      localStorage.removeItem(SESSION_KEY);
      return undefined;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Signs out on this phone. The phone keeps its ID, so the same driver can sign in again. */
export function driverSignOut() {
  localStorage.removeItem(SESSION_KEY);
}

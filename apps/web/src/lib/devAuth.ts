import { getConfig } from './config';

/**
 * Sign-in for Viking running on a developer's computer with demo data (apps/api/scripts/local.ts).
 * Only active when the local server's config.json lists demo people; the deployed config never
 * does, and the AWS API would refuse these tokens anyway.
 */
const KEY = 'viking.local.person';

export const isLocalDemo = () => !!getConfig().devPeople?.length;

export function localToken(): string | undefined {
  return localStorage.getItem(KEY) ?? undefined;
}

export function chooseLocalPerson(token: string) {
  localStorage.setItem(KEY, token);
}

export function leaveLocalPerson() {
  localStorage.removeItem(KEY);
}

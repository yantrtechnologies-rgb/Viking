import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchAuthSession, signOut } from 'aws-amplify/auth';
import { createContext, useContext, type ReactNode } from 'react';
import type { Permission } from '@viking/domain';
import { api } from './api';
import type { Me } from './types';

interface SessionValue {
  me: Me;
  can: (p: Permission) => boolean;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

/** Loads who the signed-in user is from the API; null while signed out. */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const s = await fetchAuthSession();
      if (!s.tokens?.idToken) return null;
      return api<Me>('/v1/me');
    },
    staleTime: 60_000,
    retry: false,
  });
}

export function SessionProvider({ me, children, onSignOut }: { me: Me; children: ReactNode; onSignOut?: () => Promise<void> }) {
  const qc = useQueryClient();
  const set = new Set(me.permissions);
  const value: SessionValue = {
    me,
    can: (p) => set.has(p),
    signOut: async () => {
      if (onSignOut) {
        await onSignOut();
        qc.clear();
        return;
      }
      await signOut();
      qc.clear();
      window.location.assign('/');
    },
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

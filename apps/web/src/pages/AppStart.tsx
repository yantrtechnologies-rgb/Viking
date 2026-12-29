import { useEffect, useState } from 'react';
import { ChevronRight, Truck, Building2 } from 'lucide-react';
import { isSignedIn } from '../lib/driverAuth';

/** An office or fleet-owner sign-in already kept on this phone (the real site, or the local demo). */
function officeSignedIn(): boolean {
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) ?? '';
    if (key === 'viking.local.person' || (key.startsWith('CognitoIdentityServiceProvider.') && key.endsWith('.idToken'))) return true;
  }
  return false;
}

/**
 * The first screen of the phone app. Someone already signed in goes straight to their own
 * side of Viking; anyone else chooses which sign-in is theirs.
 */
export function AppStart() {
  const [choose, setChoose] = useState(false);
  useEffect(() => {
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    if (isSignedIn()) location.replace('/driver');
    else if (officeSignedIn()) location.replace('/');
    else setChoose(true);
  }, []);
  if (!choose) return null;
  return (
    <main className="mx-auto flex min-h-dvh max-w-[440px] flex-col justify-center gap-8 px-5 py-10">
      <div>
        <p className="font-plate text-[34px] font-bold leading-none tracking-[0.02em]">Viking</p>
        <div className="mt-2 h-[4px] w-12 bg-marigold" aria-hidden />
        <h1 className="mt-6 text-[24px] font-semibold leading-tight">Who is signing in?</h1>
      </div>
      <nav aria-label="Sign-in" className="flex flex-col gap-3">
        <Choice href="/driver" icon={<Truck aria-hidden size={26} />} title="Driver" detail="Sign in with the Employee ID and PIN from your office." />
        <Choice href="/" icon={<Building2 aria-hidden size={26} />} title="Office or fleet owner" detail="Sign in with your email and password." />
      </nav>
      <a href="/privacy" className="text-[14px] text-muted underline">
        Privacy policy
      </a>
    </main>
  );
}

function Choice({ href, icon, title, detail }: { href: string; icon: React.ReactNode; title: string; detail: string }) {
  return (
    <a href={href} className="flex min-h-[88px] items-center gap-4 rounded-[10px] border border-rule bg-surface px-4 py-4 text-ink no-underline active:bg-route-tint">
      <span className="text-route">{icon}</span>
      <span className="flex-1">
        <span className="block text-[19px] font-semibold">{title}</span>
        <span className="mt-0.5 block text-[15px] text-muted">{detail}</span>
      </span>
      <ChevronRight aria-hidden size={22} className="text-muted" />
    </a>
  );
}

import { fetchMFAPreference, setUpTOTP, signOut, updateMFAPreference, verifyTOTPSetup } from 'aws-amplify/auth';
import QRCode from 'qrcode';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, ErrorNote, Field, Input, Loading } from '../components/ui';

/**
 * Shown to accounts that handle money, accounts or user access until they set up an
 * authenticator app. From then on every sign-in asks for the app's 6-digit code.
 */
export function MfaSetup({ email }: { email: string | null }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let live = true;
    // Already set up (this session is from before it): nothing to scan, just sign in again.
    fetchMFAPreference()
      .then((pref) => {
        if (pref.enabled?.includes('TOTP')) {
          if (live) setDone(true);
          return null;
        }
        return setUpTOTP();
      })
      .then(async (d) => {
        if (!d) return;
        const uri = d.getSetupUri('Viking', email ?? undefined).toString();
        const img = await QRCode.toDataURL(uri, { margin: 1, width: 220 });
        if (live) {
          setSecret(d.sharedSecret);
          setQr(img);
        }
      })
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [email]);

  async function confirm(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await verifyTOTPSetup({ code: code.trim() });
      await updateMFAPreference({ totp: 'PREFERRED' });
      // Sessions opened before this moment (this one included) do not count as two-step:
      // only a new sign-in, which asks for the code, does.
      setDone(true);
    } catch (err) {
      const name = (err as { name?: string })?.name;
      setError(name === 'CodeMismatchException' || name === 'EnableSoftwareTokenMFAException' ? new Error('That code is not correct. Check the time on your phone and try the newest code.') : err);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="mx-auto flex max-w-[520px] flex-col gap-5 px-6 py-16">
        <p className="font-plate text-[24px] font-bold">Viking</p>
        <h1 className="text-[26px] font-semibold">Two-step sign-in is on</h1>
        <p className="text-[15px]">
          Sign in again to continue. From now on Viking asks for the 6-digit code from your authenticator app each time, and any other device that was signed in to your account has been signed out.
        </p>
        <Button className="h-10 self-start" onClick={() => signOut().then(() => location.assign('/'))}>Sign in again</Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[520px] flex-col gap-5 px-6 py-16">
      <p className="font-plate text-[24px] font-bold">Viking</p>
      <h1 className="text-[26px] font-semibold">Set up two-step sign-in</h1>
      <p className="text-[15px]">
        Your account can issue invoices, record payments, approve settlements or manage users, so it needs a second step at sign-in. Use an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator.
      </p>
      {!qr && !error ? <Loading label="Preparing" /> : null}
      {qr ? (
        <form className="flex flex-col gap-4" onSubmit={confirm}>
          <ol className="flex list-decimal flex-col gap-3 pl-5 text-[15px]">
            <li>In the app, add an account and scan this code.</li>
            <li className="list-none -ml-5">
              <img src={qr} alt="QR code to add Viking to your authenticator app" width={220} height={220} className="border border-rule" />
              <p className="mt-2 text-[13px] text-muted">
                Can't scan? Enter this key instead: <code className="select-all break-all font-mono text-[13px] text-ink">{secret}</code>
              </p>
            </li>
            <li>Enter the 6-digit code the app shows for Viking.</li>
          </ol>
          <Field label="Code">
            {(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required value={code} onChange={(e) => setCode(e.target.value)} />}
          </Field>
          <ErrorNote error={error} />
          <Button type="submit" busy={busy} className="h-10">Turn on two-step sign-in</Button>
        </form>
      ) : error ? (
        <ErrorNote error={error} />
      ) : null}
      <button type="button" className="self-start text-[14px] text-route hover:underline" onClick={() => signOut().then(() => location.assign('/'))}>
        Sign out
      </button>
    </div>
  );
}

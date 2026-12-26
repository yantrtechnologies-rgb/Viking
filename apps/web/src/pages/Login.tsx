import { useQueryClient } from '@tanstack/react-query';
import { confirmResetPassword, confirmSignIn, resetPassword, signIn, signOut } from 'aws-amplify/auth';
import { useState, type FormEvent } from 'react';
import { Button, ErrorNote, Field, Input, Plate } from '../components/ui';

type Step = 'signIn' | 'newPassword' | 'code' | 'forgot' | 'reset';

const PASSWORD_HINT = 'At least 10 characters with upper and lower case letters and a number.';

function friendly(err: unknown): Error {
  const name = (err as { name?: string })?.name;
  const map: Record<string, string> = {
    NotAuthorizedException: 'The email or password is not correct.',
    UserNotFoundException: 'The email or password is not correct.',
    CodeMismatchException: 'That code is not correct. Check it and try again.',
    ExpiredCodeException: 'That code has expired. Request a new one.',
    InvalidPasswordException: PASSWORD_HINT,
    LimitExceededException: 'Too many attempts. Wait a few minutes and try again.',
    PasswordResetRequiredException: 'You need to reset your password before signing in.',
  };
  return new Error((name && map[name]) || (err as Error)?.message || 'Sign-in failed.');
}

export function Login() {
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function advance(next: Awaited<ReturnType<typeof signIn>>['nextStep']) {
    switch (next.signInStep) {
      case 'DONE':
        await qc.invalidateQueries({ queryKey: ['me'] });
        return;
      case 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED':
        setStep('newPassword');
        return;
      case 'CONFIRM_SIGN_IN_WITH_TOTP_CODE':
        setStep('code');
        return;
      default:
        throw new Error(`This sign-in step is not supported yet (${next.signInStep}). Contact your administrator.`);
    }
  }

  async function run(e: FormEvent, fn: () => Promise<void>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setError(friendly(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh md:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-ink p-12 text-white md:flex">
        <p className="font-plate text-[26px] font-bold tracking-[0.02em]">Viking</p>
        <div className="max-w-[30ch]">
          <Plate reg="OD02VK0001" size="lg" />
          <p className="mt-8 text-[34px] font-semibold leading-[1.15] tracking-[-0.01em]">
            Every truck, trip and rupee in one place.
          </p>
          <p className="mt-4 text-[17px] leading-relaxed text-[#b9c1cc]">
            Fleet, cargo, fuel and billing for transport companies and the owners whose trucks they run.
          </p>
        </div>
        <div className="h-[3px] w-24 bg-marigold" aria-hidden />
      </section>

      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-[380px]">
          <p className="mb-8 font-plate text-[24px] font-bold md:hidden">Viking</p>

          {step === 'signIn' && (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) =>
                run(e, async () => {
                  await signOut().catch(() => undefined);
                  const res = await signIn({ username: email.trim().toLowerCase(), password });
                  await advance(res.nextStep);
                })
              }
            >
              <h1 className="text-[26px] font-semibold">Sign in</h1>
              {notice ? <p className="bg-route-tint px-3 py-2 text-[14px] text-route">{notice}</p> : null}
              <Field label="Email">
                {(id) => <Input id={id} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />}
              </Field>
              <Field label="Password">
                {(id) => (
                  <Input id={id} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
                )}
              </Field>
              <ErrorNote error={error} />
              <Button type="submit" busy={busy} className="mt-2 h-10">
                Sign in
              </Button>
              <button type="button" className="self-start text-[14px] text-route hover:underline" onClick={() => { setError(null); setStep('forgot'); }}>
                Forgot your password?
              </button>
              <p className="mt-6 text-[14px] text-muted">
                New here? Your company administrator sends you an invitation email with a temporary password.
              </p>
              <p className="text-[14px] text-muted">
                Driver or helper?{' '}
                <a href="/driver" className="text-route underline">
                  Open the driver app
                </a>{' '}
                and sign in with your Employee ID and PIN.
              </p>
              <p className="text-[14px] text-muted">
                <a href="/privacy" className="underline">
                  Privacy policy
                </a>
              </p>
            </form>
          )}

          {step === 'newPassword' && (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) =>
                run(e, async () => {
                  const res = await confirmSignIn({ challengeResponse: newPassword });
                  await advance(res.nextStep);
                })
              }
            >
              <h1 className="text-[26px] font-semibold">Choose your password</h1>
              <p className="text-[15px] text-muted">You signed in with a temporary password. Set your own to continue.</p>
              <Field label="New password" hint={PASSWORD_HINT}>
                {(id, d) => (
                  <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" required minLength={10} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                )}
              </Field>
              <ErrorNote error={error} />
              <Button type="submit" busy={busy} className="h-10">
                Save password and continue
              </Button>
            </form>
          )}

          {step === 'code' && (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) =>
                run(e, async () => {
                  const res = await confirmSignIn({ challengeResponse: code.trim() });
                  await advance(res.nextStep);
                })
              }
            >
              <h1 className="text-[26px] font-semibold">Enter your code</h1>
              <p className="text-[15px] text-muted">Open your authenticator app and enter the 6-digit code for Viking.</p>
              <Field label="Code">
                {(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required value={code} onChange={(e) => setCode(e.target.value)} />}
              </Field>
              <ErrorNote error={error} />
              <Button type="submit" busy={busy} className="h-10">
                Verify
              </Button>
            </form>
          )}

          {step === 'forgot' && (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) =>
                run(e, async () => {
                  await resetPassword({ username: email.trim().toLowerCase() });
                  setStep('reset');
                })
              }
            >
              <h1 className="text-[26px] font-semibold">Reset your password</h1>
              <p className="text-[15px] text-muted">We will email you a code to set a new password.</p>
              <Field label="Email">
                {(id) => <Input id={id} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />}
              </Field>
              <ErrorNote error={error} />
              <Button type="submit" busy={busy} className="h-10">
                Email me a code
              </Button>
              <button type="button" className="self-start text-[14px] text-route hover:underline" onClick={() => setStep('signIn')}>
                Back to sign in
              </button>
            </form>
          )}

          {step === 'reset' && (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) =>
                run(e, async () => {
                  await confirmResetPassword({ username: email.trim().toLowerCase(), confirmationCode: code.trim(), newPassword });
                  setPassword('');
                  setCode('');
                  setStep('signIn');
                  setNotice('Password changed. Sign in with your new password.');
                })
              }
            >
              <h1 className="text-[26px] font-semibold">Set a new password</h1>
              <p className="text-[15px] text-muted">Enter the code we emailed to {email}.</p>
              <Field label="Code">
                {(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />}
              </Field>
              <Field label="New password" hint={PASSWORD_HINT}>
                {(id, d) => (
                  <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" required minLength={10} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                )}
              </Field>
              <ErrorNote error={error} />
              <Button type="submit" busy={busy} className="h-10">
                Change password
              </Button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}

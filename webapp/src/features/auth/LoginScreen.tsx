// Sign-in: the user's own api_id/api_hash (from my.telegram.org), then QR
// login or phone + code (+ 2FA password). Nothing typed here is logged.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import type { TelegramConnection } from '../../tg/client';
import { parseApiCredentials, type ApiCredentials } from '../../tg/settingsStore';
import { QrCode } from './QrCode';

type Step =
  | { s: 'credentials' }
  | { s: 'method' }
  | { s: 'qr'; url: string | null; scanned: boolean }
  | { s: 'phone' }
  | { s: 'code'; phone: string; hash: string }
  | { s: 'password'; hint: string | null; from: 'qr' | 'phone' };

function errorText(e: unknown): string {
  const text = (e as { text?: unknown } | null)?.text;
  if (typeof text === 'string') {
    if (text === 'PHONE_CODE_INVALID') return 'That code is not right. Check it and try again.';
    if (text === 'PASSWORD_HASH_INVALID') return 'Wrong password.';
    if (text === 'PHONE_NUMBER_INVALID') return 'That phone number is not valid.';
    if (text === 'API_ID_INVALID') return 'Telegram rejected this api_id / api_hash.';
    if (text.startsWith('FLOOD_WAIT')) return 'Too many attempts. Wait a bit and try again.';
    return `Telegram error: ${text}`;
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}

function Card({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <img className="logo" src="/logo.svg" alt="" />
        <h1>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
        {children}
      </div>
    </div>
  );
}

export function LoginScreen({
  hasCredentials,
  connection,
  connect,
  onSignedIn,
  disabledReason,
}: {
  hasCredentials: boolean;
  connection: TelegramConnection | null;
  /** Saves the credentials and starts the Telegram worker. */
  connect: (creds: ApiCredentials) => Promise<TelegramConnection>;
  onSignedIn: () => void;
  /** Set in fixture mode: the screens render but nothing is sent. */
  disabledReason?: string;
}) {
  const [step, setStep] = useState<Step>(hasCredentials && connection ? { s: 'method' } : { s: 'credentials' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const conn = useRef<TelegramConnection | null>(connection);
  const passwordResolver = useRef<((p: string) => void) | null>(null);
  const qrAbort = useRef<AbortController | null>(null);

  useEffect(() => () => qrAbort.current?.abort(), []);

  const run = async (fn: () => Promise<void>) => {
    if (disabledReason) {
      setError(disabledReason);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const field = (e: FormEvent<HTMLFormElement>, name: string) =>
    String(new FormData(e.currentTarget).get(name) ?? '');

  if (step.s === 'credentials') {
    return (
      <Card
        title="Connect TeleVault"
        lead={
          <>
            TeleVault uses your own Telegram API keys. Create them at{' '}
            <a href="https://my.telegram.org/apps" target="_blank" rel="noreferrer noopener">
              my.telegram.org
            </a>{' '}
            and paste them here. They stay in this browser.
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const creds = parseApiCredentials(field(e, 'api_id'), field(e, 'api_hash'));
            if (!creds) {
              setError('api_id is a number and api_hash is 32 hex characters.');
              return;
            }
            void run(async () => {
              conn.current = await connect(creds);
              const state = await conn.current.sessionState();
              if (state === 'authorized') onSignedIn();
              else setStep({ s: 'method' });
            });
          }}
        >
          <div className="field">
            <label htmlFor="api_id">api_id</label>
            <input id="api_id" name="api_id" inputMode="numeric" autoComplete="off" required />
          </div>
          <div className="field">
            <label htmlFor="api_hash">api_hash</label>
            <input id="api_hash" name="api_hash" autoComplete="off" spellCheck={false} required />
          </div>
          {error && <p className="error">{error}</p>}
          <div className="auth-actions">
            <button className="btn" type="submit" disabled={busy}>
              Continue
            </button>
          </div>
        </form>
      </Card>
    );
  }

  if (step.s === 'method') {
    const startQr = () =>
      run(async () => {
        const c = conn.current!;
        qrAbort.current?.abort();
        const abort = new AbortController();
        qrAbort.current = abort;
        setStep({ s: 'qr', url: null, scanned: false });
        try {
          await c.signInQr({
            onUrl: (url) => setStep({ s: 'qr', url, scanned: false }),
            onScanned: () => setStep((st) => (st.s === 'qr' ? { ...st, scanned: true } : st)),
            password: async () => {
              const hint = await c.passwordHint().catch(() => null);
              setStep({ s: 'password', hint, from: 'qr' });
              return new Promise<string>((resolve) => {
                passwordResolver.current = resolve;
              });
            },
            onInvalidPassword: () => setError('Wrong password.'),
            signal: abort.signal,
          });
          onSignedIn();
        } catch (e) {
          if (!abort.signal.aborted) {
            setStep({ s: 'method' });
            throw e;
          }
        }
      });
    return (
      <Card title="Sign in to Telegram" lead="Use the Telegram app on your phone, or your phone number.">
        {error && <p className="error">{error}</p>}
        <div className="auth-actions">
          <button className="btn" type="button" onClick={() => void startQr()} disabled={busy}>
            Sign in with QR code
          </button>
          <button className="btn secondary" type="button" onClick={() => setStep({ s: 'phone' })} disabled={busy}>
            Sign in with phone number
          </button>
          <button className="btn text" type="button" onClick={() => setStep({ s: 'credentials' })}>
            Change API keys
          </button>
        </div>
      </Card>
    );
  }

  if (step.s === 'qr') {
    return (
      <Card title="Scan with Telegram" lead={step.scanned ? 'Scanned. Finishing sign-in...' : undefined}>
        <div className="qr-box">{step.url ? <QrCode value={step.url} /> : null}</div>
        <ol className="qr-steps">
          <li>Open Telegram on your phone.</li>
          <li>Go to Settings, Devices, Link Desktop Device.</li>
          <li>Point your phone at this code.</li>
        </ol>
        {error && <p className="error">{error}</p>}
        <div className="auth-actions">
          <button
            className="btn text"
            type="button"
            onClick={() => {
              qrAbort.current?.abort();
              setStep({ s: 'method' });
            }}
          >
            Back
          </button>
        </div>
      </Card>
    );
  }

  if (step.s === 'phone') {
    return (
      <Card title="Your phone number" lead="Telegram will send you a login code.">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const phone = field(e, 'phone').replace(/[\s()-]/g, '');
            void run(async () => {
              const r = await conn.current!.sendCode(phone);
              if ('user' in r) onSignedIn();
              else setStep({ s: 'code', phone, hash: r.phoneCodeHash });
            });
          }}
        >
          <div className="field">
            <label htmlFor="phone">Phone number, with country code</label>
            <input id="phone" name="phone" type="tel" autoComplete="tel" placeholder="+1 555 123 4567" required />
          </div>
          {error && <p className="error">{error}</p>}
          <div className="auth-actions">
            <button className="btn" type="submit" disabled={busy}>
              Send code
            </button>
            <button className="btn text" type="button" onClick={() => setStep({ s: 'method' })}>
              Back
            </button>
          </div>
        </form>
      </Card>
    );
  }

  if (step.s === 'code') {
    return (
      <Card title="Enter the code" lead="Check Telegram (or SMS) for the login code.">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const code = field(e, 'code').trim();
            void run(async () => {
              const r = await conn.current!.signIn(step.phone, step.hash, code);
              if (r === 'password_needed') {
                const hint = await conn.current!.passwordHint().catch(() => null);
                setStep({ s: 'password', hint, from: 'phone' });
              } else {
                onSignedIn();
              }
            });
          }}
        >
          <div className="field">
            <label htmlFor="code">Code</label>
            <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" required />
          </div>
          {error && <p className="error">{error}</p>}
          <div className="auth-actions">
            <button className="btn" type="submit" disabled={busy}>
              Sign in
            </button>
          </div>
        </form>
      </Card>
    );
  }

  return (
    <Card title="Two-step verification" lead={step.hint ? `Hint: ${step.hint}` : 'Enter your Telegram cloud password.'}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const password = field(e, 'password');
          if (step.from === 'qr') {
            setError(null);
            passwordResolver.current?.(password);
            return;
          }
          void run(async () => {
            await conn.current!.checkPassword(password);
            onSignedIn();
          });
        }}
      >
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
        </div>
        {error && <p className="error">{error}</p>}
        <div className="auth-actions">
          <button className="btn" type="submit" disabled={busy && step.from === 'phone'}>
            Continue
          </button>
        </div>
      </form>
    </Card>
  );
}

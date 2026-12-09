// The page side of the Telegram connection. Starts the MTProto worker with the
// user's own api credentials and exposes the few operations the M0 client
// needs: session check, QR login, phone + code (+ 2FA) login, log out, and
// the read-only index load.
//
// Policy carried over from the Android app: offline is never "logged out".
// Only a confirmed 401 from Telegram ends the session.

import { TelegramClient, TelegramWorkerPort, type User } from '@mtcute/web';

import { loadIndex, type LoadedIndex } from '../core/index/indexRemote';
import { mtcuteIndexRpc } from './indexRpc';
import { isHandshakeReply, type WorkerInitMessage } from './protocol';
import {
  clearPersistedIndexId,
  loadPersistedIndexId,
  savePersistedIndexId,
  type ApiCredentials,
} from './settingsStore';

export const APP_VERSION = '0.0.1-web';

export type SessionState = 'authorized' | 'unauthorized' | 'offline';

export interface SignedInUser {
  id: number;
  displayName: string;
}

const toUser = (u: User): SignedInUser => ({ id: u.id, displayName: u.displayName });

/** The RPC error text, when [e] is an MTProto error. */
function rpcText(e: unknown): string | null {
  const t = (e as { text?: unknown } | null)?.text;
  return typeof t === 'string' ? t : null;
}

function rpcCode(e: unknown): number | null {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'number' ? c : null;
}

function browserName(): string {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Browser';
}

function waitForHandshake(worker: Worker, init: WorkerInitMessage): Promise<void> {
  return new Promise((resolve, reject) => {
    const onMessage = (e: MessageEvent) => {
      if (!isHandshakeReply(e.data)) return;
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      if (e.data.tv === 'ready') resolve();
      else reject(new Error(e.data.error));
    };
    const onError = (e: ErrorEvent) => {
      worker.removeEventListener('message', onMessage);
      reject(new Error(e.message || 'Telegram worker failed to start'));
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage(init);
  });
}

export class TelegramConnection {
  private constructor(
    readonly tg: TelegramClient,
    private readonly worker: Worker,
  ) {}

  /** Spawns the MTProto worker and connects the page to it. */
  static async start(creds: ApiCredentials): Promise<TelegramConnection> {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'televault-mtproto' });
    await waitForHandshake(worker, {
      tv: 'init',
      apiId: creds.apiId,
      apiHash: creds.apiHash,
      deviceModel: `TeleVault Web (${browserName()})`,
      systemVersion: navigator.platform || 'web',
      appVersion: APP_VERSION,
    });
    const port = new TelegramWorkerPort({ worker });
    const tg = new TelegramClient({ client: port });
    return new TelegramConnection(tg, worker);
  }

  /**
   * Whether this browser holds a usable session. A network failure while
   * checking is 'offline' (the session is kept), never 'unauthorized'.
   */
  async sessionState(): Promise<SessionState> {
    const cached = await this.tg.storage.self.fetch();
    if (cached === null) return 'unauthorized';
    try {
      await this.tg.getMe();
      return 'authorized';
    } catch (e) {
      return rpcCode(e) === 401 ? 'unauthorized' : 'offline';
    }
  }

  /**
   * QR login. [onUrl] receives the `tg://login?token=...` URL to render as a
   * QR code (it changes every ~30 s). [password] is asked only when the
   * account has 2FA.
   */
  async signInQr(params: {
    onUrl: (url: string, expires: Date) => void;
    onScanned?: () => void;
    password: () => Promise<string>;
    onInvalidPassword?: () => void;
    signal?: AbortSignal;
  }): Promise<SignedInUser> {
    const user = await this.tg.signInQr({
      onUrlUpdated: params.onUrl,
      onQrScanned: params.onScanned,
      password: params.password,
      invalidPasswordCallback: params.onInvalidPassword,
      abortSignal: params.signal,
    });
    return toUser(user);
  }

  /** Step 1 of phone login. Returns the code hash, or the user when already signed in. */
  async sendCode(phone: string): Promise<{ phoneCodeHash: string } | { user: SignedInUser }> {
    const res = await this.tg.sendCode({ phone });
    if ('phoneCodeHash' in res) return { phoneCodeHash: res.phoneCodeHash };
    return { user: toUser(res) };
  }

  /** Step 2 of phone login. 'password_needed' means the account has 2FA (step 3). */
  async signIn(phone: string, phoneCodeHash: string, code: string): Promise<SignedInUser | 'password_needed'> {
    try {
      return toUser(await this.tg.signIn({ phone, phoneCodeHash, phoneCode: code }));
    } catch (e) {
      if (rpcText(e) === 'SESSION_PASSWORD_NEEDED') return 'password_needed';
      throw e;
    }
  }

  /** Step 3 of phone login (2FA). */
  async checkPassword(password: string): Promise<SignedInUser> {
    return toUser(await this.tg.checkPassword(password));
  }

  async passwordHint(): Promise<string | null> {
    return this.tg.getPasswordHint();
  }

  /**
   * Finds and reads the vault index (read-only). Remembers the index message
   * id in this browser, like the Android app, so the next lookup is direct.
   */
  async loadIndex(): Promise<LoadedIndex> {
    const persistedId = (await loadPersistedIndexId()) ?? null;
    const result = await loadIndex(mtcuteIndexRpc(this.tg), { persistedId });
    if (result.clearPersisted) await clearPersistedIndexId();
    if (result.messageId !== null) await savePersistedIndexId(result.messageId);
    return result;
  }

  /**
   * Ends this browser's Telegram session (auth.logOut). This logs the browser
   * out; it does not touch any message.
   */
  async logOut(): Promise<void> {
    await this.tg.logOut();
  }

  /** Stops the worker. The session stays in IndexedDB. */
  async close(): Promise<void> {
    try {
      await this.tg.disconnect();
    } finally {
      this.worker.terminate();
    }
  }
}

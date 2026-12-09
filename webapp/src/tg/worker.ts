// Dedicated Web Worker that owns the MTProto connection: WebSocket transport,
// Wasm AES-IGE/SHA and the session storage (IndexedDB) all run here, off the
// UI thread. The page talks to it through mtcute's TelegramWorkerPort.
//
// Startup: the page posts a WorkerInitMessage with the user's own api_id /
// api_hash; only then is the client created and mounted.

import { BaseTelegramClient, TelegramWorker } from '@mtcute/web';

import { SESSION_DB_NAME, type WorkerHandshakeReply, type WorkerInitMessage } from './protocol';

interface WorkerScope {
  addEventListener(type: 'message', fn: (e: MessageEvent) => void): void;
  removeEventListener(type: 'message', fn: (e: MessageEvent) => void): void;
  postMessage(message: unknown): void;
}

const scope = self as unknown as WorkerScope;

function isInit(data: unknown): data is WorkerInitMessage {
  const d = data as Partial<WorkerInitMessage> | null;
  return typeof d === 'object' && d !== null && d.tv === 'init' && typeof d.apiId === 'number' && typeof d.apiHash === 'string';
}

function onInit(e: MessageEvent): void {
  if (!isInit(e.data)) return;
  scope.removeEventListener('message', onInit);
  const init = e.data;
  let reply: WorkerHandshakeReply;
  try {
    const client = new BaseTelegramClient({
      apiId: init.apiId,
      apiHash: init.apiHash,
      storage: SESSION_DB_NAME,
      initConnectionOptions: {
        deviceModel: init.deviceModel,
        systemVersion: init.systemVersion,
        appVersion: init.appVersion,
      },
    });
    new TelegramWorker({ client }).mount();
    reply = { tv: 'ready' };
  } catch (err) {
    reply = { tv: 'failed', error: err instanceof Error ? err.message : String(err) };
  }
  scope.postMessage(reply);
}

scope.addEventListener('message', onInit);

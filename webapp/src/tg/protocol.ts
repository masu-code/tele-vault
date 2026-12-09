// Handshake between the page and the MTProto worker, sent before mtcute's own
// worker protocol takes over the channel. The worker cannot create its client
// before it knows the user's api_id/api_hash, which are entered at runtime.

export const SESSION_DB_NAME = 'televault-session';

export interface WorkerInitMessage {
  tv: 'init';
  apiId: number;
  apiHash: string;
  deviceModel: string;
  systemVersion: string;
  appVersion: string;
}

export interface WorkerReadyMessage {
  tv: 'ready';
}

export interface WorkerFailedMessage {
  tv: 'failed';
  error: string;
}

export type WorkerHandshakeReply = WorkerReadyMessage | WorkerFailedMessage;

export function isHandshakeReply(data: unknown): data is WorkerHandshakeReply {
  return typeof data === 'object' && data !== null && ((data as { tv?: unknown }).tv === 'ready' || (data as { tv?: unknown }).tv === 'failed');
}

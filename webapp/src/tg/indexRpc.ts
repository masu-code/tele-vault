// IndexLookupRpc over mtcute's high-level client. Read-only calls only:
// messages.search, messages.getMessages, messages.getHistory, upload.getFile.

import { RawDocument, type Message, type TelegramClient } from '@mtcute/web';

import { INDEX_MARKER, type IndexLookupRpc, type IndexMessage } from '../core/index/indexRemote';

function toIndexMessage(m: Message): IndexMessage<RawDocument> {
  if (m.isService) return { id: m.id, text: '', document: null };
  const media = m.media;
  const doc = media instanceof RawDocument ? media : null;
  return {
    id: m.id,
    text: m.text,
    document: doc ? { id: doc.raw.id.toString(), size: doc.fileSize ?? 0, handle: doc } : null,
  };
}

export function mtcuteIndexRpc(tg: TelegramClient): IndexLookupRpc<RawDocument> {
  return {
    async search() {
      const page = await tg.searchMessages({
        chatId: 'me',
        query: INDEX_MARKER,
        filter: { _: 'inputMessagesFilterDocument' },
        limit: 100,
      });
      return page.map(toIndexMessage);
    },
    async getMessage(id) {
      const msgs = await tg.getMessages('me', [id]);
      return msgs.filter((m): m is Message => m !== null).map(toIndexMessage);
    },
    async history(offsetId) {
      const page = await tg.getHistory('me', {
        limit: 100,
        ...(offsetId > 0 ? { offset: { id: offsetId, date: 0 } } : {}),
      });
      return page.map(toIndexMessage);
    },
    download(doc) {
      return tg.downloadAsBuffer(doc);
    },
  };
}

// VaultSource backed by Telegram. M0 shows the index read from Saved
// Messages with ThumbHash placeholders; thumbnails (TVTP packs, server
// thumbs) and originals arrive in M1.
import type { VaultSource } from '../app/vault';
import { decodeIndex } from '../core/formats';
import type { LoadedIndex } from '../core/index/indexRemote';
import type { TelegramConnection } from './client';

export function telegramVault(conn: TelegramConnection, loaded: LoadedIndex, onLoggedOut: () => void): VaultSource {
  const notices: string[] = [];
  if (loaded.kind === 'none') notices.push('No TeleVault index was found in this account yet.');
  if (loaded.kind === 'legacy') notices.push('This vault still uses the old text-message index; open the Android app once to upgrade it.');
  if (loaded.otherSnapshotIds.length > 0) {
    notices.push(
      `${loaded.otherSnapshotIds.length} older index snapshot(s) exist. Open the Android app once to merge them; the web shows the current one only.`,
    );
  }
  if (loaded.index && !loaded.index.roundTripExact) {
    notices.push('Note: this index could not be re-encoded byte-for-byte (read-only, no effect yet).');
  }
  return {
    mode: 'telegram',
    index: loaded.index ?? decodeIndex('{}'),
    async thumbnailUrl() {
      return null;
    },
    async viewerUrl() {
      return null;
    },
    notice: notices.length > 0 ? notices.join(' ') : null,
    async logOut() {
      await conn.logOut();
      onLoggedOut();
    },
  };
}

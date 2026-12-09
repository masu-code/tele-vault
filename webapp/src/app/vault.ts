// What the screens read: the decoded index plus a thumbnail source. Two
// implementations: fixture mode (src/fixtures) and Telegram (src/tg).
import { createContext, useContext } from 'react';

import type { VaultIndex } from '../core/formats';

export interface VaultSource {
  mode: 'fixtures' | 'telegram';
  index: VaultIndex;
  /** Object URL of the best available thumbnail; null when none yet (placeholder stays). */
  thumbnailUrl(fileId: string): Promise<string | null>;
  /** Image for the viewer; null when only the placeholder is available. */
  viewerUrl(fileId: string): Promise<string | null>;
  /** Short status for the user (e.g. forked index snapshots), if any. */
  notice: string | null;
  /** Ends the session (Telegram mode only). */
  logOut?: () => Promise<void>;
}

export const VaultContext = createContext<VaultSource | null>(null);

export function useVault(): VaultSource {
  const v = useContext(VaultContext);
  if (!v) throw new Error('useVault outside VaultContext');
  return v;
}

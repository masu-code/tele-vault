import { useEffect, useState } from 'react';

import { useVault } from '../../app/vault';

/** The vault's thumbnail URL for [fileId]; null until (or unless) it is available. */
export function useThumbnailUrl(fileId: string): string | null {
  const vault = useVault();
  const [state, setState] = useState<{ id: string; url: string | null }>({ id: fileId, url: null });
  useEffect(() => {
    let alive = true;
    vault.thumbnailUrl(fileId).then(
      (url) => alive && setState({ id: fileId, url }),
      () => alive && setState({ id: fileId, url: null }),
    );
    return () => {
      alive = false;
    };
  }, [vault, fileId]);
  return state.id === fileId ? state.url : null;
}

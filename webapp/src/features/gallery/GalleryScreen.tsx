import { useMemo } from 'react';

import { galleryItems, groupByMonth } from '../../core/formats';
import { navigate } from '../../app/router';
import { useVault } from '../../app/vault';
import { Page } from '../../app/Shell';
import { MediaGrid } from './MediaGrid';

/** Gallery (non-archived media) or Archive, grouped by capture month. */
export function GalleryScreen({ archived = false }: { archived?: boolean }) {
  const { index } = useVault();
  const items = useMemo(() => galleryItems(index, { archived }), [index, archived]);
  const groups = useMemo(() => groupByMonth(items), [items]);
  return (
    <Page title={archived ? 'Archive' : 'Gallery'} meta={`${items.length} items`}>
      <MediaGrid
        groups={groups}
        onOpen={(item) => navigate({ name: 'viewer', id: item.file.id, list: archived ? 'archive' : 'gallery' })}
        empty={archived ? 'Nothing archived.' : 'No photos or videos in this vault yet.'}
      />
    </Page>
  );
}

import { useMemo } from 'react';

import { cloudCaptureMs, filesByIds, type FileItemView, type MonthGroup } from '../../core/formats';
import { navigate } from '../../app/router';
import { Page } from '../../app/Shell';
import { useVault } from '../../app/vault';
import { AlbumIcon } from '../../ui/icons';
import { MediaGrid } from '../gallery/MediaGrid';
import { previewDataUrl } from '../gallery/previewImage';
import { useThumbnailUrl } from '../gallery/useThumbnailUrl';

/** Album members shown in Albums: archived files are hidden, as on Android. */
function members(files: FileItemView[]) {
  return files.filter((f) => !f.archived);
}

function Cover({ file }: { file: FileItemView | undefined }) {
  const url = useThumbnailUrl(file?.id ?? '');
  const placeholder = previewDataUrl(file?.preview ?? null);
  if (!file) return <AlbumIcon />;
  return <>{(url ?? placeholder) && <img src={url ?? placeholder!} alt="" />}</>;
}

export function AlbumsScreen() {
  const { index } = useVault();
  return (
    <Page title="Albums" meta={`${index.albums.length} albums`}>
      <div className="content padded">
        {index.albums.length === 0 ? (
          <div className="empty-state">No albums yet.</div>
        ) : (
          <div className="album-grid">
            {index.albums.map((a) => {
              const files = members(filesByIds(index, a.fileIds));
              return (
                <button key={a.id} type="button" className="album-card" onClick={() => navigate({ name: 'album', id: a.id })}>
                  <div className="album-cover">
                    <Cover file={files[0]} />
                  </div>
                  <div className="album-name">{a.name}</div>
                  <div className="album-count">{files.length} items</div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Page>
  );
}

export function AlbumScreen({ id }: { id: string }) {
  const { index } = useVault();
  const album = index.albums.find((a) => a.id === id);
  const groups = useMemo(() => {
    if (!album) return [];
    const items = members(filesByIds(index, album.fileIds)).map((file) => ({
      file,
      captureMs: cloudCaptureMs(file),
      isVideo: file.mimeType.startsWith('video/'),
    }));
    // Album order as stored; one section without a month header.
    const single: MonthGroup = { key: `album-${album.id}`, year: 0, month: 0, items };
    return items.length > 0 ? [single] : [];
  }, [index, album]);
  if (!album) {
    return (
      <Page title="Album" back={{ name: 'albums' }}>
        <div className="empty-state">This album does not exist.</div>
      </Page>
    );
  }
  return (
    <Page title={album.name} meta={`${groups[0]?.items.length ?? 0} items`} back={{ name: 'albums' }}>
      <MediaGrid
        groups={groups}
        showHeaders={false}
        onOpen={(item) => navigate({ name: 'viewer', id: item.file.id, list: `album:${album.id}` })}
        empty="This album is empty."
      />
    </Page>
  );
}

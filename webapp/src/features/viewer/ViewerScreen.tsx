// Full-window viewer with keyboard navigation (Left/Right, Esc). M0 shows
// the best image the vault source has (fixture: the pack thumbnail); the
// original download and video playback arrive in M1.
import { useEffect, useMemo, useState } from 'react';

import { cloudCaptureMs, filesByIds, galleryItems, type FileItemView } from '../../core/formats';
import { navigate, type Route } from '../../app/router';
import { useVault } from '../../app/vault';
import { formatBytes, formatDateTime } from '../../ui/format';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from '../../ui/icons';
import { previewDataUrl } from '../gallery/previewImage';

function backRoute(list: string): Route {
  if (list === 'archive') return { name: 'archive' };
  if (list.startsWith('album:')) return { name: 'album', id: list.slice(6) };
  return { name: 'gallery' };
}

export function ViewerScreen({ id, list }: { id: string; list: string }) {
  const vault = useVault();
  const { index } = vault;

  const sequence = useMemo<FileItemView[]>(() => {
    if (list.startsWith('album:')) {
      const album = index.albums.find((a) => a.id === list.slice(6));
      return album ? filesByIds(index, album.fileIds).filter((f) => !f.archived) : [];
    }
    return galleryItems(index, { archived: list === 'archive' }).map((i) => i.file);
  }, [index, list]);

  const pos = sequence.findIndex((f) => f.id === id);
  const file = pos >= 0 ? sequence[pos] : index.files.find((f) => f.id === id);
  const prev = pos > 0 ? sequence[pos - 1] : null;
  const next = pos >= 0 && pos < sequence.length - 1 ? sequence[pos + 1] : null;

  const [image, setImage] = useState<{ id: string; url: string | null }>({ id, url: null });
  useEffect(() => {
    let alive = true;
    vault.viewerUrl(id).then(
      (url) => alive && setImage({ id, url }),
      () => alive && setImage({ id, url: null }),
    );
    return () => {
      alive = false;
    };
  }, [vault, id]);

  useEffect(() => {
    const go = (f: FileItemView | null) => f && navigate({ name: 'viewer', id: f.id, list });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') go(prev);
      else if (e.key === 'ArrowRight') go(next);
      else if (e.key === 'Escape') navigate(backRoute(list));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prev, next, list]);

  if (!file) {
    return (
      <div className="viewer">
        <div className="center">This item is not in the vault.</div>
      </div>
    );
  }

  const placeholder = previewDataUrl(file.preview);
  const url = image.id === id ? image.url : null;
  const isVideo = file.mimeType.startsWith('video/');

  return (
    <div className="viewer" role="dialog" aria-label="Viewer">
      <div className="viewer-stage">
        {placeholder && <img className="layer placeholder" src={placeholder} alt="" />}
        {url && <img className="layer" src={url} alt="" />}
        {isVideo && <div className="video-note">Video playback arrives in a later version.</div>}
        <button type="button" className="icon-btn viewer-close" onClick={() => navigate(backRoute(list))} aria-label="Close">
          <CloseIcon />
        </button>
        <button
          type="button"
          className="viewer-nav prev"
          disabled={!prev}
          onClick={() => prev && navigate({ name: 'viewer', id: prev.id, list })}
          aria-label="Previous"
        >
          <ChevronLeftIcon />
        </button>
        <button
          type="button"
          className="viewer-nav next"
          disabled={!next}
          onClick={() => next && navigate({ name: 'viewer', id: next.id, list })}
          aria-label="Next"
        >
          <ChevronRightIcon />
        </button>
      </div>
      <aside className="viewer-info">
        <h2>{file.name}</h2>
        <dl>
          <dt>Taken</dt>
          <dd>{formatDateTime(cloudCaptureMs(file))}</dd>
          <dt>Uploaded</dt>
          <dd>{formatDateTime(file.createdAtMs)}</dd>
          <dt>Size</dt>
          <dd>{formatBytes(file.totalSize)}</dd>
          <dt>Type</dt>
          <dd>{file.mimeType}</dd>
          <dt>Parts</dt>
          <dd>{file.parts.length}</dd>
          {pos >= 0 && (
            <>
              <dt>Position</dt>
              <dd>
                {pos + 1} of {sequence.length}
              </dd>
            </>
          )}
        </dl>
        <p style={{ marginTop: 20 }}>
          <button type="button" className="btn secondary" disabled title="Arrives in a later version">
            Download original
          </button>
        </p>
      </aside>
    </div>
  );
}

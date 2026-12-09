// One grid tile: the ThumbHash placeholder immediately, then the real
// thumbnail fading in once the vault source provides it.
import { useState } from 'react';

import type { FileItemView } from '../../core/formats';
import { VideoIcon } from '../../ui/icons';
import { previewColor, previewDataUrl } from './previewImage';
import { useThumbnailUrl } from './useThumbnailUrl';

export function Thumb({
  file,
  size,
  isVideo,
  onOpen,
}: {
  file: FileItemView;
  size: number;
  isVideo: boolean;
  onOpen: () => void;
}) {
  const url = useThumbnailUrl(file.id);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const placeholder = previewDataUrl(file.preview);
  return (
    <button
      type="button"
      className="tile"
      style={{ width: size, height: size, background: previewColor(file.preview) }}
      onClick={onOpen}
      aria-label={isVideo ? 'Open video' : 'Open photo'}
    >
      {placeholder && <img className="placeholder" src={placeholder} alt="" draggable={false} />}
      {url && (
        <img
          className={`thumb${loadedUrl === url ? ' loaded' : ''}`}
          src={url}
          alt=""
          draggable={false}
          decoding="async"
          onLoad={() => setLoadedUrl(url)}
        />
      )}
      {isVideo && (
        <span className="badge">
          <VideoIcon />
        </span>
      )}
    </button>
  );
}

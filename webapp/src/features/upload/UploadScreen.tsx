// Upload drop zone: UI only, disabled in this milestone. Dropped or picked
// files are NOT read, kept or sent anywhere; the page only shows that
// uploads are not available yet.
import { useState } from 'react';

import { Page } from '../../app/Shell';
import { UploadIcon } from '../../ui/icons';

export const UPLOADS_ENABLED = false;

export function UploadScreen() {
  const [dragging, setDragging] = useState(false);
  const [rejected, setRejected] = useState(false);
  return (
    <Page title="Upload">
      <div className="content padded">
        <div
          className={`dropzone${dragging ? ' dragging' : ''}`}
          aria-disabled={!UPLOADS_ENABLED}
          onDragEnter={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            setRejected(true);
          }}
        >
          <UploadIcon />
          <h2>Drop photos, videos or files here</h2>
          <p>They go to your own Telegram Saved Messages and appear in TeleVault on every device.</p>
          <p>
            <label>
              <input type="file" multiple disabled={!UPLOADS_ENABLED} hidden />
              <span className="btn" aria-disabled="true" style={{ opacity: 0.45, cursor: 'not-allowed' }}>
                Choose files
              </span>
            </label>
          </p>
          <p className="soon">
            {rejected
              ? 'Uploading from the web is not available yet. Nothing was uploaded.'
              : 'Uploading from the web arrives in a later version.'}
          </p>
        </div>
      </div>
    </Page>
  );
}

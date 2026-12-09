// Folder explorer over the index (folders exist only in the index).
import { filesIn, foldersIn, isMedia, type FolderView } from '../../core/formats';
import { navigate } from '../../app/router';
import { Page } from '../../app/Shell';
import { useVault } from '../../app/vault';
import { formatBytes, formatDate } from '../../ui/format';
import { FileIcon, FolderIcon, PhotoIcon } from '../../ui/icons';

function pathTo(folders: readonly FolderView[], id: string | null): FolderView[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out: FolderView[] = [];
  const seen = new Set<string>();
  let cur = id ? byId.get(id) : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}

export function FilesScreen({ folderId }: { folderId: string | null }) {
  const { index } = useVault();
  const folders = foldersIn(index, folderId);
  const files = filesIn(index, folderId);
  const path = pathTo(index.folders, folderId);
  const current = path[path.length - 1];
  return (
    <Page
      title={current?.name ?? 'Files'}
      meta={`${folders.length} folders, ${files.length} files`}
      back={folderId ? { name: 'files', folderId: current?.parentId ?? null } : undefined}
    >
      <div className="content padded">
        <nav className="crumbs" aria-label="Folder path">
          {path.length === 0 ? (
            <span className="current">All files</span>
          ) : (
            <button type="button" onClick={() => navigate({ name: 'files', folderId: null })}>
              All files
            </button>
          )}
          {path.map((f, i) => (
            <span key={f.id}>
              {' / '}
              {i === path.length - 1 ? (
                <span className="current">{f.name}</span>
              ) : (
                <button type="button" onClick={() => navigate({ name: 'files', folderId: f.id })}>
                  {f.name}
                </button>
              )}
            </span>
          ))}
        </nav>
        {folders.length + files.length === 0 ? (
          <div className="empty-state">This folder is empty.</div>
        ) : (
          <ul className="file-list">
            {folders.map((f) => (
              <li
                key={f.id}
                className="file-row clickable"
                onClick={() => navigate({ name: 'files', folderId: f.id })}
                onKeyDown={(e) => e.key === 'Enter' && navigate({ name: 'files', folderId: f.id })}
                tabIndex={0}
              >
                <span className="icon">
                  <FolderIcon />
                </span>
                <span className="name">{f.name}</span>
                <span className="sub">Folder</span>
                <span className="sub date" />
              </li>
            ))}
            {files.map((f) => {
              const media = isMedia(f) && !f.archived;
              const open = () => media && navigate({ name: 'viewer', id: f.id, list: 'gallery' });
              return (
                <li
                  key={f.id}
                  className={`file-row${media ? ' clickable' : ''}`}
                  onClick={open}
                  onKeyDown={(e) => e.key === 'Enter' && open()}
                  tabIndex={media ? 0 : -1}
                >
                  <span className="icon">{isMedia(f) ? <PhotoIcon /> : <FileIcon />}</span>
                  <span className="name">
                    {f.name}
                    {f.archived ? ' (archived)' : ''}
                  </span>
                  <span className="sub">{formatBytes(f.totalSize)}</span>
                  <span className="sub date">{formatDate(f.createdAtMs)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Page>
  );
}

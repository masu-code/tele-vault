// App frame: sidebar navigation (Gallery, Albums, Files, Archive, Upload) and
// a page header, matching the Android app's sections.
import type { ReactNode } from 'react';

import { href, navigate, type Route } from './router';
import { useVault } from './vault';
import { AlbumIcon, ArchiveIcon, BackIcon, FolderIcon, LogoutIcon, PhotoIcon, UploadIcon } from '../ui/icons';

const NAV: { route: Route; label: string; Icon: () => ReactNode; match: Route['name'][] }[] = [
  { route: { name: 'gallery' }, label: 'Gallery', Icon: PhotoIcon, match: ['gallery'] },
  { route: { name: 'albums' }, label: 'Albums', Icon: AlbumIcon, match: ['albums', 'album'] },
  { route: { name: 'files', folderId: null }, label: 'Files', Icon: FolderIcon, match: ['files'] },
  { route: { name: 'archive' }, label: 'Archive', Icon: ArchiveIcon, match: ['archive'] },
  { route: { name: 'upload' }, label: 'Upload', Icon: UploadIcon, match: ['upload'] },
];

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  const vault = useVault();
  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Sections">
        <div className="brand">
          <img src="/logo.svg" alt="" />
          <span>TeleVault</span>
        </div>
        {NAV.map(({ route: r, label, Icon, match }) => (
          <a key={label} href={href(r)} className={`nav-item${match.includes(route.name) ? ' active' : ''}`}>
            <Icon />
            <span>{label}</span>
          </a>
        ))}
        <div className="sidebar-foot">
          {vault.mode === 'fixtures' && <div className="mode-badge">FIXTURE MODE</div>}
          <div>
            {vault.index.files.length} files · read-only
          </div>
          {vault.logOut && (
            <button type="button" className="nav-item" style={{ marginTop: 8, paddingLeft: 0 }} onClick={() => void vault.logOut?.()}>
              <LogoutIcon />
              <span>Log out this browser</span>
            </button>
          )}
        </div>
      </nav>
      <main className="main">
        {vault.notice && <div className="notice">{vault.notice}</div>}
        {children}
      </main>
    </div>
  );
}

export function Page({
  title,
  meta,
  back,
  children,
}: {
  title: string;
  meta?: string;
  back?: Route;
  children: ReactNode;
}) {
  return (
    <>
      <header className="topbar">
        {back && (
          <button type="button" className="icon-btn" onClick={() => navigate(back)} aria-label="Back">
            <BackIcon />
          </button>
        )}
        <h1>{title}</h1>
        <div className="spacer" />
        {meta && <span className="meta">{meta}</span>}
      </header>
      {children}
    </>
  );
}

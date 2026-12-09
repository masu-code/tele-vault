// Minimal hash router (no dependency): #/gallery, #/archive, #/albums,
// #/albums/<id>, #/files, #/files/<folderId>, #/viewer/<fileId>?in=<list>,
// #/upload, #/login.
import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'gallery' }
  | { name: 'archive' }
  | { name: 'albums' }
  | { name: 'album'; id: string }
  | { name: 'files'; folderId: string | null }
  | { name: 'viewer'; id: string; list: string }
  | { name: 'upload' }
  | { name: 'login' };

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const params = new URLSearchParams(query);
  switch (parts[0]) {
    case 'archive':
      return { name: 'archive' };
    case 'albums':
      return parts[1] ? { name: 'album', id: parts[1] } : { name: 'albums' };
    case 'files':
      return { name: 'files', folderId: parts[1] ?? null };
    case 'viewer':
      return parts[1] ? { name: 'viewer', id: parts[1], list: params.get('in') ?? 'gallery' } : { name: 'gallery' };
    case 'upload':
      return { name: 'upload' };
    case 'login':
      return { name: 'login' };
    default:
      return { name: 'gallery' };
  }
}

export function href(route: Route): string {
  const e = encodeURIComponent;
  switch (route.name) {
    case 'album':
      return `#/albums/${e(route.id)}`;
    case 'files':
      return route.folderId ? `#/files/${e(route.folderId)}` : '#/files';
    case 'viewer':
      return `#/viewer/${e(route.id)}?in=${e(route.list)}`;
    default:
      return `#/${route.name}`;
  }
}

export const navigate = (route: Route) => {
  window.location.hash = href(route);
};

const subscribe = (fn: () => void) => {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseRoute(hash);
}

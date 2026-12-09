// Top level: picks the vault source (fixture mode, or Telegram after login)
// and routes between the screens.
import { useCallback, useEffect, useRef, useState } from 'react';

import { AlbumScreen, AlbumsScreen } from '../features/albums/AlbumsScreen';
import { LoginScreen } from '../features/auth/LoginScreen';
import { FilesScreen } from '../features/files/FilesScreen';
import { GalleryScreen } from '../features/gallery/GalleryScreen';
import { UploadScreen } from '../features/upload/UploadScreen';
import { usePreventFileDropNavigation } from '../features/upload/useFileDropGuard';
import { ViewerScreen } from '../features/viewer/ViewerScreen';
import { TelegramConnection } from '../tg/client';
import { loadApiCredentials, saveApiCredentials, type ApiCredentials } from '../tg/settingsStore';
import { telegramVault } from '../tg/telegramVault';
import { navigate, useRoute, type Route } from './router';
import { Shell } from './Shell';
import { VaultContext, type VaultSource } from './vault';

type Boot =
  | { s: 'starting' }
  | { s: 'login'; hasCredentials: boolean; connection: TelegramConnection | null }
  | { s: 'offline'; connection: TelegramConnection }
  | { s: 'loading'; connection: TelegramConnection }
  | { s: 'ready'; vault: VaultSource }
  | { s: 'error'; message: string };

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'gallery':
    case 'login':
      return <GalleryScreen />;
    case 'archive':
      return <GalleryScreen archived />;
    case 'albums':
      return <AlbumsScreen />;
    case 'album':
      return <AlbumScreen id={route.id} />;
    case 'files':
      return <FilesScreen folderId={route.folderId} />;
    case 'upload':
      return <UploadScreen />;
    case 'viewer':
      return <ViewerScreen id={route.id} list={route.list} />;
  }
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="center">{children}</div>;
}

export function App() {
  const route = useRoute();
  const [boot, setBoot] = useState<Boot>({ s: 'starting' });
  usePreventFileDropNavigation();

  const openVault = useCallback(async (connection: TelegramConnection) => {
    setBoot({ s: 'loading', connection });
    try {
      const loaded = await connection.loadIndex();
      const vault = telegramVault(connection, loaded, () =>
        setBoot({ s: 'login', hasCredentials: true, connection }),
      );
      setBoot({ s: 'ready', vault });
    } catch (e) {
      setBoot({ s: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  // The connection started from the login screen (new or changed API keys).
  const loginConnection = useRef<TelegramConnection | null>(null);
  const startTelegram = useCallback(async (creds: ApiCredentials): Promise<TelegramConnection> => {
    await saveApiCredentials(creds);
    const previous = loginConnection.current;
    loginConnection.current = null;
    if (previous) await previous.close().catch(() => undefined);
    const connection = await TelegramConnection.start(creds);
    loginConnection.current = connection;
    return connection;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (__TV_FIXTURE_MODE__) {
        const { loadFixtureVault } = await import('../fixtures/fixtureVault');
        const vault = await loadFixtureVault();
        if (!cancelled) setBoot({ s: 'ready', vault });
        return;
      }
      const creds = await loadApiCredentials();
      if (!creds) {
        if (!cancelled) setBoot({ s: 'login', hasCredentials: false, connection: null });
        return;
      }
      const connection = await TelegramConnection.start(creds);
      const state = await connection.sessionState();
      if (cancelled) return;
      if (state === 'authorized') await openVault(connection);
      else if (state === 'offline') setBoot({ s: 'offline', connection });
      else setBoot({ s: 'login', hasCredentials: true, connection });
    })().catch((e: unknown) => {
      if (!cancelled) setBoot({ s: 'error', message: e instanceof Error ? e.message : String(e) });
    });
    return () => {
      cancelled = true;
    };
  }, [openVault]);

  // Fixture mode can still show the login screens (#/login), inert.
  if (__TV_FIXTURE_MODE__ && route.name === 'login') {
    return (
      <LoginScreen
        hasCredentials={false}
        connection={null}
        connect={() => Promise.reject(new Error('fixture mode'))}
        onSignedIn={() => navigate({ name: 'gallery' })}
        disabledReason="Fixture mode: nothing is sent to Telegram."
      />
    );
  }

  switch (boot.s) {
    case 'starting':
      return <Centered>Starting...</Centered>;
    case 'loading':
      return <Centered>Loading your vault...</Centered>;
    case 'error':
      return (
        <Centered>
          <div>Could not open the vault: {boot.message}</div>
          <button className="btn secondary" type="button" onClick={() => window.location.reload()}>
            Retry
          </button>
        </Centered>
      );
    case 'offline':
      return (
        <Centered>
          <div>You are offline. Your session is kept; nothing was logged out.</div>
          <button className="btn secondary" type="button" onClick={() => void openVault(boot.connection)}>
            Retry
          </button>
        </Centered>
      );
    case 'login':
      return (
        <LoginScreen
          hasCredentials={boot.hasCredentials}
          connection={boot.connection}
          connect={startTelegram}
          onSignedIn={() => {
            const connection = loginConnection.current ?? boot.connection;
            if (connection) void openVault(connection);
          }}
        />
      );
    case 'ready':
      return (
        <VaultContext.Provider value={boot.vault}>
          <Shell route={route}>
            <Screen route={route} />
          </Shell>
        </VaultContext.Provider>
      );
  }
}

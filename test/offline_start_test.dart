import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path_provider_platform_interface/path_provider_platform_interface.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tele_vault/core/index/index_cache.dart';
import 'package:tele_vault/core/index/index_remote.dart';
import 'package:tele_vault/core/index/index_service.dart';
import 'package:tele_vault/core/telegram/client.dart';
import 'package:tele_vault/core/telegram/io_socket.dart';
import 'package:tele_vault/features/auth/providers/auth_provider.dart';
import 'package:tele_vault/features/auth/session_cleanup.dart';
import 'package:tele_vault/features/explorer/providers/index_provider.dart';
import 'package:tele_vault/models/file_index.dart';
import 'package:tele_vault/models/file_item.dart';
import 'package:tele_vault/models/file_part.dart';
import 'package:tg/tg.dart' as tg;

/// Opening the app with no network used to sit on the splash through three
/// failed connects and then show the LOGIN screen, as if signed out. A saved
/// session must survive being offline: the app opens on the cached index,
/// marks itself offline, reconnects when the network returns, and only a
/// revocation Telegram confirms on the home DC signs out.

class _FakePaths extends PathProviderPlatform with MockPlatformInterfaceMixin {
  _FakePaths(this.dir);
  final String dir;
  @override
  Future<String?> getApplicationDocumentsPath() async => dir;
  @override
  Future<String?> getApplicationSupportPath() async => '$dir/support';
}

/// Index remote whose calls fail while [offline].
class _Remote implements IndexRemote {
  bool offline = true;
  int loads = 0;

  @override
  Future<RemoteIndexSnapshot> load(RemoteLoadArgs args) async {
    loads++;
    if (offline) throw IndexRemoteException('Failed to read history: offline');
    return const RemoteIndexSnapshot(kind: RemoteIndexKind.none);
  }

  @override
  Future<RemoteWriteResult> write(RemoteWriteArgs args) async =>
      throw IndexRemoteException('offline');

  @override
  Future<List<int>?> existingMessageIds(List<int> messageIds) async => messageIds;

  @override
  Future<void> deleteMessages(List<int> messageIds) async {}

  @override
  Future<int?> documentIdOf(int messageId) async => null;

  @override
  Future<List<TransferableTypedData>> scanAllSnapshots(int maxMessages) async => const [];
}

FileItem _file(String id) => FileItem(
      id: id,
      name: 'n_$id',
      folderId: null,
      totalSize: 1,
      mimeType: 'image/jpeg',
      createdAt: DateTime.utc(2026),
      parts: const [FilePart(messageId: 1, part: 0, size: 1)],
    );

Future<void> _until(bool Function() ok, {String? reason}) async {
  final end = DateTime.now().add(const Duration(seconds: 5));
  while (!ok()) {
    if (DateTime.now().isAfter(end)) fail('timed out: ${reason ?? 'condition'}');
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
}

SessionCleanup _recordingCleanup(List<String> steps, {Future<void>? clearIndexGate}) {
  Future<void> step(String name) async => steps.add(name);
  return SessionCleanup(
    stopTransfers: () => step('stop transfers'),
    cancelBackgroundTasks: () => step('cancel background tasks'),
    serverLogOut: () => step('server log out'),
    clearSession: () => step('clear session'),
    resetWorkers: () => step('reset workers'),
    clearIndex: () async {
      await clearIndexGate;
      steps.add('clear index');
    },
    resetAppState: () => step('reset app state'),
    bindAccount: (_) async {},
    resumeBackgroundTasks: () => step('resume background tasks'),
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  final sessionKey = tg.AuthorizationKey(901, Uint8List(256), 5);
  final svc = TelegramService.instance;
  late Directory docs;
  late PathProviderPlatform previousPaths;
  late ServerSocket server;
  final serverSides = <Socket>[];
  final ios = <IoSocket>[];
  late _Remote remote;
  late IndexService indexService;
  late StreamController<List<ConnectivityResult>> connectivity;
  final steps = <String>[];
  final requestedKeys = <tg.AuthorizationKey?>[];

  /// What a connect does: null = attaches a loopback connection (online),
  /// otherwise throws it. [hang] holds the connect until completed.
  Object? connectFailure;
  Completer<void>? hang;

  /// The session check's authenticated request (see [SessionProbe]).
  late SessionProbe probe;

  File sessionFile() => File('${docs.path}/tele_vault_session.json');

  Future<void> attachLoopback(int dcId, tg.AuthorizationKey key) async {
    final raw = await Socket.connect(InternetAddress.loopbackIPv4, server.port);
    final io = IoSocket(raw);
    io.receiver.listen((_) {}, onError: (_) {});
    io.lastReceive = DateTime.now();
    ios.add(io);
    svc.debugAttach(
      tg.Client(
        socket: io,
        obfuscation: tg.Obfuscation.random(false, dcId),
        authorizationKey: key,
        idGenerator: tg.MessageIdGenerator(),
      ),
      io,
      dcId: dcId,
    );
  }

  setUpAll(() {
    SharedPreferences.setMockInitialValues({'cred_api_id': 1, 'cred_api_hash': 'hash'});
  });

  setUp(() async {
    docs = Directory.systemTemp.createTempSync('tv_offline_start_test_');
    previousPaths = PathProviderPlatform.instance;
    PathProviderPlatform.instance = _FakePaths(docs.path);
    sessionFile().writeAsStringSync(jsonEncode({'dcId': 2, 'key': sessionKey.toJson()}));

    server = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((s) {
      serverSides.add(s);
      s.listen((_) {}, onError: (_) {});
    });

    steps.clear();
    requestedKeys.clear();
    connectFailure = const SocketException('Network is unreachable');
    hang = null;
    probe = () async => (error: null, userId: 7);
    svc.revocationCooldown = Duration.zero;
    svc.idleProbeAfter = const Duration(hours: 1);
    svc.debugConnectOverride = (dcId, authKey) async {
      requestedKeys.add(authKey);
      final h = hang;
      if (h != null) await h.future;
      final failure = connectFailure;
      if (failure != null) throw failure;
      await attachLoopback(dcId, authKey!);
    };

    remote = _Remote();
    final cache = IndexCache.inDirectory(Directory('${docs.path}${Platform.pathSeparator}idx'));
    // What the last online session cached on the device.
    await cache.write(
      Uint8List.fromList(utf8.encode(FileIndex(files: [_file('cached')]).encode())),
      messageId: 7,
      documentId: 1,
      account: sessionKey.id,
    );
    indexService = IndexService.forTesting(remote: remote, cache: cache);
    connectivity = StreamController<List<ConnectivityResult>>.broadcast();
  });

  tearDown(() async {
    final h = hang;
    if (h != null && !h.isCompleted) h.complete();
    await connectivity.close();
    svc.onSessionRevoked = null;
    svc.debugRevocationProbe = null;
    svc.debugConnectOverride = null;
    svc.debugReconnectOverride = null;
    svc.debugSetHomeDc(null);
    svc.revocationCooldown = const Duration(seconds: 15);
    svc.idleProbeAfter = const Duration(seconds: 20);
    await svc.dropConnection();
    svc.debugForgetKey();
    for (final io in ios) {
      try {
        await io.close();
      } catch (_) {}
    }
    ios.clear();
    for (final s in serverSides) {
      s.destroy();
    }
    serverSides.clear();
    await server.close();
    PathProviderPlatform.instance = previousPaths;
    try {
      docs.deleteSync(recursive: true);
    } catch (_) {}
  });

  /// The app's providers as `authProvider` wires them, with the network,
  /// the cleanup and the index remote faked. [hasNetwork] is the device's
  /// connectivity at start.
  ProviderContainer app({bool hasNetwork = false, Future<void>? clearIndexGate}) {
    final c = ProviderContainer(overrides: [
      indexProvider.overrideWith((ref) => IndexNotifier(ref, service: indexService)),
      authProvider.overrideWith((ref) => AuthNotifier(
            cleanup: _recordingCleanup(steps, clearIndexGate: clearIndexGate),
            connectivityChanges: connectivity.stream,
            hasNetwork: () async => hasNetwork,
            sessionProbe: () => probe(),
            onReconnected: () async {
              unawaited(ref.read(indexProvider.notifier).load());
            },
          )),
    ]);
    addTearDown(c.dispose);
    return c;
  }

  /// Starts the app and waits for the splash to end; returns how long it took.
  Future<Duration> coldStart(ProviderContainer c) async {
    final sw = Stopwatch()..start();
    c.read(authProvider);
    await _until(() => !c.read(authProvider).restoring, reason: 'splash ends');
    return sw.elapsed;
  }

  group('offline cold start', () {
    for (final failure in <Object>[
      const SocketException('Network is unreachable'),
      const SocketException("Failed host lookup: 'example'"),
      TimeoutException('connect timed out'),
      const SocketDeadException(),
      // tg fails its pending calls with this when the socket closes.
      StateError('tg: connection closed'),
    ]) {
      test('${failure.runtimeType} on connect keeps the session and shows the cache',
          () async {
        connectFailure = failure;
        final c = app();
        final took = await coldStart(c);

        final auth = c.read(authProvider);
        expect(auth.isAuthenticated, isTrue, reason: 'not sent to the login screen');
        expect(auth.offline, isTrue);
        expect(auth.error, isNull);
        expect(took, lessThan(const Duration(seconds: 3)));
        expect(steps, isEmpty, reason: 'no cleanup ran');
        expect(sessionFile().existsSync(), isTrue, reason: 'the session file is kept');
        expect(requestedKeys.first?.id, sessionKey.id, reason: 'reconnects on the saved key');

        // What MainShell does once signed in: the cached index is published
        // and kept (stale) when the remote cannot be read.
        await c.read(indexProvider.notifier).load();
        final index = c.read(indexProvider);
        expect(index.index.files.map((f) => f.id), ['cached']);
        expect(index.stale, isTrue);
        expect(index.error, isNull);
        expect(c.read(indexProvider.notifier).remoteSynced, isFalse);
      });
    }

    test('connected but the request fails with a socket error: offline, not signed out',
        () async {
      connectFailure = null;
      probe = () async => throw const SocketException('Connection reset');
      final c = app(hasNetwork: true);
      await coldStart(c);

      expect(c.read(authProvider).isAuthenticated, isTrue);
      expect(c.read(authProvider).offline, isTrue);
      expect(steps, isEmpty);
      expect(sessionFile().existsSync(), isTrue);
    });

    test('FLOOD_WAIT never counts as a dead session', () async {
      connectFailure = null;
      probe = () async => throw const FloodWaitException(600);
      final c = app(hasNetwork: true);
      await coldStart(c);

      expect(c.read(authProvider).isAuthenticated, isTrue);
      expect(c.read(authProvider).offline, isFalse, reason: 'Telegram did answer');
      expect(steps, isEmpty);
    });

    test('an auth error the probe cannot confirm (offline) keeps the session', () async {
      connectFailure = null;
      probe = () async => (error: 'AUTH_KEY_UNREGISTERED', userId: null);
      svc.debugRevocationProbe = (_) async => throw const SocketException('offline');
      final c = app(hasNetwork: true);
      await coldStart(c);
      await Future<void>.delayed(const Duration(milliseconds: 100));

      expect(c.read(authProvider).isAuthenticated, isTrue);
      expect(steps, isEmpty);
      expect(sessionFile().existsSync(), isTrue);
    });
  });

  group('confirmed revocation on the home DC', () {
    test('AUTH_KEY_UNREGISTERED confirmed by the probe: cleanup and login', () async {
      connectFailure = null;
      probe = () async => (error: 'AUTH_KEY_UNREGISTERED', userId: null);
      var probes = 0;
      svc.debugRevocationProbe = (_) async {
        probes++;
        return 'AUTH_KEY_UNREGISTERED';
      };
      final c = app(hasNetwork: true);
      await coldStart(c);

      final auth = c.read(authProvider);
      expect(probes, 1);
      expect(auth.isAuthenticated, isFalse);
      expect(auth.restoring, isFalse);
      expect(auth.error, AuthNotifier.sessionExpiredMessage);
      expect(steps, [
        'stop transfers',
        'cancel background tasks',
        'clear session',
        'reset workers',
        'clear index',
        'reset app state',
      ]);
    });

    test('USER_DEACTIVATED confirmed after the app already opened: signs out', () async {
      connectFailure = null;
      final answer = Completer<({String? error, int? userId})>();
      probe = () => answer.future;
      svc.debugRevocationProbe = (_) async => 'USER_DEACTIVATED';
      final c = app(hasNetwork: true);
      await coldStart(c);
      expect(c.read(authProvider).isAuthenticated, isTrue, reason: 'opened within budget');

      answer.complete((error: 'USER_DEACTIVATED', userId: null));
      await _until(() => !c.read(authProvider).isAuthenticated, reason: 'signed out');
      expect(steps, contains('clear session'));
      expect(steps.where((s) => s == 'clear session'), hasLength(1), reason: 'once');
    });
  });

  group('reconnecting', () {
    test('connectivity returning reconnects on the saved key and reloads the index',
        () async {
      final c = app();
      await coldStart(c);
      await c.read(indexProvider.notifier).load();
      expect(c.read(authProvider).offline, isTrue);
      expect(c.read(indexProvider).stale, isTrue);
      final loadsOffline = remote.loads;
      final connectsOffline = requestedKeys.length;

      // The network comes back.
      connectFailure = null;
      remote.offline = false;
      connectivity.add([ConnectivityResult.wifi]);

      await _until(() => !c.read(authProvider).offline, reason: 'back online');
      await _until(() => c.read(indexProvider.notifier).remoteSynced, reason: 'index reloaded');
      expect(remote.loads, greaterThan(loadsOffline));
      expect(requestedKeys.length, greaterThan(connectsOffline));
      expect(requestedKeys.every((k) => k?.id == sessionKey.id), isTrue,
          reason: 'never a new handshake');
      expect(c.read(indexProvider).stale, isFalse);
      expect(c.read(authProvider).isAuthenticated, isTrue);
      expect(steps, isEmpty);
    });

    test('still offline when connectivity changes: stays signed in and offline', () async {
      final c = app();
      await coldStart(c);
      final connects = requestedKeys.length;

      connectivity.add([ConnectivityResult.mobile]);
      await _until(() => requestedKeys.length > connects, reason: 'tried again');
      await Future<void>.delayed(const Duration(milliseconds: 50));

      expect(c.read(authProvider).isAuthenticated, isTrue);
      expect(c.read(authProvider).offline, isTrue);
      expect(steps, isEmpty);
    });

    test('losing every network while online marks the app offline, nothing else', () async {
      connectFailure = null;
      final c = app(hasNetwork: true);
      await coldStart(c);
      expect(c.read(authProvider).offline, isFalse);

      connectivity.add([ConnectivityResult.none]);
      await _until(() => c.read(authProvider).offline, reason: 'offline');
      expect(c.read(authProvider).isAuthenticated, isTrue);
      expect(steps, isEmpty);
    });
  });

  group('splash', () {
    test('is not held by a connect that never answers', () async {
      hang = Completer<void>();
      final c = app(hasNetwork: true);
      final took = await coldStart(c);

      expect(took, lessThan(const Duration(seconds: 3)));
      expect(c.read(authProvider).isAuthenticated, isTrue);
      expect(c.read(authProvider).offline, isFalse, reason: 'still trying, network present');

      // The connect finally fails: the background check marks the app offline.
      hang!.complete();
      await _until(() => c.read(authProvider).offline, reason: 'offline after the check');
      expect(c.read(authProvider).isAuthenticated, isTrue);
      expect(steps, isEmpty);
    });

    test('no network at all: opens offline at once', () async {
      hang = Completer<void>();
      final c = app();
      final took = await coldStart(c);

      expect(took, lessThan(const Duration(seconds: 3)));
      expect(c.read(authProvider).isAuthenticated, isTrue);
      expect(c.read(authProvider).offline, isTrue);
    });
  });

  group('audit follow-ups', () {
    test("tg's 'connection closed' StateError is a network error", () {
      expect(AuthNotifier.isNetworkError(StateError('tg: connection closed')), isTrue);
      expect(AuthNotifier.isNetworkError(StateError('something else')), isFalse);
    });

    test('logging out while offline: no reconnect or index reload races the cleanup',
        () async {
      final gate = Completer<void>();
      final c = app(clearIndexGate: gate.future);
      await coldStart(c);
      expect(c.read(authProvider).offline, isTrue);

      final logOut = c.read(authProvider.notifier).logOut();
      await _until(() => steps.contains('reset workers'), reason: 'cleanup running');

      // The network comes back mid-cleanup, and the app resumes.
      connectFailure = null;
      remote.offline = false;
      final connects = requestedKeys.length;
      final loads = remote.loads;
      connectivity.add([ConnectivityResult.wifi]);
      await c.read(authProvider.notifier).retryConnection();
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(requestedKeys.length, connects, reason: 'no reconnect during the teardown');
      expect(remote.loads, loads, reason: 'no index reload during the teardown');

      gate.complete();
      await logOut;
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(c.read(authProvider).isAuthenticated, isFalse);
      expect(c.read(authProvider).offline, isFalse);
      expect(requestedKeys.length, connects);
      expect(remote.loads, loads);
    });

    test('offline cold start: the device cache is still tied to the saved account',
        () async {
      // Nothing connected: only the key loaded from the session file.
      expect(await svc.loadSavedSession(), isTrue);
      expect(svc.isConnected, isFalse);
      expect(svc.sessionKeyId, sessionKey.id);

      // IndexService.instance reads the cache from the support directory.
      final cache = IndexCache.inDirectory(Directory('${docs.path}/support'));
      final bytes = Uint8List.fromList(utf8.encode(FileIndex(files: [_file('x')]).encode()));

      await cache.write(bytes, messageId: 7, documentId: 1, account: sessionKey.id + 1);
      expect(await IndexService.instance.readCache(), isNull,
          reason: "another account's cache is never shown");

      await cache.write(bytes, messageId: 7, documentId: 1, account: sessionKey.id);
      expect((await IndexService.instance.readCache())?.files.map((f) => f.id), ['x']);
    });
  });
}

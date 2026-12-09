import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:photo_manager/photo_manager.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:tele_vault/core/backup/backup_registry.dart';
import 'package:tele_vault/features/albums/screens/albums_screen.dart';
import 'package:tele_vault/features/backup/providers/backup_provider.dart';
import 'package:tele_vault/features/explorer/providers/index_provider.dart';
import 'package:tele_vault/features/shell/scroll_to_top.dart';
import 'package:tele_vault/models/album.dart';
import 'package:tele_vault/models/file_index.dart';

class _FakeIndex extends IndexNotifier {
  _FakeIndex(super.ref, FileIndex initial) {
    state = IndexState(index: initial);
  }
}

/// Records the batch calls instead of touching the registry.
class _FakeBackup extends BackupNotifier {
  _FakeBackup(super.ref);

  final calls = <({Set<String> ids, bool enabled})>[];

  void emit(BackupState s) => state = s;

  @override
  Future<void> loadDeviceAlbums() async {}

  @override
  Future<void> setAlbumsEnabled(Set<String> ids, bool enabled) async {
    calls.add((ids: Set.of(ids), enabled: enabled));
  }
}

/// The real batch method with the sync replaced by a counter.
class _CountingBackup extends BackupNotifier {
  _CountingBackup(super.ref);

  final syncs = <Set<String>>[];

  void emit(BackupState s) => state = s;

  @override
  Future<void> syncAlbumIds(Set<String> ids) async {
    syncs.add(Set.of(ids));
  }
}

AssetPathEntity _dev(String id) => AssetPathEntity(id: id, name: 'Album $id');

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  // The cards ask photo_manager for a count/cover: answer "empty".
  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
      const MethodChannel('com.fluttercandies.photo_manager'),
      (call) async => 0,
    );
  });

  Future<_FakeBackup> pump(WidgetTester tester) async {
    late _FakeBackup backup;
    final container = ProviderContainer(
      overrides: [
        indexProvider.overrideWith(
          (ref) => _FakeIndex(
            ref,
            FileIndex(
              files: const [],
              albums: [
                Album(
                  id: 'v1',
                  name: 'Trip',
                  fileIds: const [],
                  createdAt: DateTime(2026, 1, 1),
                ),
              ],
            ),
          ),
        ),
        backupProvider.overrideWith((ref) => backup = _FakeBackup(ref)),
      ],
    );
    addTearDown(container.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: const MaterialApp(home: AlbumsScreen()),
      ),
    );
    backup.emit(
      BackupState(
        deviceAlbums: [_dev('a'), _dev('b'), _dev('c')],
        enabledIds: const {'b'},
        loaded: true,
      ),
    );
    await tester.pump();
    await tester.pump();
    return backup;
  }

  Finder card(String id) => find.byKey(ValueKey('device_$id'));
  Finder count(int n) => find.text('$n selected');

  testWidgets('long-press enters selection, tap toggles, count follows',
      (tester) async {
    await pump(tester);
    expect(find.byIcon(Icons.check_circle), findsNothing);

    await tester.longPress(card('a'));
    await tester.pump();
    expect(count(1), findsOneWidget);
    expect(find.byIcon(Icons.check_circle), findsOneWidget);

    await tester.tap(card('c'));
    await tester.pump();
    expect(count(2), findsOneWidget);
    expect(find.byIcon(Icons.check_circle), findsNWidgets(2));

    await tester.tap(card('a'));
    await tester.pump();
    expect(count(1), findsOneWidget);
    // Backup-enabled badge of 'b' is still there, selected or not.
    expect(find.byIcon(Icons.cloud), findsWidgets);
  });

  testWidgets('exit (close button and back) clears the selection',
      (tester) async {
    await pump(tester);
    await tester.longPress(card('a'));
    await tester.pump();
    await tester.tap(find.byIcon(Icons.close));
    await tester.pump();
    expect(find.byIcon(Icons.check_circle), findsNothing);
    expect(find.textContaining('selected'), findsNothing);

    await tester.longPress(card('b'));
    await tester.pump();
    expect(count(1), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(find.textContaining('selected'), findsNothing);
    expect(find.byIcon(Icons.check_circle), findsNothing);
  });

  testWidgets('switching to another tab ends the selection (Back is not swallowed there)',
      (tester) async {
    await pump(tester);
    await tester.longPress(card('a'));
    await tester.pump();
    expect(count(1), findsOneWidget);

    final container = ProviderScope.containerOf(tester.element(find.byType(AlbumsScreen)));
    // MainShell raises this on every nav-bar tap; tab 0 is Gallery.
    container.read(scrollToTopProvider.notifier).state = const ScrollToTopSignal(0, 1);
    await tester.pump();
    expect(find.textContaining('selected'), findsNothing);
    expect(find.byIcon(Icons.check_circle), findsNothing);

    // Back now pops normally (PopScope lets it through).
    final scope = tester.widget<PopScope<Object?>>(
        find.byWidgetPredicate((w) => w is PopScope).first);
    expect(scope.canPop, isTrue);
  });

  testWidgets('Select all picks the device albums only', (tester) async {
    await pump(tester);
    await tester.longPress(card('a'));
    await tester.pump();
    await tester.tap(find.byTooltip('Select all'));
    await tester.pump();
    // 3 device albums; the vault album ("Trip") is not counted.
    expect(count(3), findsOneWidget);
    expect(find.byIcon(Icons.check_circle), findsNWidgets(3));
  });

  testWidgets('Enable backup calls the batch method once with the ids',
      (tester) async {
    final backup = await pump(tester);
    await tester.longPress(card('a'));
    await tester.pump();
    await tester.tap(card('c'));
    await tester.pump();
    await tester.tap(find.byTooltip('Enable backup'));
    await tester.pump();

    expect(backup.calls, hasLength(1));
    expect(backup.calls.single.ids, {'a', 'c'});
    expect(backup.calls.single.enabled, isTrue);
    // Leaves selection mode afterwards.
    expect(find.textContaining('selected'), findsNothing);
  });

  testWidgets('Disable backup calls the batch method once with enabled=false',
      (tester) async {
    final backup = await pump(tester);
    await tester.longPress(card('b'));
    await tester.pump();
    await tester.tap(find.byTooltip('Disable backup'));
    await tester.pump();

    expect(backup.calls, hasLength(1));
    expect(backup.calls.single.ids, {'b'});
    expect(backup.calls.single.enabled, isFalse);
  });

  testWidgets('vault albums are not selectable and keep their menu',
      (tester) async {
    await pump(tester);
    await tester.longPress(find.text('Trip'));
    await tester.pumpAndSettle();
    expect(find.textContaining('selected'), findsNothing);
    expect(find.byIcon(Icons.check_circle), findsNothing);
    expect(find.text('Delete album'), findsOneWidget);
  });

  testWidgets('toggling rebuilds only the affected card, not the screen',
      (tester) async {
    await pump(tester);
    await tester.longPress(card('a')); // enters selection (screen rebuilds)
    await tester.pump();

    Element el(Finder f) => tester.element(f);
    final screen = tester.element(find.byType(AlbumsScreen));
    expect(screen.dirty, isFalse);

    // Tap dispatches the handler synchronously; no pump yet, so dirty flags
    // show exactly who was invalidated.
    await tester.tap(card('b'));
    expect(el(card('b')).dirty, isTrue, reason: 'affected card');
    expect(el(card('a')).dirty, isFalse);
    expect(el(card('c')).dirty, isFalse);
    expect(screen.dirty, isFalse, reason: 'screen must not rebuild');
    await tester.pump();

    await tester.tap(card('b')); // deselect
    expect(el(card('b')).dirty, isTrue);
    expect(el(card('a')).dirty, isFalse);
    expect(screen.dirty, isFalse);
    await tester.pump();
  });

  group('BackupNotifier.setAlbumsEnabled', () {
    late Directory dir;

    setUpAll(() async {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      SharedPreferences.setMockInitialValues({});
      dir = Directory.systemTemp.createTempSync('tv_albums_sel_');
      BackupRegistry.instance.debugUseDirectory(dir.path);
      await BackupRegistry.instance.init();
    });

    tearDownAll(() async {
      try {
        await BackupRegistry.instance.close();
      } catch (_) {}
      try {
        dir.deleteSync(recursive: true);
      } catch (_) {}
    });

    test('one write, state updated, exactly one sync when enabling', () async {
      late _CountingBackup backup;
      final c = ProviderContainer(
        overrides: [
          backupProvider.overrideWith((ref) => backup = _CountingBackup(ref)),
        ],
      );
      addTearDown(c.dispose);
      c.read(backupProvider);
      backup.emit(
        BackupState(
          deviceAlbums: [_dev('a'), _dev('b'), _dev('c')],
          enabledIds: const {'b'},
          loaded: true,
        ),
      );

      await backup.setAlbumsEnabled({'a', 'b', 'c'}, true);
      expect(c.read(backupProvider).enabledIds, {'a', 'b', 'c'});
      expect(BackupRegistry.instance.enabledAlbumIds.toSet(), {'a', 'b', 'c'});
      expect(backup.syncs, [
        {'a', 'b', 'c'},
      ]);

      await backup.setAlbumsEnabled({'a', 'c'}, false);
      expect(c.read(backupProvider).enabledIds, {'b'});
      expect(BackupRegistry.instance.enabledAlbumIds, ['b']);
      expect(backup.syncs, hasLength(1), reason: 'disabling does not sync');
    });
  });
}

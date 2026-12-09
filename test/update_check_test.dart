import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:tele_vault/core/update/update_check.dart';

String manifestBody({
  Object? schema = 1,
  Object? app = 'televault',
  Object? version = '0.9.3',
  Object? build = 12,
  Object? prerelease = false,
  Object? pageUrl = 'https://example.test/televault/',
  Object? universalUrl = 'https://example.test/televault/releases/v0.9.3/u.apk',
  Map<String, Object?> extra = const {},
}) {
  return jsonEncode({
    'schema': schema,
    'app': app,
    'version': version,
    'build': build,
    'prerelease': prerelease,
    'page_url': pageUrl,
    'assets': {
      'universal': {'url': universalUrl, 'size': 1, 'sha256': 'x'},
    },
    ...extra,
  });
}

class MemoryStore implements UpdateStore {
  DateTime? last;
  String? manifest;
  int? dismissed;

  @override
  Future<DateTime?> lastCheck() async => last;
  @override
  Future<void> setLastCheck(DateTime at) async => last = at;
  @override
  Future<String?> cachedManifest() async => manifest;
  @override
  Future<void> setCachedManifest(String body) async => manifest = body;
  @override
  Future<int?> dismissedBuild() async => dismissed;
  @override
  Future<void> setDismissedBuild(int build) async => dismissed = build;
}

void main() {
  group('buildFromVersionCode', () {
    test('split APK codes are 1000 * abi + build', () {
      expect(buildFromVersionCode(2011), 11);
      expect(buildFromVersionCode(1011), 11);
      expect(buildFromVersionCode(4011), 11);
    });
    test('universal and local builds use the bare build', () {
      expect(buildFromVersionCode(11), 11);
    });
  });

  group('UpdateManifest.parse', () {
    test('reads the fields it needs and ignores unknown keys', () {
      final m = UpdateManifest.parse(manifestBody(extra: {'future_key': [1, 2]}));
      expect(m, isNotNull);
      expect(m!.version, '0.9.3');
      expect(m.build, 12);
      expect(m.prerelease, isFalse);
      expect(m.downloadUrl, 'https://example.test/televault/');
    });

    test('falls back to the universal APK url when page_url is missing', () {
      final m = UpdateManifest.parse(manifestBody(pageUrl: null));
      expect(m!.downloadUrl, 'https://example.test/televault/releases/v0.9.3/u.apk');
    });

    test('rejects a manifest with no https download url', () {
      expect(UpdateManifest.parse(manifestBody(pageUrl: 'http://example.test/')), isNotNull,
          reason: 'falls back to the https universal url');
      expect(
        UpdateManifest.parse(
            manifestBody(pageUrl: 'http://example.test/', universalUrl: 'http://x.test/u.apk')),
        isNull,
      );
      expect(UpdateManifest.parse(manifestBody(pageUrl: null, universalUrl: 'javascript:1')),
          isNull);
    });

    test('rejects malformed JSON, non-objects, other schema and wrong app', () {
      expect(UpdateManifest.parse('not json'), isNull);
      expect(UpdateManifest.parse(''), isNull);
      expect(UpdateManifest.parse('[1,2]'), isNull);
      expect(UpdateManifest.parse(manifestBody(schema: 2)), isNull);
      expect(UpdateManifest.parse(manifestBody(schema: null)), isNull);
      expect(UpdateManifest.parse(manifestBody(app: 'other')), isNull);
    });

    test('rejects wrongly typed or missing version/build', () {
      expect(UpdateManifest.parse(manifestBody(version: 3)), isNull);
      expect(UpdateManifest.parse(manifestBody(version: '')), isNull);
      expect(UpdateManifest.parse(manifestBody(build: '12')), isNull);
      expect(UpdateManifest.parse(manifestBody(build: 12.5)), isNull);
      expect(UpdateManifest.parse(manifestBody(build: -1)), isNull);
      expect(UpdateManifest.parse(manifestBody(build: null)), isNull);
      expect(UpdateManifest.parse(manifestBody(prerelease: 'no')), isNull);
    });

    test('a missing prerelease flag means stable', () {
      final m = UpdateManifest.parse(manifestBody(prerelease: null));
      expect(m!.prerelease, isFalse);
    });
  });

  group('isUpdateAvailable', () {
    UpdateManifest m({int build = 12, bool prerelease = false}) => UpdateManifest(
          version: '0.9.3',
          build: build,
          prerelease: prerelease,
          downloadUrl: 'https://example.test/',
        );

    test('newer build is available, same or older is not', () {
      expect(isUpdateAvailable(m(build: 12), installedVersionCode: 11), isTrue);
      expect(isUpdateAvailable(m(build: 12), installedVersionCode: 12), isFalse);
      expect(isUpdateAvailable(m(build: 12), installedVersionCode: 13), isFalse);
    });

    test('compares against versionCode % 1000 for split APKs', () {
      // arm64 split of build 11 is 2011: not older than a manifest build 12.
      expect(isUpdateAvailable(m(build: 12), installedVersionCode: 2011), isTrue);
      expect(isUpdateAvailable(m(build: 12), installedVersionCode: 2012), isFalse);
      expect(isUpdateAvailable(m(build: 12), installedVersionCode: 2013), isFalse);
      // Without the modulo 2011 > 12 would wrongly say "up to date".
    });

    test('prereleases are never offered', () {
      expect(isUpdateAvailable(m(build: 99, prerelease: true), installedVersionCode: 1), isFalse);
    });

    test('a dismissed build stays hidden until a newer one appears', () {
      expect(isUpdateAvailable(m(build: 12), installedVersionCode: 11, dismissedBuild: 12),
          isFalse);
      expect(isUpdateAvailable(m(build: 12), installedVersionCode: 11, dismissedBuild: 13),
          isFalse);
      expect(isUpdateAvailable(m(build: 13), installedVersionCode: 11, dismissedBuild: 12),
          isTrue);
    });
  });

  group('shouldCheckNow', () {
    final now = DateTime.utc(2026, 12, 15, 12);
    test('first run checks', () {
      expect(shouldCheckNow(now: now, lastCheck: null), isTrue);
    });
    test('blocks inside 24 hours, allows at and after', () {
      expect(shouldCheckNow(now: now, lastCheck: now.subtract(const Duration(hours: 23, minutes: 59))),
          isFalse);
      expect(shouldCheckNow(now: now, lastCheck: now.subtract(const Duration(hours: 24))), isTrue);
      expect(shouldCheckNow(now: now, lastCheck: now.subtract(const Duration(days: 3))), isTrue);
    });
    test('a last check in the future (clock moved back) does not block', () {
      expect(shouldCheckNow(now: now, lastCheck: now.add(const Duration(days: 2))), isTrue);
    });
  });

  group('UpdateChecker', () {
    late MemoryStore store;
    late DateTime clock;
    late int fetches;
    late int onlineChecks;
    late bool online;
    late int? installed;
    late Future<String> Function(Uri) fetchImpl;

    UpdateChecker checker({String url = 'https://example.test/televault/latest.json'}) {
      return UpdateChecker(
        manifestUrl: url,
        store: store,
        installedVersionCode: () async => installed,
        isOnline: () async {
          onlineChecks++;
          return online;
        },
        fetch: (uri) {
          fetches++;
          return fetchImpl(uri);
        },
        now: () => clock,
        timeout: const Duration(milliseconds: 50),
      );
    }

    setUp(() {
      store = MemoryStore();
      clock = DateTime.utc(2026, 12, 15, 12);
      fetches = 0;
      onlineChecks = 0;
      online = true;
      installed = 2011;
      fetchImpl = (_) async => manifestBody();
    });

    test('is disabled and does nothing when the url is empty', () async {
      final result = await checker(url: '').check();
      expect(result.outcome, UpdateCheckOutcome.disabled);
      expect(result.update, isNull);
      expect(fetches, 0);
      expect(onlineChecks, 0);
      expect(store.last, isNull);
    });

    test('is disabled for a blank or non-https url', () async {
      for (final url in ['   ', 'http://example.test/latest.json', 'not a url', '/latest.json']) {
        final result = await checker(url: url).check();
        expect(result.outcome, UpdateCheckOutcome.disabled, reason: url);
      }
      expect(fetches, 0);
    });

    test('the compile-time default is empty, so the app ships with it off', () {
      expect(kUpdateManifestUrl, isEmpty);
    });

    test('reports an available update and caches the manifest', () async {
      final result = await checker().check();
      expect(result.outcome, UpdateCheckOutcome.available);
      expect(result.update!.version, '0.9.3');
      expect(result.update!.build, 12);
      expect(result.update!.downloadUrl, 'https://example.test/televault/');
      expect(fetches, 1);
      expect(store.last, clock);
      expect(store.manifest, isNotNull);
    });

    test('up to date reports none', () async {
      installed = 2012;
      final result = await checker().check();
      expect(result.outcome, UpdateCheckOutcome.none);
      expect(result.update, isNull);
    });

    test('fetches at most once per 24 hours', () async {
      await checker().check();
      clock = clock.add(const Duration(hours: 5));
      final again = await checker().check();
      expect(fetches, 1);
      expect(again.outcome, UpdateCheckOutcome.throttled);
      // The update found earlier is still offered from the cache.
      expect(again.update!.build, 12);

      clock = clock.add(const Duration(hours: 20));
      await checker().check();
      expect(fetches, 2);
    });

    test('throttled launch shows nothing once the app is updated', () async {
      await checker().check();
      installed = 2012;
      clock = clock.add(const Duration(hours: 1));
      final result = await checker().check();
      expect(result.outcome, UpdateCheckOutcome.throttled);
      expect(result.update, isNull);
    });

    test('offline: no fetch, and the day is not consumed', () async {
      online = false;
      final result = await checker().check();
      expect(result.outcome, UpdateCheckOutcome.offline);
      expect(fetches, 0);
      expect(store.last, isNull);

      online = true;
      await checker().check();
      expect(fetches, 1);
    });

    test('a fetch error is swallowed and still counts as the day\'s attempt', () async {
      fetchImpl = (_) async => throw Exception('boom');
      final result = await checker().check();
      expect(result.outcome, UpdateCheckOutcome.failed);
      expect(result.update, isNull);
      expect(store.last, clock);

      await checker().check();
      expect(fetches, 1);
    });

    test('a slow server hits the timeout', () async {
      fetchImpl = (_) => Completer<String>().future;
      final result = await checker().check();
      expect(result.outcome, UpdateCheckOutcome.failed);
    });

    test('a malformed manifest fails without replacing the cached one', () async {
      await checker().check();
      final good = store.manifest;
      clock = clock.add(const Duration(days: 2));
      fetchImpl = (_) async => '{"schema": 2}';
      final result = await checker().check();
      expect(result.outcome, UpdateCheckOutcome.failed);
      expect(store.manifest, good);
    });

    test('a prerelease manifest is not offered', () async {
      fetchImpl = (_) async => manifestBody(prerelease: true, build: 99);
      final result = await checker().check();
      expect(result.outcome, UpdateCheckOutcome.none);
      expect(result.update, isNull);
    });

    test('an unreadable installed versionCode offers nothing', () async {
      installed = null;
      final result = await checker().check();
      expect(result.update, isNull);
    });

    test('dismiss hides that build, a newer one shows again', () async {
      final c = checker();
      final first = await c.check();
      await c.dismiss(first.update!);
      expect(store.dismissed, 12);

      clock = clock.add(const Duration(days: 1));
      expect((await c.check()).update, isNull);

      clock = clock.add(const Duration(days: 1));
      fetchImpl = (_) async => manifestBody(version: '0.9.4', build: 13);
      final next = await c.check();
      expect(next.outcome, UpdateCheckOutcome.available);
      expect(next.update!.version, '0.9.4');
    });
  });
}

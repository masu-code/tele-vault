import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// URL of the release manifest (`latest.json`, see the distribution plan
/// A.1). Empty by default, which disables the whole feature: no request is
/// ever made. Set it at build time:
/// `--dart-define=TV_UPDATE_MANIFEST_URL=https://<host>/televault/latest.json`.
/// It is a public URL, not a credential.
const String kUpdateManifestUrl = String.fromEnvironment('TV_UPDATE_MANIFEST_URL');

/// Elapsed time before the manifest is fetched again.
const Duration kUpdateCheckInterval = Duration(hours: 24);

/// Hard limit for one fetch (connect + response).
const Duration kUpdateFetchTimeout = Duration(seconds: 10);

/// A manifest bigger than this is not a manifest.
const int _maxManifestBytes = 64 * 1024;

/// The newer release found in the manifest.
@immutable
class UpdateInfo {
  const UpdateInfo({
    required this.version,
    required this.build,
    required this.downloadUrl,
  });

  /// Display version, e.g. `0.9.3`.
  final String version;

  /// pubspec build number (the part after `+`).
  final int build;

  /// https page (or APK) that opens when the user taps the banner.
  final String downloadUrl;
}

/// The fields of `latest.json` this app uses. Unknown keys are ignored.
@immutable
class UpdateManifest {
  const UpdateManifest({
    required this.version,
    required this.build,
    required this.prerelease,
    required this.downloadUrl,
  });

  final String version;
  final int build;
  final bool prerelease;

  /// `page_url`, else the universal APK `url`. Always https.
  final String downloadUrl;

  /// Parses a manifest body. Returns null for anything that is not a usable
  /// schema-1 TeleVault manifest (malformed JSON, other schema, missing or
  /// wrongly typed fields, no https download URL).
  static UpdateManifest? parse(String body) {
    final Object? doc;
    try {
      doc = jsonDecode(body);
    } catch (_) {
      return null;
    }
    if (doc is! Map<String, dynamic>) return null;
    if (doc['schema'] != 1) return null;
    final app = doc['app'];
    if (app != null && app != 'televault') return null;
    final version = doc['version'];
    final build = doc['build'];
    if (version is! String || version.isEmpty) return null;
    if (build is! int || build < 0) return null;
    final prerelease = doc['prerelease'];
    if (prerelease != null && prerelease is! bool) return null;

    String? url = _httpsOrNull(doc['page_url']);
    if (url == null) {
      final assets = doc['assets'];
      final universal = assets is Map ? assets['universal'] : null;
      if (universal is Map) url = _httpsOrNull(universal['url']);
    }
    if (url == null) return null;

    return UpdateManifest(
      version: version,
      build: build,
      prerelease: prerelease == true,
      downloadUrl: url,
    );
  }

  static String? _httpsOrNull(Object? value) {
    if (value is! String) return null;
    final uri = Uri.tryParse(value);
    if (uri == null || uri.scheme != 'https' || uri.host.isEmpty) return null;
    return value;
  }
}

/// Split-per-ABI APKs have versionCode `1000 * abi + build`; the universal APK
/// and local builds use the bare build number. Either way `% 1000` is the
/// pubspec build number the manifest speaks in.
int buildFromVersionCode(int versionCode) => versionCode % 1000;

/// True when [manifest] is a stable release newer than the installed app and
/// the user has not dismissed it. Prereleases are never offered.
bool isUpdateAvailable(
  UpdateManifest manifest, {
  required int installedVersionCode,
  int? dismissedBuild,
}) {
  if (manifest.prerelease) return false;
  if (manifest.build <= buildFromVersionCode(installedVersionCode)) return false;
  if (dismissedBuild != null && manifest.build <= dismissedBuild) return false;
  return true;
}

/// At most one fetch per [interval]. A last check in the future (the clock
/// was moved back) does not block.
bool shouldCheckNow({
  required DateTime now,
  required DateTime? lastCheck,
  Duration interval = kUpdateCheckInterval,
}) {
  if (lastCheck == null) return true;
  if (lastCheck.isAfter(now)) return true;
  return now.difference(lastCheck) >= interval;
}

/// Where the checker keeps its small state between launches.
abstract class UpdateStore {
  Future<DateTime?> lastCheck();
  Future<void> setLastCheck(DateTime at);

  /// Raw body of the last manifest fetched, so a launch inside the 24 h
  /// window can still show an update found earlier.
  Future<String?> cachedManifest();
  Future<void> setCachedManifest(String body);

  /// Highest build the user dismissed.
  Future<int?> dismissedBuild();
  Future<void> setDismissedBuild(int build);
}

class PrefsUpdateStore implements UpdateStore {
  static const _kLastCheck = 'update_last_check';
  static const _kManifest = 'update_manifest';
  static const _kDismissed = 'update_dismissed_build';

  @override
  Future<DateTime?> lastCheck() async {
    final prefs = await SharedPreferences.getInstance();
    final ms = prefs.getInt(_kLastCheck);
    return ms == null ? null : DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true);
  }

  @override
  Future<void> setLastCheck(DateTime at) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setInt(_kLastCheck, at.millisecondsSinceEpoch);
  }

  @override
  Future<String?> cachedManifest() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_kManifest);
  }

  @override
  Future<void> setCachedManifest(String body) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kManifest, body);
  }

  @override
  Future<int?> dismissedBuild() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getInt(_kDismissed);
  }

  @override
  Future<void> setDismissedBuild(int build) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setInt(_kDismissed, build);
  }
}

enum UpdateCheckOutcome {
  /// No manifest URL configured (or it is not https): nothing was done.
  disabled,

  /// Checked less than 24 h ago; only the cached manifest was consulted.
  throttled,

  /// No connectivity: nothing was fetched (and the day was not consumed).
  offline,

  /// The fetch or the manifest failed; swallowed.
  failed,

  /// The installed app is current, or the user dismissed this build.
  none,

  /// A newer stable build exists; see [UpdateCheckResult.update].
  available,
}

@immutable
class UpdateCheckResult {
  const UpdateCheckResult(this.outcome, [this.update]);
  final UpdateCheckOutcome outcome;

  /// Non-null only when something should be shown to the user.
  final UpdateInfo? update;
}

/// Downloads the manifest text. Throws on any failure.
typedef ManifestFetcher = Future<String> Function(Uri url);

/// Checks the release manifest for a newer build. Never installs anything:
/// the only product is an [UpdateInfo] the UI may show. Every dependency is
/// injectable, so tests need no network, plugin or real clock.
class UpdateChecker {
  UpdateChecker({
    required this.manifestUrl,
    required this.store,
    required this.installedVersionCode,
    required this.isOnline,
    required this.fetch,
    DateTime Function()? now,
    this.interval = kUpdateCheckInterval,
    this.timeout = kUpdateFetchTimeout,
  }) : _now = now ?? DateTime.now;

  /// The production wiring: shared preferences, connectivity_plus,
  /// package_info_plus and `dart:io` HttpClient. Nothing runs until
  /// [check] is called, and with an empty [manifestUrl] nothing ever does.
  factory UpdateChecker.standard({String manifestUrl = kUpdateManifestUrl}) {
    return UpdateChecker(
      manifestUrl: manifestUrl,
      store: PrefsUpdateStore(),
      installedVersionCode: () async {
        final info = await PackageInfo.fromPlatform();
        return int.tryParse(info.buildNumber);
      },
      isOnline: () async {
        final results = await Connectivity().checkConnectivity();
        return results.any((r) => r != ConnectivityResult.none);
      },
      fetch: fetchManifestText,
    );
  }

  final String manifestUrl;
  final UpdateStore store;

  /// Installed versionCode, or null when it cannot be read.
  final Future<int?> Function() installedVersionCode;
  final Future<bool> Function() isOnline;
  final ManifestFetcher fetch;
  final DateTime Function() _now;
  final Duration interval;
  final Duration timeout;

  Uri? get _uri {
    final raw = manifestUrl.trim();
    if (raw.isEmpty) return null;
    final uri = Uri.tryParse(raw);
    if (uri == null || uri.scheme != 'https' || uri.host.isEmpty) return null;
    return uri;
  }

  /// Runs one check. Never throws; only the outcome code is logged.
  Future<UpdateCheckResult> check() async {
    final result = await _check();
    if (result.outcome != UpdateCheckOutcome.disabled) {
      debugPrint('TVUPDATE: ${result.outcome.name}');
    }
    return result;
  }

  Future<UpdateCheckResult> _check() async {
    final uri = _uri;
    if (uri == null) return const UpdateCheckResult(UpdateCheckOutcome.disabled);
    try {
      final last = await store.lastCheck();
      if (!shouldCheckNow(now: _now(), lastCheck: last, interval: interval)) {
        return _evaluate(await store.cachedManifest(), UpdateCheckOutcome.throttled);
      }
      if (!await isOnline()) {
        return _evaluate(await store.cachedManifest(), UpdateCheckOutcome.offline);
      }
      String body;
      try {
        body = await fetch(uri).timeout(timeout);
      } catch (_) {
        // The attempt counts: a broken server is not retried on every launch.
        await store.setLastCheck(_now());
        return _evaluate(await store.cachedManifest(), UpdateCheckOutcome.failed);
      }
      await store.setLastCheck(_now());
      if (UpdateManifest.parse(body) == null) {
        return _evaluate(await store.cachedManifest(), UpdateCheckOutcome.failed);
      }
      await store.setCachedManifest(body);
      return _evaluate(body, UpdateCheckOutcome.none);
    } catch (_) {
      return const UpdateCheckResult(UpdateCheckOutcome.failed);
    }
  }

  /// Applies the version rules to [body]. [fallback] is the outcome reported
  /// when there is nothing to offer.
  Future<UpdateCheckResult> _evaluate(String? body, UpdateCheckOutcome fallback) async {
    final manifest = body == null ? null : UpdateManifest.parse(body);
    if (manifest == null) return UpdateCheckResult(fallback);
    final installed = await installedVersionCode();
    if (installed == null) return UpdateCheckResult(fallback);
    final available = isUpdateAvailable(
      manifest,
      installedVersionCode: installed,
      dismissedBuild: await store.dismissedBuild(),
    );
    if (!available) return UpdateCheckResult(fallback);
    return UpdateCheckResult(
      fallback == UpdateCheckOutcome.none ? UpdateCheckOutcome.available : fallback,
      UpdateInfo(
        version: manifest.version,
        build: manifest.build,
        downloadUrl: manifest.downloadUrl,
      ),
    );
  }

  /// Hides [update] (and anything older) until a newer build appears.
  Future<void> dismiss(UpdateInfo update) => store.setDismissedBuild(update.build);
}

/// GET [url] with the bare minimum: no cookies, no custom headers, no user
/// agent, redirects limited by the framework, body capped at 64 KB.
Future<String> fetchManifestText(Uri url) async {
  final client = HttpClient()
    ..connectionTimeout = kUpdateFetchTimeout
    ..userAgent = null;
  try {
    final request = await client.getUrl(url);
    request.headers.set(HttpHeaders.acceptHeader, 'application/json');
    final response = await request.close();
    if (response.statusCode != HttpStatus.ok) {
      throw HttpException('status ${response.statusCode}');
    }
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in response) {
      bytes.add(chunk);
      if (bytes.length > _maxManifestBytes) {
        throw const HttpException('manifest too large');
      }
    }
    return utf8.decode(bytes.takeBytes());
  } finally {
    client.close(force: true);
  }
}

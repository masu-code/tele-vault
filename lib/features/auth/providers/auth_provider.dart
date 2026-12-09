import 'dart:async';
import 'dart:io';
import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart' show AppLifecycleListener;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:t/t.dart' as t;
import 'package:tg/tg.dart' as tg;
import '../../../core/api_credentials_service.dart';
import '../../../core/telegram/client.dart';
import '../../../core/telegram/io_socket.dart';
import '../../explorer/providers/index_provider.dart';
import '../../profile/providers/profile_provider.dart';
import '../session_cleanup.dart';
import 'connection_provider.dart';
import 'session_cleanup_provider.dart';

/// Shown on the login screen after the server ended the session (logged out
/// from another device, terminated in Telegram's settings).
const sessionRevokedMessage =
    'Your session was closed from another device. Please sign in again.';

enum AuthStep { initial, waitingCode, waitingPassword, authenticated }

class AuthState {
  final AuthStep step;
  final String? phoneNumber;
  final String? phoneCodeHash;
  final t.AccountPassword? accountPassword;
  final bool isLoading;
  final String? error;

  /// True only while the cold-start session restore is still running. This is
  /// deliberately NOT the same thing as [isLoading]: the app picks its root
  /// widget off this flag, and using [isLoading] for it meant every Send Code
  /// tap (isLoading true, step still initial) swapped the root out from under
  /// the live PhoneScreen. That tore down the Navigator mid-request, so when
  /// sendCode came back with a code on its way, the screen that was listening
  /// for it no longer existed — login just bounced back to an empty phone
  /// field with no code screen and no error.
  final bool restoring;

  /// True until this install has its own Telegram api_id/api_hash saved —
  /// see [ApiCredentialsService]. The app shows [ApiCredentialsScreen] for
  /// this instead of anything session-related; it's checked first, before
  /// [restoring] even starts a session-restore attempt.
  final bool needsApiCredentials;

  /// Signed in, but Telegram cannot be reached right now (no network, DNS or
  /// connect failures). The session is kept: the app runs from the cached
  /// index and the device, and reconnects when the network returns. Never
  /// set by anything but a transport failure (see [AuthNotifier]).
  final bool offline;

  const AuthState({
    this.step = AuthStep.initial,
    this.phoneNumber,
    this.phoneCodeHash,
    this.accountPassword,
    this.isLoading = false,
    this.error,
    this.restoring = true,
    this.needsApiCredentials = false,
    this.offline = false,
  });

  bool get isAuthenticated => step == AuthStep.authenticated;

  AuthState copyWith({
    AuthStep? step,
    String? phoneNumber,
    String? phoneCodeHash,
    t.AccountPassword? accountPassword,
    bool? isLoading,
    String? error,
    bool? restoring,
    bool? needsApiCredentials,
    bool? offline,
  }) => AuthState(
    step: step ?? this.step,
    phoneNumber: phoneNumber ?? this.phoneNumber,
    phoneCodeHash: phoneCodeHash ?? this.phoneCodeHash,
    accountPassword: accountPassword ?? this.accountPassword,
    isLoading: isLoading ?? this.isLoading,
    error: error,
    restoring: restoring ?? this.restoring,
    needsApiCredentials: needsApiCredentials ?? this.needsApiCredentials,
    offline: offline ?? this.offline,
  );
}

/// What one check of the saved session found.
enum SessionCheck {
  /// Telegram answered: the session works.
  alive,

  /// Telegram confirmed (through [TelegramService.confirmRevocation]'s probe
  /// on the home DC) that the session is gone. The only outcome that logs out.
  dead,

  /// Telegram could not be reached (network, DNS, socket or connect timeout).
  unreachable,

  /// Telegram answered but did not settle it (FLOOD_WAIT, another error, an
  /// auth error the probe did not confirm). Treated as signed in and online.
  inconclusive,
}

/// The cheap authenticated request a session check makes: the error message
/// it came back with (null on success) and the user id when it succeeded.
/// Throws on a transport failure.
typedef SessionProbe = Future<({String? error, int? userId})> Function();

class AuthNotifier extends StateNotifier<AuthState> {
  AuthNotifier({
    SessionCleanup? cleanup,
    Stream<List<ConnectivityResult>>? connectivityChanges,
    Future<bool> Function()? hasNetwork,
    Future<void> Function()? onReconnected,
    @visibleForTesting SessionProbe? sessionProbe,
    @visibleForTesting Duration startupNetworkBudget = coldStartNetworkBudget,
  })  : _cleanup = cleanup ?? SessionCleanup.minimal(),
        _hasNetwork = hasNetwork ?? _deviceHasNetwork,
        _reloadAfterReconnect = onReconnected,
        _probe = sessionProbe ?? _probeSelf,
        _startupBudget = startupNetworkBudget,
        super(const AuthState()) {
    _listenForRevocation();
    _listenForConnectivity(connectivityChanges);
    _init();
  }

  /// Test-only: starts at [initial] and skips the cold-start session restore,
  /// so widget tests can drive the auth state without touching the network.
  @visibleForTesting
  AuthNotifier.withoutRestore(
    AuthState initial, {
    SessionCleanup? cleanup,
    Stream<List<ConnectivityResult>>? connectivityChanges,
    Future<void> Function()? onReconnected,
    SessionProbe? sessionProbe,
  })  : _cleanup = cleanup ?? SessionCleanup.minimal(),
        _hasNetwork = _deviceHasNetwork,
        _reloadAfterReconnect = onReconnected,
        _probe = sessionProbe ?? _probeSelf,
        _startupBudget = coldStartNetworkBudget,
        super(initial) {
    _listenForRevocation();
    _listenForConnectivity(connectivityChanges);
  }

  final SessionCleanup _cleanup;

  /// Longest the cold start waits for Telegram before showing the app. The
  /// splash never waits on the network beyond this: an offline start goes
  /// straight to the gallery (cached index, device photos), and a check still
  /// running carries on in the background.
  static const coldStartNetworkBudget = Duration(milliseconds: 1500);

  /// How often a signed-in app that is offline tries to reach Telegram again,
  /// on top of the connectivity and app-resume triggers (a Wi-Fi network that
  /// regains internet access does not change the connectivity state).
  static const offlineRetryInterval = Duration(seconds: 60);

  final Future<bool> Function() _hasNetwork;
  final Future<void> Function()? _reloadAfterReconnect;
  final SessionProbe _probe;
  final Duration _startupBudget;

  StreamSubscription<List<ConnectivityResult>>? _connectivitySub;
  AppLifecycleListener? _lifecycle;
  Timer? _offlineRetry;

  /// The session check in flight, shared by the cold start, the connectivity
  /// and resume triggers and the periodic retry.
  Future<SessionCheck>? _checking;

  /// Telegram answered at least once since the app last was offline (or
  /// signed in): the next answer after an offline spell reloads the index.
  bool _online = false;

  /// Central revocation handling: [TelegramService] confirms (with a probe)
  /// that the server dropped the session and calls back here.
  void _listenForRevocation() {
    TelegramService.instance.onSessionRevoked = _onSessionRevoked;
  }

  /// Reconnects when the network comes back ([connectivityChanges]) and when
  /// the app resumes; marks the app offline when the device loses every
  /// network. Neither ever signs out: only a confirmed revocation does.
  void _listenForConnectivity(Stream<List<ConnectivityResult>>? changes) {
    _connectivitySub = changes?.listen(_onConnectivity, onError: (Object _) {});
    try {
      _lifecycle = AppLifecycleListener(onResume: () => unawaited(retryConnection()));
    } catch (_) {
      // No widgets binding (plain unit tests): no resume trigger.
    }
  }

  void _onConnectivity(List<ConnectivityResult> results) {
    if (_teardown != null || !state.isAuthenticated) return;
    if (results.every((r) => r == ConnectivityResult.none)) {
      _setOffline(true);
      return;
    }
    unawaited(retryConnection());
  }

  @override
  void dispose() {
    if (TelegramService.instance.onSessionRevoked == _onSessionRevoked) {
      TelegramService.instance.onSessionRevoked = null;
    }
    _connectivitySub?.cancel();
    _lifecycle?.dispose();
    _offlineRetry?.cancel();
    super.dispose();
  }

  /// The teardown in progress, if any: log out, a revocation and the queue's
  /// own report of a dead session can overlap, and must run once.
  Future<void>? _teardown;

  /// The user chose "Log out": ends the session on the server (best effort),
  /// drops it from the device, clears the account's local state and returns to
  /// the login screen. The backup registry is kept (see [SessionCleanup]).
  Future<void> logOut() => _leaveSession(serverSide: true);

  /// A revocation [TelegramService] confirmed: the same local cleanup as
  /// [logOut] without the `auth.logOut` RPC (the server already did it), and
  /// the login screen says why.
  Future<void> _onSessionRevoked() async {
    // Not signed in (cold-start restore, which handles a dead key itself, or
    // already on the login screen): nothing to leave.
    if (!state.isAuthenticated) return;
    await _leaveSession(serverSide: false, notice: sessionRevokedMessage);
  }

  Future<void> _leaveSession({required bool serverSide, String? notice}) {
    final inFlight = _teardown;
    if (inFlight != null) return inFlight;
    // First, before any await: no reconnect (periodic retry, connectivity,
    // resume) may reload the index while the cleanup clears it. The
    // connectivity and resume listeners stay (a later login needs them) but
    // do nothing while [_teardown] is set or nobody is signed in.
    _online = false;
    _offlineRetry?.cancel();
    _offlineRetry = null;
    final run = () async {
      await _cleanup.run(serverSide: serverSide);
      // restoring:false is what lets the app show the login screen: the
      // default (true) is the cold-start splash.
      if (mounted) {
        state = AuthState(step: AuthStep.initial, restoring: false, error: notice);
      }
    }();
    _teardown = run;
    run.whenComplete(() {
      if (identical(_teardown, run)) _teardown = null;
    }).ignore();
    return run;
  }

  /// Test-only: pushes an arbitrary state through, for driving the screens
  /// that react to it.
  @visibleForTesting
  void debugSetState(AuthState next) => state = next;

  Future<void> _init() async {
    await ApiCredentialsService.instance.init();
    if (!ApiCredentialsService.instance.hasCredentials) {
      // Nothing to restore — without an api_id/api_hash there was never a
      // way for this install to have logged in before. Skip straight past
      // session restore instead of letting TelegramService.connect() run
      // with no credentials to hand it.
      state = state.copyWith(restoring: false, needsApiCredentials: true);
      return;
    }
    try {
      await _restoreSavedSession();
    } finally {
      // However that turned out, the cold-start check is over. This must run
      // on every path: the app shows a splash while `restoring` is true, so
      // leaving it set would freeze the launch on the splash forever.
      // copyWith clears `error` unless it's passed, and the expired-session
      // message set below has to survive.
      state = state.copyWith(
        restoring: false,
        isLoading: false,
        error: state.error,
      );
    }
  }

  /// Called once [ApiCredentialsScreen] has saved this install's
  /// credentials. There is nothing to restore yet (a fresh install can't
  /// have a saved session without credentials to have logged in with in the
  /// first place) — just clears the gate so the app moves on to the normal
  /// phone-number screen.
  void credentialsSaved() {
    state = state.copyWith(needsApiCredentials: false, restoring: false);
  }

  /// Shown on the login screen when the cold start's check confirmed the
  /// saved session is gone.
  static const sessionExpiredMessage =
      'Your Telegram session expired. Please sign in again.';

  /// Cold start. The saved session is loaded from disk (no network) and the
  /// app opens as signed in whatever the connectivity: offline it runs from
  /// the cached index and the device, like any gallery. Telegram is asked
  /// whether the session still works, but the splash waits for the answer at
  /// most [_startupBudget]; a later answer is applied in the background.
  ///
  /// NEVER is the session dropped on a transport failure (no network, DNS,
  /// socket or connect timeout, airplane mode) or a FLOOD_WAIT: that wiped the
  /// session file, the index cache and the profile and forced a full re-login
  /// (phone + OTP + 2FA) because the network was down. Only a revocation that
  /// [TelegramService.confirmRevocation] confirms on the home DC signs out.
  Future<void> _restoreSavedSession() async {
    state = state.copyWith(isLoading: true);
    bool loaded;
    try {
      loaded = await TelegramService.instance.loadSavedSession();
    } catch (e) {
      debugPrint('TVAUTH: _init session file unreadable (${e.runtimeType})');
      loaded = false;
    }
    debugPrint('TVAUTH: _init session loaded=$loaded');
    if (!loaded) {
      state = state.copyWith(step: AuthStep.initial, isLoading: false);
      return;
    }

    final network = _hasNetwork().catchError((Object _) => true);
    final check = _checkSession();
    final early = await _withinBudget(check);
    debugPrint('TVAUTH: _init sessionAlive=${early?.name ?? 'pending'}');
    if (early == SessionCheck.dead) {
      // The same local cleanup as a revocation while the app is open
      // (session, index cache, workers), without the log-out RPC.
      await _leaveSession(serverSide: false, notice: sessionExpiredMessage);
      return;
    }

    final bool offline;
    if (early == null) {
      // Still trying: offline right away when the device has no network at
      // all, otherwise the background check decides.
      offline = !await network;
    } else {
      offline = early == SessionCheck.unreachable;
    }
    if (early == SessionCheck.alive || early == SessionCheck.inconclusive) {
      _online = true;
    }
    state = state.copyWith(
      step: AuthStep.authenticated,
      isLoading: false,
      offline: offline,
    );
    if (offline) _setOffline(true);
    if (early == null) unawaited(check.then(_applyCheck));
  }

  /// [check]'s result if it arrives within [_startupBudget], else null (it
  /// keeps running). No timer outlives the wait.
  Future<SessionCheck?> _withinBudget(Future<SessionCheck> check) {
    final done = Completer<SessionCheck?>();
    final timer = Timer(_startupBudget, () {
      if (!done.isCompleted) done.complete(null);
    });
    check.then((r) {
      timer.cancel();
      if (!done.isCompleted) done.complete(r);
    });
    return done.future;
  }

  /// Tries to reach Telegram again while signed in and offline (the network
  /// came back, the app resumed, the periodic retry). Online again: clears
  /// the offline state and reloads (see [_reloadAfterReconnect]). A confirmed
  /// revocation signs out; anything else leaves the session alone.
  Future<void> retryConnection() async {
    if (_teardown != null || !state.isAuthenticated || !state.offline) return;
    await _applyCheck(await _checkSession());
  }

  Future<void> _applyCheck(SessionCheck result) async {
    if (!mounted || _teardown != null || !state.isAuthenticated) return;
    debugPrint('TVAUTH: session check ${result.name}');
    switch (result) {
      case SessionCheck.dead:
        // A revocation the probe's handler is already tearing down joins it.
        await _leaveSession(serverSide: false, notice: sessionExpiredMessage);
      case SessionCheck.unreachable:
        _setOffline(true);
      case SessionCheck.alive:
      case SessionCheck.inconclusive:
        _setOffline(false);
        if (_online) return;
        _online = true;
        final reload = _reloadAfterReconnect;
        if (reload == null || _teardown != null) return;
        try {
          await reload();
        } catch (e) {
          debugPrint('TVAUTH: reload after reconnect failed (${e.runtimeType})');
        }
    }
  }

  void _setOffline(bool offline) {
    if (!mounted) return;
    if (offline && _teardown != null) return;
    if (offline) {
      _online = false;
      _offlineRetry ??= Timer.periodic(
        offlineRetryInterval,
        (_) => unawaited(retryConnection()),
      );
    } else {
      _offlineRetry?.cancel();
      _offlineRetry = null;
    }
    if (state.offline != offline) {
      state = state.copyWith(offline: offline, error: state.error);
    }
  }

  /// One check of the saved session, shared by concurrent callers: a fresh
  /// connection on the saved key, then one cheap authenticated request.
  Future<SessionCheck> _checkSession() {
    final inFlight = _checking;
    if (inFlight != null) return inFlight;
    final run = _runCheck().catchError((Object _) => SessionCheck.inconclusive);
    _checking = run;
    run.whenComplete(() {
      if (identical(_checking, run)) _checking = null;
    }).ignore();
    return run;
  }

  /// Longest one session check may take to connect, and to get its answer.
  static const _checkTimeout = Duration(seconds: 30);

  Future<SessionCheck> _runCheck() async {
    try {
      // Reuses the saved key (never a new handshake) and is shared with any
      // reconnect [TelegramService.call] starts meanwhile.
      await TelegramService.instance.reconnect().timeout(_checkTimeout);
    } catch (e) {
      // Whatever the error: no connection was made, so Telegram said nothing
      // about the session (tg's own 'connection closed' is a StateError).
      debugPrint('TVAUTH: session check could not connect (${e.runtimeType})');
      return SessionCheck.unreachable;
    }
    final ({String? error, int? userId}) probe;
    try {
      probe = await _probe().timeout(_checkTimeout);
    } catch (e) {
      debugPrint('TVAUTH: session check inconclusive (${e.runtimeType})');
      return isNetworkError(e) ? SessionCheck.unreachable : SessionCheck.inconclusive;
    }
    final error = probe.error;
    if (error == null) {
      // Records which account the backup registry belongs to (first run of
      // this build) or notices a different one. Best effort.
      await _bindAccount(probe.userId);
      return SessionCheck.alive;
    }
    if (!isRevocationError(error)) return SessionCheck.inconclusive;
    // Only a hint: AUTH_KEY_UNREGISTERED also shows up as a one-off. The
    // probe confirms it on the home DC over a fresh connection, and treats an
    // offline / flooded / other answer as not confirmed.
    bool confirmed;
    try {
      confirmed = await TelegramService.instance.confirmRevocation();
    } catch (e) {
      confirmed = false;
    }
    return confirmed ? SessionCheck.dead : SessionCheck.inconclusive;
  }

  /// Transport failures: the network is down or Telegram is unreachable.
  /// They say nothing about the session and never sign out.
  @visibleForTesting
  static bool isNetworkError(Object e) =>
      e is SocketException ||
      e is SocketDeadException ||
      e is TimeoutException ||
      e is OSError ||
      e is HandshakeException ||
      // tg fails every pending call with this when the socket closes.
      (e is StateError && e.message.contains('connection closed'));

  /// The real [SessionProbe]: `users.getFullUser` for self.
  static Future<({String? error, int? userId})> _probeSelf() async {
    final result = await TelegramService.instance
        .call((c) => c.users.getFullUser(id: const t.InputUserSelf()));
    final message = result.error?.errorMessage;
    if (message != null) return (error: message, userId: null);
    final full = result.result;
    final user = full is t.UsersUserFull ? full.fullUser : null;
    return (error: null, userId: user is t.UserFull ? user.id : null);
  }

  /// Whether the device has any network at all (Wi-Fi, mobile, ethernet,
  /// VPN...). Unknown counts as yes: this only decides how early the offline
  /// badge shows, never the session.
  static Future<bool> _deviceHasNetwork() async {
    try {
      final results = await Connectivity().checkConnectivity();
      return results.any((r) => r != ConnectivityResult.none);
    } catch (_) {
      return true;
    }
  }

  /// Ties the backup registry to the logged-in account (see
  /// [SessionCleanup.bindAccount]). A failure is logged and ignored.
  Future<void> _bindAccount(int? userId) async {
    if (userId == null) return;
    try {
      await _cleanup.bindAccount(userId);
    } catch (e) {
      debugPrint('TVAUTH: registry account bind failed (${e.runtimeType})');
    }
  }

  /// The Telegram user id of a successful sign-in result, if it carries one.
  static int? _userIdOf(t.AuthAuthorizationBase? authorization) {
    if (authorization is! t.AuthAuthorization) return null;
    final user = authorization.user;
    return user is t.User ? user.id : null;
  }

  /// A fresh login succeeded: saves the session, binds the registry to the
  /// account (before any upload starts) and schedules the background backup
  /// that log out cancelled.
  Future<void> _finishLogin(t.AuthAuthorizationBase? authorization) async {
    await TelegramService.instance.saveSession();
    await _bindAccount(_userIdOf(authorization));
    try {
      await _cleanup.resumeBackgroundTasks();
    } catch (e) {
      debugPrint('TVAUTH: background backup not scheduled (${e.runtimeType})');
    }
    state = state.copyWith(step: AuthStep.authenticated, isLoading: false);
  }

  /// How long to wait for one auth request before giving up on it. Generous
  /// on purpose: sendCode in particular routinely takes well over 20s on a
  /// cold connection, and cutting it short is what used to trigger the
  /// replay described in [_withReconnect].
  static const _authTimeout = Duration(seconds: 45);

  /// Runs an MTProto [action] with one transparent reconnect-and-retry on a
  /// transport failure. Protocol responses (PHONE_CODE_INVALID,
  /// SESSION_PASSWORD_NEEDED, …) arrive as `result.error` inside the returned
  /// value — they are NOT thrown, so they pass straight through without
  /// triggering a retry.
  ///
  /// [replayable] is the important knob. A [SocketDeadException] fails fast
  /// *before* the request reaches the server, so replaying it is always safe.
  /// A timeout or a mid-flight socket error is NOT that: the server may well
  /// have received and acted on the request, and we simply didn't hear back.
  /// Replaying `auth.sendCode` in that situation actively broke login — the
  /// code had already been delivered, the replay went out over a brand-new
  /// auth key created by the reconnect, and the phoneCodeHash it returned
  /// belonged to a different session than the one the user was about to sign
  /// in on. Anything that consumes or issues a one-time code passes
  /// `replayable: false` and surfaces the timeout instead.
  Future<T> _withReconnect<T>(
    Future<T> Function() action, {
    bool replayable = true,
  }) async {
    Future<T> retry(String why, Object e) async {
      debugPrint('TVAUTH: _withReconnect $why, reconnecting: $e');
      await TelegramService.instance.reconnect();
      return action().timeout(_authTimeout);
    }

    try {
      return await action().timeout(_authTimeout);
    } on SocketDeadException catch (e) {
      // Fail-fast: never reached the server, safe to replay either way.
      return retry('socket dead', e);
    } on TimeoutException catch (e) {
      if (!replayable) rethrow;
      return retry('timeout', e);
    } on SocketException catch (e) {
      if (!replayable) rethrow;
      return retry('socket exception', e);
    }
  }

  /// Call when something has confirmed the saved session is genuinely dead
  /// (not a transient transport blip) — e.g. AUTH_KEY_UNREGISTERED persisting
  /// across many reconnect attempts on different requests, which reusing the
  /// same key can never recover from; only a fresh login can. Clears the
  /// saved session and drops back to the phone-number screen so the user
  /// sees they need to log in again, instead of the app silently retrying a
  /// dead key forever in the background.
  Future<void> invalidateSession() => _leaveSession(serverSide: false);

  String _friendlyError(Object e) {
    if (e is TimeoutException ||
        e is SocketDeadException ||
        e is SocketException) {
      return 'Connection problem. Please try again.';
    }
    return e.toString();
  }

  /// Turns a raw MTProto error string into something a person can act on.
  /// These used to be shown verbatim, so a rate-limited login read
  /// "FLOOD_WAIT_10021" — which looks like a crash, tells you nothing about
  /// what to do, and hides the one fact that matters: retrying right now
  /// makes it worse, not better.
  @visibleForTesting
  static String friendlyRpcError(String message) {
    final flood = RegExp(r'^FLOOD_WAIT_(\d+)$').firstMatch(message);
    if (flood != null) {
      final wait = _humanDuration(int.parse(flood.group(1)!));
      return 'Too many sign-in attempts — Telegram has paused this app for '
          '$wait. Trying again before then only extends the wait.';
    }
    return switch (message) {
      'PHONE_NUMBER_INVALID' =>
        "That number isn't valid. Include the country code, like "
            '+1 234 567 8900.',
      'PHONE_NUMBER_BANNED' => 'Telegram has banned this phone number.',
      'PHONE_CODE_INVALID' => "That code isn't right. Check it and try again.",
      'PHONE_CODE_EXPIRED' => 'That code expired. Request a new one.',
      'PHONE_CODE_EMPTY' => 'Enter the code Telegram sent you.',
      'PASSWORD_HASH_INVALID' => 'Wrong password.',
      'SESSION_PASSWORD_NEEDED' =>
        'This account has two-step verification enabled.',
      _ => message,
    };
  }

  static String _humanDuration(int seconds) {
    if (seconds < 60) return '$seconds seconds';
    final minutes = (seconds / 60).round();
    if (minutes < 60) return '$minutes minute${minutes == 1 ? '' : 's'}';
    final hours = seconds ~/ 3600;
    final remainder = ((seconds % 3600) / 60).round();
    final hoursPart = '$hours hour${hours == 1 ? '' : 's'}';
    if (remainder == 0) return hoursPart;
    return '$hoursPart ${remainder}m';
  }

  /// Telegram wants a bare `+<digits>` number. People type spaces, dashes,
  /// dots, slashes and parentheses out of habit, and a number pasted from
  /// another app often carries invisible characters too: non-breaking, thin
  /// and narrow spaces, and the bidi / format marks (U+200E, U+202A-U+202E,
  /// U+2066-U+2069, U+FEFF) phones wrap a copied number in. Those used to hide
  /// the leading "+" from the old check, so a pasted "+58 412 555 1234" went
  /// out without its country prefix and never got a code. Everything but the
  /// digits goes; a leading "+" (after any of those characters) or "00"
  /// becomes a single "+".
  static String normalizePhone(String input) {
    // Everything but digits and '+' (whitespace of every kind, separators,
    // invisible format characters).
    final kept = input.replaceAll(RegExp(r'[^0-9+]'), '');
    final plus = kept.startsWith('+');
    final digits = kept.replaceAll('+', '');
    if (!plus && digits.startsWith('00')) {
      return '+${digits.substring(2)}';
    }
    return plus ? '+$digits' : digits;
  }

  /// Fewest digits a phone number with its country code can have.
  static const minPhoneDigits = 7;

  /// Most digits an E.164 number can have.
  static const maxPhoneDigits = 15;

  /// Whether [input], once [normalizePhone]d, has a plausible digit count.
  /// Only a truly invalid number (too short or too long) fails: formatting
  /// never does.
  static bool isValidPhone(String input) {
    final digits = normalizePhone(input).replaceAll('+', '').length;
    return digits >= minPhoneDigits && digits <= maxPhoneDigits;
  }

  Future<void> sendCode(String rawPhoneNumber) async {
    final phoneNumber = normalizePhone(rawPhoneNumber);
    state = state.copyWith(isLoading: true, error: null);
    final started = DateTime.now();
    void trace(String what) => debugPrint(
      'TVAUTH: sendCode $what (+${DateTime.now().difference(started).inMilliseconds}ms)',
    );
    try {
      // Reuse a live connection instead of handshaking again. connect()
      // always negotiates a NEW authorization key, so calling it on every
      // Send Code tap both cost a full DH round trip before the request even
      // started and orphaned the key any earlier code had been issued on.
      if (!TelegramService.instance.isUsable) {
        trace('connecting');
        await TelegramService.instance.connect().timeout(
          const Duration(seconds: 30),
        );
      }
      trace('connected');

      // replayable: false — sendCode issues a real one-time code. Replaying
      // it after a timeout double-sends the code AND (because the retry runs
      // over the reconnect's brand-new auth key) hands back a phoneCodeHash
      // bound to a different session than the one signIn will use.
      Future<t.Result<t.AuthSentCodeBase>> send() => _withReconnect(
        () => TelegramService.instance.client.auth.sendCode(
          apiId: ApiCredentialsService.instance.apiId!,
          apiHash: ApiCredentialsService.instance.apiHash!,
          phoneNumber: phoneNumber,
          settings: const t.CodeSettings(
            allowFlashcall: false,
            currentNumber: true,
            allowAppHash: false,
            allowMissedCall: false,
            allowFirebase: false,
            unknownNumber: false,
          ),
        ),
        replayable: false,
      );

      var result = await send();
      trace('sendCode returned error=${result.error?.errorMessage}');

      // Handle DC migration (PHONE_MIGRATE_X)
      if (result.error != null) {
        final errorMsg = result.error!.errorMessage;
        if (errorMsg.startsWith('PHONE_MIGRATE_')) {
          final dcId = int.parse(errorMsg.split('_').last);
          trace('migrating to DC $dcId');
          await TelegramService.instance
              .reconnectToDc(dcId)
              .timeout(const Duration(seconds: 30));
          result = await send();
          trace('post-migrate error=${result.error?.errorMessage}');
        }
      }

      if (result.error != null) {
        state = state.copyWith(
          isLoading: false,
          error: friendlyRpcError(result.error!.errorMessage),
        );
        return;
      }

      final sentCode = result.result as t.AuthSentCode;
      state = state.copyWith(
        step: AuthStep.waitingCode,
        phoneNumber: phoneNumber,
        phoneCodeHash: sentCode.phoneCodeHash,
        isLoading: false,
      );
      trace('SUCCESS');
    } catch (e) {
      trace('FAILED: $e');
      // A transport failure here leaves a connection we can't trust — it may
      // be half-open, or wedged behind a request the server never answered.
      // Drop it so the next Send Code tap builds a clean one rather than
      // reusing this via isUsable (which only notices a *detectably* dead
      // socket).
      await TelegramService.instance.dropConnection();
      state = state.copyWith(isLoading: false, error: _friendlyError(e));
    }
  }

  Future<void> signIn(String code) async {
    state = state.copyWith(isLoading: true, error: null);
    try {
      // replayable: false — signIn consumes the one-time code, and the
      // phoneCodeHash is bound to the current session, so a reconnect would
      // invalidate it anyway.
      final result = await _withReconnect(
        () => TelegramService.instance.client.auth.signIn(
          phoneNumber: state.phoneNumber!,
          phoneCodeHash: state.phoneCodeHash!,
          phoneCode: code,
        ),
        replayable: false,
      );

      if (result.error != null) {
        final errorMsg = result.error!.errorMessage;
        if (errorMsg == 'SESSION_PASSWORD_NEEDED') {
          final passResult = await _withReconnect(
            () => TelegramService.instance.client.account.getPassword(),
          );
          final accountPassword = passResult.result as t.AccountPassword;
          state = state.copyWith(
            step: AuthStep.waitingPassword,
            accountPassword: accountPassword,
            isLoading: false,
          );
        } else {
          state = state.copyWith(
            isLoading: false,
            error: friendlyRpcError(errorMsg),
          );
        }
        return;
      }

      await _finishLogin(result.result);
    } catch (e) {
      state = state.copyWith(isLoading: false, error: _friendlyError(e));
    }
  }

  Future<void> checkPassword(String password) async {
    debugPrint('TVAUTH: checkPassword START (len=${password.length})');
    state = state.copyWith(isLoading: true, error: null);
    try {
      // SRP params are single-use and time-limited — always fetch fresh.
      debugPrint('TVAUTH: checkPassword getPassword...');
      final passResult = await _withReconnect(
        () => TelegramService.instance.client.account.getPassword(),
      );
      debugPrint(
        'TVAUTH: checkPassword getPassword done, error=${passResult.error?.errorMessage}',
      );
      final accountPassword = passResult.result as t.AccountPassword;
      debugPrint('TVAUTH: checkPassword computing SRP...');
      final srp = await tg.check2FA(accountPassword, password);
      debugPrint(
        'TVAUTH: checkPassword SRP done, calling checkPassword RPC...',
      );
      // replayable: false — the SRP proof is computed against the params we
      // just fetched on THIS session; replaying it over a new auth key can
      // only fail (and burns a 2FA attempt).
      final result = await _withReconnect(
        () => TelegramService.instance.client.auth.checkPassword(password: srp),
        replayable: false,
      );
      debugPrint(
        'TVAUTH: checkPassword RPC done, error=${result.error?.errorMessage}',
      );

      if (result.error != null) {
        state = state.copyWith(
          isLoading: false,
          error: friendlyRpcError(result.error!.errorMessage),
        );
        return;
      }

      await _finishLogin(result.result);
      debugPrint('TVAUTH: checkPassword SUCCESS, authenticated');
    } catch (e, st) {
      debugPrint('TVAUTH: checkPassword EXCEPTION: $e\n$st');
      state = state.copyWith(isLoading: false, error: _friendlyError(e));
    }
  }
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>((ref) {
  final notifier = AuthNotifier(
    cleanup: ref.read(sessionCleanupProvider),
    connectivityChanges: Connectivity().onConnectivityChanged,
    // Back online: the index (and through it the held uploads, see
    // TransferQueueNotifier) and the profile catch up with Telegram.
    onReconnected: () async {
      unawaited(ref.read(indexProvider.notifier).load());
      unawaited(ref.read(profileProvider.notifier).load());
    },
  );
  // Mirrors AuthState.offline into [offlineProvider] (not fired immediately:
  // a provider must not change another while it is being built).
  final removeListener = notifier.addListener(
    (s) => ref.read(offlineProvider.notifier).state = s.offline,
    fireImmediately: false,
  );
  ref.onDispose(removeListener);
  return notifier;
});

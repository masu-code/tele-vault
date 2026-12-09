import 'package:flutter_riverpod/flutter_riverpod.dart';

/// True while the signed-in app cannot reach Telegram (no network, airplane
/// mode, DNS or connect failures). The session is kept and the app runs from
/// what is on the device: the cached index, device photos, stored thumbnails
/// and previews.
///
/// A mirror of [AuthState.offline], written by `authProvider` (see
/// auth_provider.dart). It lives in its own provider so the widgets that show
/// it (the "Offline" badge, the viewer's offline message) do not have to
/// create the auth notifier, which restores the session as a side effect.
final offlineProvider = StateProvider<bool>((ref) => false);

import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'update_check.dart';

/// The newer release to show in the account sheet, or null.
class UpdateState {
  const UpdateState({this.available});
  final UpdateInfo? available;
}

class UpdateNotifier extends StateNotifier<UpdateState> {
  UpdateNotifier(this._checker) : super(const UpdateState());

  final UpdateChecker _checker;
  bool _checking = false;

  /// Runs the (throttled, silent) check once at a time. Safe to call from any
  /// foreground entry point; a no-op when no manifest URL is configured.
  Future<void> check() async {
    if (_checking) return;
    _checking = true;
    try {
      final result = await _checker.check();
      if (mounted) state = UpdateState(available: result.update);
    } finally {
      _checking = false;
    }
  }

  /// "Not now": hides this build until a newer one is published.
  Future<void> dismiss() async {
    final update = state.available;
    if (update == null) return;
    state = const UpdateState();
    await _checker.dismiss(update);
  }
}

final updateProvider = StateNotifierProvider<UpdateNotifier, UpdateState>(
  (_) => UpdateNotifier(UpdateChecker.standard()),
);

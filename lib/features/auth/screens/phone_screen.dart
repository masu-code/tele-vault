import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../providers/auth_provider.dart';
import 'otp_screen.dart';

class PhoneScreen extends ConsumerStatefulWidget {
  const PhoneScreen({super.key});

  @override
  ConsumerState<PhoneScreen> createState() => _PhoneScreenState();
}

/// Invisible characters a phone wraps a copied number in (left-to-right and
/// embedding marks, isolates, byte order mark, zero-width spaces). Removed as
/// they arrive, so the field never holds text that looks right but is not.
final _invisibleFormatChars = RegExp(r'[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]');

/// Shown when the number has too few (or too many) digits to be one.
const invalidPhoneMessage =
    "That doesn't look like a full phone number. Include the country code, "
    'like +1 234 567 8900.';

class _PhoneScreenState extends ConsumerState<PhoneScreen> {
  final _phoneController = TextEditingController();

  /// Set when Send Code was tapped with a number that cannot be one; cleared
  /// as soon as the field changes.
  bool _showInvalid = false;

  @override
  void initState() {
    super.initState();
    _phoneController.addListener(_onPhoneChanged);
  }

  @override
  void dispose() {
    _phoneController.removeListener(_onPhoneChanged);
    _phoneController.dispose();
    super.dispose();
  }

  /// Rebuilds for the Send Code button's enabled state (typing and pasting
  /// both land here) and drops a stale validation message.
  void _onPhoneChanged() {
    if (!mounted) return;
    setState(() => _showInvalid = false);
  }

  /// Any digit at all enables Send Code: spaces, dashes, dots, parentheses or
  /// a pasted number's hidden characters never keep it disabled.
  bool get _hasDigits =>
      AuthNotifier.normalizePhone(_phoneController.text).replaceAll('+', '').isNotEmpty;

  void _submit() {
    final raw = _phoneController.text;
    if (!AuthNotifier.isValidPhone(raw)) {
      setState(() => _showInvalid = true);
      return;
    }
    ref.read(authProvider.notifier).sendCode(AuthNotifier.normalizePhone(raw));
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);

    // Only on the *transition* into waitingCode. Without the previous-step
    // check this fired on every later emission that kept step == waitingCode
    // — e.g. a failed signIn setting an error — and pushed a second OtpScreen
    // on top of the one the user was already typing into.
    ref.listen(authProvider, (previous, next) {
      if (previous?.step != AuthStep.waitingCode &&
          next.step == AuthStep.waitingCode) {
        Navigator.of(context).push(
          MaterialPageRoute(builder: (_) => const OtpScreen()),
        );
      }
    });

    return Scaffold(
      // Scrollable and min-sized: in landscape (and with the keyboard up on a
      // short screen) the fixed Column overflowed the viewport — the login
      // screen rendered with the yellow-and-black overflow stripes across the
      // Send Code button.
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(Icons.cloud_outlined, size: 56, color: Color(0xFF2AABEE)),
              const SizedBox(height: 24),
              const Text('TeleVault', style: TextStyle(fontSize: 32, fontWeight: FontWeight.bold)),
              const SizedBox(height: 8),
              const Text('Enter your phone number to continue', style: TextStyle(color: Colors.white54)),
              const SizedBox(height: 40),
              TextField(
                controller: _phoneController,
                keyboardType: TextInputType.phone,
                inputFormatters: [
                  FilteringTextInputFormatter.deny(_invisibleFormatChars),
                ],
                textInputAction: TextInputAction.done,
                onSubmitted: (_) {
                  if (!auth.isLoading && _hasDigits) _submit();
                },
                decoration: const InputDecoration(
                  labelText: 'Phone number',
                  hintText: '+1 234 567 8900',
                  prefixIcon: Icon(Icons.phone_outlined),
                  border: OutlineInputBorder(),
                ),
              ),
              if (_showInvalid) ...[
                const SizedBox(height: 12),
                const Text(invalidPhoneMessage, style: TextStyle(color: Colors.redAccent)),
              ] else if (auth.error != null) ...[
                const SizedBox(height: 12),
                Text(auth.error!, style: const TextStyle(color: Colors.redAccent)),
              ],
              const SizedBox(height: 24),
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  onPressed: auth.isLoading || !_hasDigits ? null : _submit,
                  child: auth.isLoading
                      ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Text('Send Code'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

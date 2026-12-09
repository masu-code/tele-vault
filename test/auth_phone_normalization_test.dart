import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tele_vault/features/auth/providers/auth_provider.dart';
import 'package:tele_vault/features/auth/screens/phone_screen.dart';

/// Telegram answers PHONE_NUMBER_INVALID for a number that carries the
/// separators people naturally type ("+58 412-555-1234"), which is exactly
/// what the login hint text invites. Everything but the digits and a leading
/// plus has to go before the number reaches auth.sendCode.
///
/// A number pasted from another app also brings invisible characters (bidi
/// marks, non-breaking or thin spaces); a leading mark hid the "+" from the
/// old check, so a pasted number never got a code.
void main() {
  group('AuthNotifier.normalizePhone', () {
    test('strips spaces, dashes and parentheses but keeps the plus', () {
      expect(AuthNotifier.normalizePhone('+58 412-555 1234'), '+584125551234');
      expect(AuthNotifier.normalizePhone('+1 (234) 567-8900'), '+12345678900');
    });

    test('keeps a number without a plus unprefixed', () {
      expect(AuthNotifier.normalizePhone('584125551234'), '584125551234');
      expect(AuthNotifier.normalizePhone('412 555 1234'), '4125551234');
    });

    test('tolerates surrounding whitespace', () {
      expect(AuthNotifier.normalizePhone('  +584125551234  '), '+584125551234');
    });

    test('leaves an already-clean number untouched', () {
      expect(AuthNotifier.normalizePhone('+584125551234'), '+584125551234');
    });

    test('strips dots and slashes', () {
      expect(AuthNotifier.normalizePhone('+58.412.555.1234'), '+584125551234');
      expect(AuthNotifier.normalizePhone('+58 412/555/1234'), '+584125551234');
    });

    test('strips every kind of whitespace', () {
      // NBSP, thin, narrow no-break, figure, em, ideographic spaces, tab.
      expect(
        AuthNotifier.normalizePhone(
            '+58 412 555 12  3　4\t'),
        '+584125551234',
      );
    });

    test('strips the invisible bidi / format characters a copied number carries', () {
      for (final mark in [
        '‎', '‏', '‪', '‫', '‬', '‭', '‮',
        '⁦', '⁧', '⁨', '⁩', '﻿',
      ]) {
        expect(AuthNotifier.normalizePhone('$mark+58 412 555 1234$mark'), '+584125551234',
            reason: 'U+${mark.codeUnitAt(0).toRadixString(16).toUpperCase()}');
      }
      // The shape a phone's dialer / contacts app copies.
      expect(AuthNotifier.normalizePhone('‪+58 412‑555-1234‬'),
          '+584125551234');
    });

    test('a leading 00 becomes +', () {
      expect(AuthNotifier.normalizePhone('0058 412 555 1234'), '+584125551234');
      expect(AuthNotifier.normalizePhone('‪00 58 412 555 1234'), '+584125551234');
    });

    test('keeps a single leading plus', () {
      expect(AuthNotifier.normalizePhone('++58 412 555 1234'), '+584125551234');
      expect(AuthNotifier.normalizePhone('+ +58-412+5551234'), '+584125551234');
    });

    test('a pasted multi-line block keeps only the number', () {
      expect(AuthNotifier.normalizePhone('\n +58 412 555 1234 \r\n'), '+584125551234');
    });
  });

  group('AuthNotifier.isValidPhone', () {
    test('formatting never makes a number invalid', () {
      expect(AuthNotifier.isValidPhone('‪+58 (412) 555-12.34‬'), isTrue);
      expect(AuthNotifier.isValidPhone('0058 412 555 1234'), isTrue);
    });

    test('too few or too many digits is invalid', () {
      expect(AuthNotifier.isValidPhone('+58 412'), isFalse);
      expect(AuthNotifier.isValidPhone(''), isFalse);
      expect(AuthNotifier.isValidPhone('+1234567890123456'), isFalse);
      expect(AuthNotifier.isValidPhone('+1 234 567'), isTrue);
    });
  });

  group('PhoneScreen', () {
    Future<_RecordingAuth> pumpScreen(WidgetTester tester) async {
      final auth = _RecordingAuth();
      await tester.pumpWidget(ProviderScope(
        overrides: [authProvider.overrideWith((ref) => auth)],
        child: const MaterialApp(home: PhoneScreen()),
      ));
      return auth;
    }

    FilledButton sendButton(WidgetTester tester) =>
        tester.widget<FilledButton>(find.byType(FilledButton));

    testWidgets('a pasted number with spaces enables Send Code and is sent clean',
        (tester) async {
      final auth = await pumpScreen(tester);
      expect(sendButton(tester).onPressed, isNull, reason: 'empty field');

      await tester.enterText(find.byType(TextField), '‪+58 412 555 1234‬');
      await tester.pump();

      expect(sendButton(tester).onPressed, isNotNull);
      // The invisible marks never reach the field.
      final field = tester.widget<TextField>(find.byType(TextField));
      expect(field.controller!.text, '+58 412 555 1234');

      await tester.tap(find.byType(FilledButton));
      await tester.pump();
      expect(auth.sent, ['+584125551234']);
      expect(find.text(invalidPhoneMessage), findsNothing);
    });

    testWidgets('NBSP-separated number from another app is accepted', (tester) async {
      final auth = await pumpScreen(tester);
      await tester.enterText(find.byType(TextField), '0058 412 555 1234');
      await tester.pump();
      await tester.tap(find.byType(FilledButton));
      await tester.pump();
      expect(auth.sent, ['+584125551234']);
    });

    testWidgets('a truly invalid number shows a message and sends nothing', (tester) async {
      final auth = await pumpScreen(tester);
      await tester.enterText(find.byType(TextField), '+58 41');
      await tester.pump();
      expect(find.text(invalidPhoneMessage), findsNothing, reason: 'not while typing');

      await tester.tap(find.byType(FilledButton));
      await tester.pump();
      expect(find.text(invalidPhoneMessage), findsOneWidget);
      expect(auth.sent, isEmpty);

      // Editing clears it.
      await tester.enterText(find.byType(TextField), '+58 412 555 1234');
      await tester.pump();
      expect(find.text(invalidPhoneMessage), findsNothing);
    });
  });
}

/// Records what Send Code would send instead of contacting Telegram.
class _RecordingAuth extends AuthNotifier {
  _RecordingAuth() : super.withoutRestore(const AuthState(restoring: false));

  final sent = <String>[];

  @override
  Future<void> sendCode(String rawPhoneNumber) async => sent.add(rawPhoneNumber);
}

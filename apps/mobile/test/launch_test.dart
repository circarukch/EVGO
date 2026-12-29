import 'package:evgo/api/evgo_api.dart';
import 'package:evgo/api/session_store.dart';
import 'package:evgo/main.dart';
import 'package:evgo/screens/scan_screen.dart';
import 'package:evgo/screens/station_map.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fake_backend.dart';

class _Memory implements SessionStore {
  final saved = <String, String>{};
  @override
  Future<String?> read(String key) async => saved[key];
  @override
  Future<void> write(String key, String value) async => saved[key] = value;
  @override
  Future<void> delete(String key) async => saved.remove(key);
}

/// The first public launch: charging by UPI and the charger shop, with bus tickets and the wallet off.
void main() {
  late FakeBackend backend;
  late _Memory store;
  late EvgoApi api;
  EvgoApi newApi() => EvgoApi(baseUrl: 'http://test/v1', client: backend.recordingClient, store: store);

  setUp(() {
    mapTilesEnabled = false;
    cameraScanEnabled = false;
    backend = FakeBackend()
      ..bus = false
      ..wallet = false;
    store = _Memory();
    api = newApi();
  });

  Future<void> logIn(WidgetTester tester) async {
    await tester.pumpWidget(EvgoApp(api: api));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).first, '9876543210');
    await tester.tap(find.text('Send code'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, '123456');
    await tester.tap(find.text('Log in'));
    await tester.pumpAndSettle();
  }

  Future<void> openAccount(WidgetTester tester) async {
    await tester.tap(find.byTooltip('Account'));
    await tester.pumpAndSettle();
  }

  testWidgets('shows only charging and the shop, and asks the server nothing about buses or the wallet', (tester) async {
    await logIn(tester);
    expect(find.text('Travel'), findsNothing);
    expect(find.text('Wallet'), findsNothing);
    expect(find.text('Want a ticket?'), findsNothing);
    expect(find.byKey(const Key('wallet-chip')), findsNothing);
    expect(find.text('Want to charge your EV?'), findsOneWidget);
    await openAccount(tester);
    await tester.tap(find.byKey(const Key('account-activity')));
    await tester.pumpAndSettle();
    expect(find.text('Nothing here yet. Your charging will show up here.'), findsOneWidget);
    expect(find.textContaining('Bus'), findsNothing);
    expect(backend.paths.where((p) => p.contains('/wallet') || p.contains('/bookings') || p.contains('/trips')), isEmpty);
  });

  testWidgets('bus tickets appear once the server switches them on, with the same app', (tester) async {
    await logIn(tester);
    expect(find.text('Travel'), findsNothing);
    backend.bus = true;
    await api.loadConfig();
    await tester.pumpAndSettle();
    expect(find.text('Travel'), findsOneWidget);
    expect(find.text('Want a ticket?'), findsOneWidget);
    expect(find.text('Wallet'), findsNothing);
  });

  testWidgets('stays logged in after the app is closed, also without a connection', (tester) async {
    await logIn(tester);
    backend.offline = true;
    api = newApi();
    await api.restore();
    await tester.pumpWidget(EvgoApp(key: UniqueKey(), api: api));
    await tester.pumpAndSettle();
    expect(find.text('Send code'), findsNothing);
    expect(find.text('Want to charge your EV?'), findsOneWidget);
    expect(api.phone, '+919876543210');
    expect(api.config.value.mapAttribution, 'Test maps'); // settings are kept too
  });

  testWidgets('logging out forgets the saved login', (tester) async {
    await logIn(tester);
    expect(store.saved['token'], 'tok');
    api.logOut();
    await tester.pumpAndSettle();
    expect(store.saved.containsKey('token'), isFalse);
    expect(store.saved.containsKey('phone'), isFalse);
  });

  testWidgets('a typed charger code opens payment by UPI only', (tester) async {
    await logIn(tester);
    await tester.tap(find.text('Charge'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Scan to charge'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('charger-code')), 'nonsense');
    await tester.tap(find.byKey(const Key('charger-code-go')));
    await tester.pumpAndSettle();
    expect(find.textContaining('does not look right'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('charger-code')), 'GNT-HUB-01-1');
    await tester.tap(find.byKey(const Key('charger-code-go')));
    await tester.pumpAndSettle();
    expect(find.text('Pay by UPI'), findsOneWidget);
    expect(find.byKey(const Key('pay-wallet')), findsNothing);
    expect(find.textContaining('wallet'), findsNothing);
  });

  test('a scanned square counts only when it is an EVGO sticker', () {
    expect(parseChargerQr('EVGO:GNT-HUB-01:2'), ('GNT-HUB-01', 2));
    expect(parseChargerQr('upi://pay?pa=shop-1'), isNull);
    expect(parseChargerQr('SHOP-01-1'), isNull);
  });

  testWidgets('says why the camera is not working', (tester) async {
    await tester.pumpWidget(MaterialApp(home: CameraProblem(denied: true, onRetry: () {})));
    expect(find.textContaining('Allow it in your phone settings'), findsOneWidget);
  });

  testWidgets('deletes the account from the menu and returns to login', (tester) async {
    await logIn(tester);
    await openAccount(tester);
    expect(find.text('+91 90000 00000 · 9 am to 9 pm'), findsOneWidget);
    expect(find.text('Privacy policy'), findsOneWidget);
    await tester.ensureVisible(find.byKey(const Key('account-delete')));
    await tester.tap(find.byKey(const Key('account-delete')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('account-delete-yes')));
    await tester.pumpAndSettle();
    expect(backend.deleted, isTrue);
    expect(find.text('Send code'), findsOneWidget);
    expect(store.saved.containsKey('token'), isFalse);
  });

  testWidgets('says why an account cannot be deleted yet, and stays logged in', (tester) async {
    backend.deleteRefusal = 'Stop charging first';
    await logIn(tester);
    await openAccount(tester);
    await tester.ensureVisible(find.byKey(const Key('account-delete')));
    await tester.tap(find.byKey(const Key('account-delete')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('account-delete-yes')));
    await tester.pumpAndSettle();
    expect(find.text('Stop charging first'), findsOneWidget);
    expect(api.token, isNotNull);
  });

  testWidgets('a lost connection is explained in words', (tester) async {
    await tester.pumpWidget(EvgoApp(api: api));
    await tester.pumpAndSettle();
    backend.offline = true;
    await tester.enterText(find.byType(TextField).first, '9876543210');
    await tester.tap(find.text('Send code'));
    await tester.pumpAndSettle();
    expect(find.text('Could not reach EVGO. Check your connection.'), findsOneWidget);
  });
}

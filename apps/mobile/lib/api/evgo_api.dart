import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'app_config.dart';
import 'models.dart';
import 'session_store.dart';

class ApiException implements Exception {
  ApiException(this.statusCode, this.message, [this.body = const {}]);

  /// 0 when the server could not be reached at all.
  final int statusCode;
  final String message;
  final Map<String, dynamic> body;

  @override
  String toString() => message;
}

class EvgoApi {
  EvgoApi({required this.baseUrl, http.Client? client, this.store}) : _client = client ?? http.Client();

  factory EvgoApi.fromEnvironment() => EvgoApi(
        baseUrl: const String.fromEnvironment('API_BASE_URL', defaultValue: 'http://localhost:3001/v1'),
        store: SecureSessionStore(),
      );

  final String baseUrl;
  final http.Client _client;

  /// Keeps the login between app starts. Null in tests that do not need it.
  final SessionStore? store;

  /// What to show and where help is. Starts from the last answer and is refreshed at every app start.
  final ValueNotifier<AppConfig> config = ValueNotifier(const AppConfig());

  /// Bearer token after login.
  String? token;

  /// Logged-in mobile number, shown on the account sheet.
  String? phone;

  /// Called after [logOut], so the app can return to the login screen.
  void Function()? onLoggedOut;

  /// Forgets this device's session. The user can log back in with a new OTP.
  void logOut() {
    token = null;
    phone = null;
    store?.delete('token');
    store?.delete('phone');
    onLoggedOut?.call();
  }

  /// Reads the login and settings saved on this phone. Works without a connection.
  Future<void> restore() async {
    final s = store;
    if (s == null) return;
    final (savedToken, savedPhone, savedConfig) = await (s.read('token'), s.read('phone'), s.read('config')).wait;
    if (savedConfig != null) {
      try {
        config.value = AppConfig.fromJson(jsonDecode(savedConfig) as Map<String, dynamic>);
      } catch (_) {
        // Saved by another version: the server answers next.
      }
    }
    token = savedToken;
    phone = savedPhone;
  }

  /// Asks the server what to show. Without a connection the last answer stays.
  Future<void> loadConfig() async {
    try {
      final j = await _get('/app-config') as Map<String, dynamic>;
      config.value = AppConfig.fromJson(j);
      await store?.write('config', jsonEncode(j));
    } on ApiException {
      // Asked again at the next start.
    }
  }

  Map<String, String> get _headers => {
        'content-type': 'application/json',
        if (token != null) 'authorization': 'Bearer $token',
      };

  Future<dynamic> _get(String path, [Map<String, String>? query]) async {
    return _send(() => _client.get(Uri.parse('$baseUrl$path').replace(queryParameters: query), headers: _headers));
  }

  Future<dynamic> _post(String path, [Object? body]) async {
    return _send(() => _client.post(Uri.parse('$baseUrl$path'), headers: _headers, body: jsonEncode(body ?? {})));
  }

  Future<dynamic> _delete(String path) async {
    return _send(() => _client.delete(Uri.parse('$baseUrl$path'), headers: _headers));
  }

  /// Every failure reaches the screens as an [ApiException] with a sentence the customer can read.
  /// The wait is long because a real charger can take over a minute to start.
  Future<dynamic> _send(Future<http.Response> Function() call) async {
    final http.Response res;
    try {
      res = await call().timeout(const Duration(seconds: 120));
    } catch (_) {
      throw ApiException(0, 'Could not reach EVGO. Check your connection.');
    }
    return _decode(res);
  }

  dynamic _decode(http.Response res) {
    dynamic data;
    try {
      data = res.body.isEmpty ? null : jsonDecode(res.body);
    } on FormatException {
      // An error page from something in front of the server, not an answer from it.
      throw ApiException(res.statusCode < 400 ? 0 : res.statusCode, 'EVGO is not available right now. Please try again in a minute.');
    }
    if (res.statusCode == 401 && token != null) {
      // Session expired or was revoked: drop it so the app shows the login screen.
      logOut();
    }
    if (res.statusCode >= 400) {
      final map = data is Map<String, dynamic> ? data : <String, dynamic>{};
      final msg = map['message'];
      throw ApiException(res.statusCode, msg is String ? msg : 'Request failed (${res.statusCode})', map);
    }
    return data;
  }

  // ---- Login ----

  /// Sends an OTP. Returns the code itself only from a development server.
  Future<String?> requestOtp(String phone) async {
    final r = await _post('/auth/otp/request', {'phone': phone});
    return (r as Map<String, dynamic>)['devCode'] as String?;
  }

  Future<void> verifyOtp(String phone, String code) async {
    final r = await _post('/auth/otp/verify', {'phone': phone, 'code': code}) as Map<String, dynamic>;
    token = r['accessToken'] as String;
    this.phone = (r['user'] as Map<String, dynamic>?)?['phone'] as String? ?? phone;
    await store?.write('token', token!);
    await store?.write('phone', this.phone!);
  }

  /// Deletes the account on the server, then forgets it here. Throws with the reason if something is still open.
  Future<void> deleteAccount() async {
    await _delete('/me');
    logOut();
  }

  // ---- Catalog ----

  Future<List<TripSummary>> searchTrips(String from, String to) async {
    final list = await _get('/trips', {'from': from, 'to': to}) as List;
    return list.map((j) => TripSummary.fromJson(j as Map<String, dynamic>)).toList();
  }

  Future<List<ChargerSummary>> searchChargers({String? segment, String? city}) async {
    final list = await _get('/chargers', {
      if (segment != null) 'segment': segment,
      if (city != null) 'city': city,
    }) as List;
    return list.map((j) => ChargerSummary.fromJson(j as Map<String, dynamic>)).toList();
  }

  // ---- Charging ----

  /// Starts a session. Throws [ApiException] 402 with `shortfallPaise` when the wallet is below the minimum.
  Future<ChargingSessionView> startCharging(String chargePointId, int connectorId) async => ChargingSessionView.fromJson(
      await _post('/charging/sessions', {'chargePointId': chargePointId, 'connectorId': connectorId}) as Map<String, dynamic>);

  /// Pay by UPI, no wallet: ask the customer's bank to block [amountPaise] for this session.
  Future<UpiBlockView> createUpiBlock(String chargePointId, int connectorId, int amountPaise) async => UpiBlockView.fromJson(
      await _post('/charging/upi-blocks', {'chargePointId': chargePointId, 'connectorId': connectorId, 'amountPaise': amountPaise})
          as Map<String, dynamic>);

  /// Call after the customer approves in their UPI app. Session is null while approval is pending.
  Future<(UpiBlockView, ChargingSessionView?)> startWithUpiBlock(String blockId) async {
    final r = await _post('/charging/upi-blocks/$blockId/start') as Map<String, dynamic>;
    final s = r['session'];
    return (
      UpiBlockView.fromJson(r['block'] as Map<String, dynamic>),
      s == null ? null : ChargingSessionView.fromJson(s as Map<String, dynamic>)
    );
  }

  Future<UpiBlockView> cancelUpiBlock(String blockId) async =>
      UpiBlockView.fromJson(await _delete('/charging/upi-blocks/$blockId') as Map<String, dynamic>);

  /// Development and demo only: stands in for the customer's UPI app.
  Future<void> mockUpiDecision(String blockId, {required bool approve}) async =>
      _post('/charging/upi-blocks/$blockId/${approve ? 'mock-approve' : 'mock-decline'}');

  /// Latest sessions, the running one first.
  Future<List<ChargingSessionView>> recentCharging({int limit = 5}) async {
    final r = await _get('/charging/sessions', {'limit': '$limit'}) as Map<String, dynamic>;
    return [for (final s in r['sessions'] as List) ChargingSessionView.fromJson(s as Map<String, dynamic>)];
  }

  Future<ChargingSessionView?> activeCharging() async {
    final r = await _get('/charging/sessions/active') as Map<String, dynamic>;
    final s = r['session'];
    return s == null ? null : ChargingSessionView.fromJson(s as Map<String, dynamic>);
  }

  Future<ChargingSessionView> chargingSession(String id) async =>
      ChargingSessionView.fromJson(await _get('/charging/sessions/$id') as Map<String, dynamic>);

  Future<ChargingSessionView> stopCharging(String id) async =>
      ChargingSessionView.fromJson(await _post('/charging/sessions/$id/stop') as Map<String, dynamic>);

  // ---- Booking ----

  Future<SeatMap> seats(String tripId) async {
    final r = await _get('/trips/$tripId/seats') as Map<String, dynamic>;
    final tiers = [for (final t in (r['cancellationPolicy'] as List?) ?? const []) RefundTier.fromJson(t as Map<String, dynamic>)]
      ..sort((a, b) => b.minHoursBefore.compareTo(a.minHoursBefore));
    return SeatMap(
      seats: (r['seats'] as List).map((j) => SeatInfo.fromJson(j as Map<String, dynamic>)).toList(),
      refundTiers: tiers,
    );
  }

  /// Holds seats for a few minutes. Returns the order id.
  Future<String> holdSeats(String tripId, List<String> seatLabels, String passengerName) async {
    final r = await _post('/bookings', {
      'tripId': tripId,
      'seats': [
        for (final s in seatLabels) {'seatLabel': s, 'passengerName': passengerName}
      ],
    }) as Map<String, dynamic>;
    return r['orderId'] as String;
  }

  /// Pays from the wallet. Throws [ApiException] 402 with `shortfallPaise` when the wallet is short.
  Future<List<Ticket>> payWithWallet(String orderId) async {
    final r = await _post('/bookings/$orderId/pay') as Map<String, dynamic>;
    return (r['tickets'] as List).map((j) => Ticket.fromJson(j as Map<String, dynamic>)).toList();
  }

  Future<List<BookingSummary>> myBookings() async {
    final list = await _get('/bookings') as List;
    return list.map((j) => BookingSummary.fromJson(j as Map<String, dynamic>)).toList();
  }

  /// Starts paying for held seats by UPI, card or netbanking on the gateway's checkout.
  Future<CheckoutSession> startTicketCheckout(String orderId) async {
    final r = await _post('/bookings/$orderId/checkout') as Map<String, dynamic>;
    return CheckoutSession.fromJson(r['checkout'] as Map<String, dynamic>, r['gateway'] as String, r['amountPaise'] as int);
  }

  /// After checkout closes: issues the tickets if the payment went through.
  Future<TicketPayment> checkTicketCheckout(String orderId) async =>
      TicketPayment.fromJson(await _post('/bookings/$orderId/checkout/check') as Map<String, dynamic>);

  /// Test mode only: stands in for paying on the checkout.
  Future<TicketPayment> mockPayTicket(String orderId, String method) async =>
      TicketPayment.fromJson(await _post('/bookings/$orderId/checkout/mock-pay', {'method': method}) as Map<String, dynamic>);

  Future<CancelResult> cancelBooking(String orderId) async =>
      CancelResult.fromJson(await _post('/bookings/$orderId/cancel') as Map<String, dynamic>);

  // ---- Wallet ----

  Future<WalletSummary> wallet() async => WalletSummary.fromJson(await _get('/wallet') as Map<String, dynamic>);

  /// Starts adding money: returns the top-up id and the checkout to open.
  Future<(String, CheckoutSession)> startTopUp(int amountPaise) async {
    final t = await _post('/wallet/topups', {'amountPaise': amountPaise}) as Map<String, dynamic>;
    return (t['topUpId'] as String, CheckoutSession.fromJson(t['checkout'] as Map<String, dynamic>, t['gateway'] as String, amountPaise));
  }

  /// After checkout closes: SUCCEEDED, PENDING or FAILED.
  Future<String> checkTopUp(String topUpId) async {
    final r = await _post('/wallet/topups/$topUpId/check') as Map<String, dynamic>;
    return r['status'] as String;
  }

  /// Test mode only: stands in for paying on the checkout.
  Future<String> mockPayTopUp(String topUpId, String method) async {
    final r = await _post('/wallet/topups/$topUpId/mock-confirm', {'method': method}) as Map<String, dynamic>;
    return r['status'] as String;
  }

  // ---- Want a charger? shop ----

  /// Chargers for sale. [current] is AC or DC; kW bounds are inclusive.
  Future<List<ChargerProduct>> shopChargers({String? current, double? minKw, double? maxKw}) async {
    final list = await _get('/shop/chargers', {
      if (current != null) 'current': current,
      if (minKw != null) 'minKw': '$minKw',
      if (maxKw != null) 'maxKw': '$maxKw',
    }) as List;
    return [for (final j in list) ChargerProduct.fromJson(j as Map<String, dynamic>)];
  }

  Future<ChargerProduct> shopCharger(String id) async => ChargerProduct.fromJson(await _get('/shop/chargers/$id') as Map<String, dynamic>);

  /// Sends a quote request. The sales team calls back on [phone].
  Future<ChargerLead> requestChargerQuote({
    String? productId,
    required String name,
    required String phone,
    required String city,
    required String siteType,
    int quantity = 1,
    String? notes,
  }) async =>
      ChargerLead.fromJson(await _post('/shop/leads', {
        if (productId != null) 'productId': productId,
        'name': name,
        'phone': phone,
        'city': city,
        'siteType': siteType,
        'quantity': quantity,
        if (notes != null && notes.isNotEmpty) 'notes': notes,
      }) as Map<String, dynamic>);

  Future<List<ChargerLead>> myChargerQuotes() async {
    final list = await _get('/shop/leads/mine') as List;
    return [for (final j in list) ChargerLead.fromJson(j as Map<String, dynamic>)];
  }
}

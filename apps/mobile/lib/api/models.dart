/// Paise as rupees with Indian digit grouping: ₹500, ₹1,000, ₹1,00,000, ₹12,345.50.
String rupees(int paise) {
  final sign = paise < 0 ? '-' : '';
  final p = paise.abs();
  final whole = indianGrouping(p ~/ 100);
  return p % 100 == 0 ? '$sign₹$whole' : '$sign₹$whole.${(p % 100).toString().padLeft(2, '0')}';
}

/// 1234567 -> "12,34,567" (last three digits, then pairs).
String indianGrouping(int n) {
  final s = n.toString();
  if (s.length <= 3) return s;
  final last3 = s.substring(s.length - 3);
  var rest = s.substring(0, s.length - 3);
  final parts = <String>[];
  while (rest.length > 2) {
    parts.insert(0, rest.substring(rest.length - 2));
    rest = rest.substring(0, rest.length - 2);
  }
  if (rest.isNotEmpty) parts.insert(0, rest);
  return '${parts.join(',')},$last3';
}

class TripSummary {
  TripSummary({
    required this.id,
    required this.operator,
    required this.departs,
    required this.arrives,
    required this.busType,
    required this.seatsLeft,
    required this.fareInr,
    required this.chargersAtBoarding,
    this.departsAt,
  });

  factory TripSummary.fromJson(Map<String, dynamic> j) => TripSummary(
        id: j['id'] as String,
        operator: j['operator'] as String,
        departs: j['departs'] as String,
        arrives: j['arrives'] as String,
        busType: j['busType'] as String,
        seatsLeft: j['seatsLeft'] as int,
        fareInr: (j['fareInr'] as num).toInt(),
        chargersAtBoarding: j['chargersAtBoarding'] as int,
        departsAt: j['departsAt'] == null ? null : DateTime.parse(j['departsAt'] as String).toLocal(),
      );

  final String id;
  final String operator;
  final String departs;
  final String arrives;
  final String busType;
  final int seatsLeft;
  final int fareInr;
  final int chargersAtBoarding;
  final DateTime? departsAt;

  String get dateLabel {
    final d = departsAt;
    if (d == null) return '';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return '${d.day} ${months[d.month - 1]}';
  }
}

class SeatInfo {
  SeatInfo({required this.seatLabel, required this.farePaise, required this.status});

  factory SeatInfo.fromJson(Map<String, dynamic> j) =>
      SeatInfo(seatLabel: j['seatLabel'] as String, farePaise: j['farePaise'] as int, status: j['status'] as String);

  final String seatLabel;
  final int farePaise;
  final String status;

  bool get isFree => status == 'available';
}

class Ticket {
  Ticket({required this.ticketCode, required this.seatLabel, required this.passengerName});

  factory Ticket.fromJson(Map<String, dynamic> j) => Ticket(
        ticketCode: j['ticketCode'] as String,
        seatLabel: j['seatLabel'] as String,
        passengerName: j['passengerName'] as String,
      );

  final String ticketCode;
  final String seatLabel;
  final String passengerName;
}

class BookingSummary {
  BookingSummary({
    required this.orderId,
    required this.status,
    required this.totalPaise,
    required this.route,
    required this.departs,
    required this.departsAt,
    required this.seats,
    this.bookedAt,
    this.boarding,
    this.dropping,
    this.operator = '',
    this.busRegistration,
    this.paymentMethod,
    this.refundPaise = 0,
    this.tickets = const [],
    this.refundTiers = const [],
  });

  factory BookingSummary.fromJson(Map<String, dynamic> j) {
    final tickets = [for (final t in j['tickets'] as List) TicketInfo.fromJson(t as Map<String, dynamic>)];
    final payment = j['payment'] as Map<String, dynamic>?;
    return BookingSummary(
      orderId: j['orderId'] as String,
      status: j['status'] as String,
      totalPaise: j['totalPaise'] as int,
      route: j['route'] as String? ?? '',
      departs: j['departs'] as String? ?? '',
      departsAt: j['departsAt'] == null ? null : DateTime.parse(j['departsAt'] as String).toLocal(),
      seats: [for (final t in tickets) t.seatLabel],
      bookedAt: j['bookedAt'] == null ? null : DateTime.parse(j['bookedAt'] as String).toLocal(),
      boarding: j['boarding'] == null ? null : StopTime.fromJson(j['boarding'] as Map<String, dynamic>),
      dropping: j['dropping'] == null ? null : StopTime.fromJson(j['dropping'] as Map<String, dynamic>),
      operator: j['operator'] as String? ?? '',
      busRegistration: (j['bus'] as Map<String, dynamic>?)?['registration'] as String?,
      paymentMethod: payment?['method'] as String?,
      refundPaise: (j['refundPaise'] as num?)?.toInt() ?? 0,
      tickets: tickets,
      refundTiers: [for (final t in (j['cancellationPolicy'] as List?) ?? const []) RefundTier.fromJson(t as Map<String, dynamic>)],
    );
  }

  final String orderId;
  final String status;
  final int totalPaise;
  final String route;
  final String departs;
  final DateTime? departsAt;
  final List<String> seats;
  final DateTime? bookedAt;
  final StopTime? boarding;
  final StopTime? dropping;
  final String operator;
  final String? busRegistration;
  final String? paymentMethod;
  final int refundPaise;
  final List<TicketInfo> tickets;
  final List<RefundTier> refundTiers;

  bool get isActive => status == 'PAID';
  bool get isUpcoming => isActive && (departsAt == null || departsAt!.isAfter(DateTime.now()));
  String get refundSummary => refundPolicyText(refundTiers);
}

class StopTime {
  StopTime({required this.name, required this.city, required this.at, required this.time});

  factory StopTime.fromJson(Map<String, dynamic> j) => StopTime(
        name: j['name'] as String? ?? '',
        city: j['city'] as String? ?? '',
        at: j['at'] == null ? null : DateTime.parse(j['at'] as String).toLocal(),
        time: j['time'] as String? ?? '',
      );

  final String name;
  final String city;
  final DateTime? at;
  final String time;
}

class TicketInfo {
  TicketInfo({required this.seatLabel, this.ticketCode = '', this.passengerName = '', this.status = '', this.farePaise});

  factory TicketInfo.fromJson(Map<String, dynamic> j) => TicketInfo(
        seatLabel: j['seatLabel'] as String? ?? '',
        ticketCode: j['ticketCode'] as String? ?? '',
        passengerName: j['passengerName'] as String? ?? '',
        status: j['status'] as String? ?? '',
        farePaise: (j['farePaise'] as num?)?.toInt(),
      );

  final String seatLabel;
  final String ticketCode;
  final String passengerName;
  final String status;
  final int? farePaise;
}

const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/// "Fri, 27 Nov 2026"
String longDate(DateTime t) => '${_weekdays[t.weekday - 1]}, ${t.day} ${_months[t.month - 1]} ${t.year}';

/// "Fri 27 Nov"
String shortDate(DateTime t) => '${_weekdays[t.weekday - 1]} ${t.day} ${_months[t.month - 1]}';

/// "06:05"
String clock(DateTime t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

/// "1 h 25 min", "12 min"
String duration(Duration d) {
  final m = d.inMinutes;
  return m < 60 ? '$m min' : '${m ~/ 60} h ${m % 60} min';
}

/// The GST inside a GST-inclusive price, at [ratePercent].
int gstIncluded(int totalPaise, double ratePercent) => (totalPaise - totalPaise / (1 + ratePercent / 100)).round();

class WalletSummary {
  WalletSummary({required this.balancePaise, required this.history});

  factory WalletSummary.fromJson(Map<String, dynamic> j) => WalletSummary(
        balancePaise: j['balancePaise'] as int,
        history: [
          for (final h in j['history'] as List)
            WalletEntry(
              amountPaise: (h as Map<String, dynamic>)['amountPaise'] as int,
              memo: h['memo'] as String? ?? '',
              at: h['at'] == null ? null : DateTime.parse(h['at'] as String).toLocal(),
            ),
        ],
      );

  final int balancePaise;
  final List<WalletEntry> history;
}

class WalletEntry {
  WalletEntry({required this.amountPaise, required this.memo, this.at});

  final int amountPaise;
  final String memo;
  final DateTime? at;

  /// Money spent on a ticket or a charge: already shown as that ticket or charge in Recent activity.
  bool get isPurchase => memo.startsWith('Bus ticket') || memo.startsWith('Charging');
}

class ChargerSummary {
  ChargerSummary({
    required this.id,
    required this.operator,
    required this.place,
    required this.connectors,
    required this.pricePerKwhInr,
    this.segments = const [],
  });

  factory ChargerSummary.fromJson(Map<String, dynamic> j) => ChargerSummary(
        id: j['id'] as String,
        operator: j['operator'] as String,
        place: PlaceInfo.fromJson((j['place'] as Map<String, dynamic>?) ?? const {}),
        connectors: (j['connectors'] as List).map((c) => ConnectorInfo.fromJson(c as Map<String, dynamic>)).toList(),
        pricePerKwhInr: (j['pricePerKwhInr'] as num?)?.toDouble(),
        segments: [for (final s in (j['segments'] as List?) ?? const []) s as String],
      );

  final String id;
  final String operator;
  final PlaceInfo place;
  final List<ConnectorInfo> connectors;
  final double? pricePerKwhInr;
  final List<String> segments;

  String get placeName => place.name;

  /// The same charger showing only some of its plugs (used by the filters).
  ChargerSummary withConnectors(List<ConnectorInfo> only) =>
      ChargerSummary(id: id, operator: operator, place: place, connectors: only, pricePerKwhInr: pricePerKwhInr, segments: segments);

  int get availableCount => connectors.where((c) => c.isAvailable).length;
}

class PlaceInfo {
  PlaceInfo({required this.id, required this.name, required this.city, this.lat, this.lng});

  factory PlaceInfo.fromJson(Map<String, dynamic> j) => PlaceInfo(
        id: j['id'] as String? ?? j['name'] as String? ?? '',
        name: j['name'] as String? ?? '',
        city: j['city'] as String? ?? '',
        lat: (j['lat'] as num?)?.toDouble(),
        lng: (j['lng'] as num?)?.toDouble(),
      );

  final String id;
  final String name;
  final String city;
  final double? lat;
  final double? lng;
}

class ConnectorInfo {
  ConnectorInfo({required this.type, required this.powerKw, required this.status, this.id = 1});

  factory ConnectorInfo.fromJson(Map<String, dynamic> j) => ConnectorInfo(
        id: (j['id'] as num?)?.toInt() ?? 1,
        type: j['type'] as String,
        powerKw: (j['powerKw'] as num).toDouble(),
        status: j['status'] as String,
      );

  final int id;
  final String type;
  final double powerKw;
  final String status;

  bool get isAvailable => status == 'Available';

  /// Free, or a cable is already plugged in and waiting for a start (the charger reports "Preparing").
  bool get canStart => isAvailable || status == 'Preparing';
  bool get isOutOfService => status == 'Faulted' || status == 'Unavailable';

  /// DC (fast) or AC, from the plug: CCS2, GB/T, Bharat DC-001, LECCS and CHAdeMO are DC; Type 2 and LEV AC are AC.
  bool get isDc => isDcPlug(type);
  String get current => isDc ? 'DC' : 'AC';
}

bool isDcPlug(String type) {
  final t = type.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');
  return t.contains('DC') || const {'CCS1', 'CCS2', 'GBT', 'LECCS', 'CHADEMO'}.contains(t);
}

/// "60 kW", "3.3 kW".
String kwLabel(double kw) => '${kw.toStringAsFixed(kw % 1 == 0 ? 0 : 1)} kW';

/// Chargers grouped by the place they stand at: one pin on the map.
class Station {
  Station(this.place, this.chargers);

  final PlaceInfo place;
  final List<ChargerSummary> chargers;

  List<ConnectorInfo> get connectors => [for (final c in chargers) ...c.connectors];
  int get available => connectors.where((c) => c.isAvailable).length;
  bool get allOutOfService => connectors.every((c) => c.isOutOfService);
  double get maxPowerKw => connectors.fold(0, (m, c) => c.powerKw > m ? c.powerKw : m);
  bool get hasDc => connectors.any((c) => c.isDc);
  bool get hasAc => connectors.any((c) => !c.isDc);

  /// Short power line for pins: "120 kW DC", "22 kW AC", or "60 kW AC/DC".
  String get powerLabel => '${kwLabel(maxPowerKw)} ${hasDc && hasAc ? 'AC/DC' : hasDc ? 'DC' : 'AC'}';

  /// "DC up to 60 kW · AC up to 22 kW".
  String get powerSummary {
    double top(bool dc) => connectors.where((c) => c.isDc == dc).fold(0, (m, c) => c.powerKw > m ? c.powerKw : m);
    return [if (hasDc) 'DC up to ${kwLabel(top(true))}', if (hasAc) 'AC up to ${kwLabel(top(false))}'].join(' · ');
  }

  double? get fromPricePerKwh {
    final prices = [
      for (final c in chargers)
        if (c.pricePerKwhInr != null) c.pricePerKwhInr!
    ];
    return prices.isEmpty ? null : prices.reduce((a, b) => a < b ? a : b);
  }

  static List<Station> group(List<ChargerSummary> chargers) {
    final byPlace = <String, List<ChargerSummary>>{};
    for (final c in chargers) {
      byPlace.putIfAbsent(c.place.id, () => []).add(c);
    }
    return [for (final list in byPlace.values) Station(list.first.place, list)];
  }
}

/// A charging session as the app shows it, live or finished.
class ChargingSessionView {
  ChargingSessionView({
    required this.id,
    required this.status,
    required this.chargePointId,
    required this.connectorId,
    required this.placeName,
    required this.connectorType,
    required this.perKwhInr,
    required this.startedAt,
    required this.energyKwh,
    required this.powerKw,
    required this.costPaise,
    this.stopReason,
    this.balancePaise,
    this.paymentMethod = 'wallet',
    this.blockedPaise,
    this.capturedPaise,
    this.releasedPaise,
    this.paymentStatus,
    this.stoppedAt,
    this.city = '',
    this.operator = '',
    this.connectorPowerKw,
    this.current = '',
    this.orderId,
    this.paymentRef,
  });

  factory ChargingSessionView.fromJson(Map<String, dynamic> j) => ChargingSessionView(
        id: j['id'] as String,
        status: j['status'] as String,
        chargePointId: j['chargePointId'] as String,
        connectorId: (j['connectorId'] as num).toInt(),
        placeName: j['placeName'] as String? ?? '',
        connectorType: j['connectorType'] as String? ?? '',
        perKwhInr: (j['perKwhInr'] as num).toDouble(),
        startedAt: DateTime.parse(j['startedAt'] as String),
        energyKwh: (j['energyKwh'] as num).toDouble(),
        powerKw: (j['powerKw'] as num?)?.toDouble() ?? 0,
        costPaise: (j['costPaise'] as num).toInt(),
        stopReason: j['stopReason'] as String?,
        balancePaise: (j['balancePaise'] as num?)?.toInt(),
        paymentMethod: (j['payment'] as Map<String, dynamic>?)?['method'] as String? ?? 'wallet',
        blockedPaise: ((j['payment'] as Map<String, dynamic>?)?['blockedPaise'] as num?)?.toInt(),
        capturedPaise: ((j['payment'] as Map<String, dynamic>?)?['capturedPaise'] as num?)?.toInt(),
        releasedPaise: ((j['payment'] as Map<String, dynamic>?)?['releasedPaise'] as num?)?.toInt(),
        paymentStatus: (j['payment'] as Map<String, dynamic>?)?['status'] as String?,
        stoppedAt: j['stoppedAt'] == null ? null : DateTime.parse(j['stoppedAt'] as String),
        city: j['city'] as String? ?? '',
        operator: j['operator'] as String? ?? '',
        connectorPowerKw: (j['connectorPowerKw'] as num?)?.toDouble(),
        current: j['current'] as String? ?? '',
        orderId: j['orderId'] as String?,
        paymentRef: j['paymentRef'] as String?,
      );

  final String id;
  final String status;
  final String chargePointId;
  final int connectorId;
  final String placeName;
  final String connectorType;
  final double perKwhInr;
  final DateTime startedAt;
  final double energyKwh;
  final double powerKw;
  final int costPaise;
  final String? stopReason;
  final int? balancePaise;
  final String paymentMethod; // wallet or upi
  final int? blockedPaise;
  final int? capturedPaise;
  final int? releasedPaise;
  final String? paymentStatus;
  final DateTime? stoppedAt;
  final String city;
  final String operator;
  final double? connectorPowerKw;
  final String current;
  final String? orderId;
  final String? paymentRef;

  /// Short receipt number shown to the customer, from the order id.
  String? get receiptNo => orderId == null ? null : 'EVG-${orderId!.replaceAll('-', '').substring(0, 8).toUpperCase()}';

  bool get isActive => status == 'ACTIVE';
  bool get paidByUpi => paymentMethod == 'upi';
}

/// Money blocked in the customer's bank through their UPI app, for one charging session.
class UpiBlockView {
  UpiBlockView({required this.id, required this.status, required this.gateway, required this.amountPaise, this.upiIntentUrl});

  factory UpiBlockView.fromJson(Map<String, dynamic> j) => UpiBlockView(
        id: j['id'] as String,
        status: j['status'] as String,
        gateway: j['gateway'] as String? ?? '',
        amountPaise: (j['amountPaise'] as num).toInt(),
        upiIntentUrl: j['upiIntentUrl'] as String?,
      );

  final String id;
  final String status;
  final String gateway;
  final int amountPaise;
  final String? upiIntentUrl;

  bool get isPending => status == 'PENDING';
  bool get isMock => gateway == 'mock';
}

/// Amounts to offer for a UPI block, by the plug's power: small for scooters, larger for fast DC.
List<int> suggestedBlocksPaise(double? powerKw) {
  if (powerKw == null) return const [20000, 50000, 100000];
  if (powerKw <= 22) return const [20000, 30000, 50000];
  if (powerKw < 100) return const [30000, 50000, 100000];
  return const [100000, 200000, 500000];
}

class RefundTier {
  RefundTier({required this.minHoursBefore, required this.refundPercent});

  factory RefundTier.fromJson(Map<String, dynamic> j) =>
      RefundTier(minHoursBefore: (j['minHoursBefore'] as num).toDouble(), refundPercent: j['refundPercent'] as int);

  final double minHoursBefore;
  final int refundPercent;
}

class SeatMap {
  SeatMap({required this.seats, required this.refundTiers});

  final List<SeatInfo> seats;
  final List<RefundTier> refundTiers;

  /// "Cancel 24h+ before: 90% back · 6h+: 50% back · closes 6h before"
  String get refundSummary => refundPolicyText(refundTiers);
}

String refundPolicyText(List<RefundTier> refundTiers) {
  if (refundTiers.isEmpty) return '';
  String h(double v) => v == v.roundToDouble() ? '${v.toInt()}h' : '${v}h';
  final parts = [for (final t in refundTiers) '${h(t.minHoursBefore)}+ before: ${t.refundPercent}% back'];
  return 'Cancel ${parts.join(' · ')}. Closes ${h(refundTiers.last.minHoursBefore)} before departure.';
}

/// What the app needs to open the payment gateway's checkout (Cashfree, or the mock in test mode).
class CheckoutSession {
  CheckoutSession(
      {required this.gateway, required this.gatewayOrderId, required this.paymentSessionId, this.environment, required this.amountPaise});

  factory CheckoutSession.fromJson(Map<String, dynamic> j, String gateway, int amountPaise) => CheckoutSession(
        gateway: gateway,
        gatewayOrderId: j['gatewayOrderId'] as String,
        paymentSessionId: j['paymentSessionId'] as String,
        environment: j['environment'] as String?,
        amountPaise: amountPaise,
      );

  /// "cashfree" or "mock".
  final String gateway;
  final String gatewayOrderId;
  final String paymentSessionId;

  /// SANDBOX or PRODUCTION (Cashfree only).
  final String? environment;
  final int amountPaise;

  bool get isMock => gateway == 'mock';
}

/// Where a ticket payment stands after checkout: PAID with tickets, still PENDING, or CANCELLED and refunded.
class TicketPayment {
  TicketPayment({required this.status, required this.tickets, this.method, this.message});

  factory TicketPayment.fromJson(Map<String, dynamic> j) => TicketPayment(
        status: j['status'] as String,
        tickets: ((j['tickets'] as List?) ?? const []).map((t) => Ticket.fromJson(t as Map<String, dynamic>)).toList(),
        method: (j['payment'] as Map<String, dynamic>?)?['method'] as String?,
        message: j['message'] as String?,
      );

  final String status;
  final List<Ticket> tickets;
  final String? method;
  final String? message;
}

/// After a cancellation: how much comes back, and where to.
class CancelResult {
  CancelResult({required this.refundPaise, this.refundTo, this.refundStatus});

  factory CancelResult.fromJson(Map<String, dynamic> j) => CancelResult(
        refundPaise: j['refundPaise'] as int,
        refundTo: j['refundTo'] as String?,
        refundStatus: j['refundStatus'] as String?,
      );

  final int refundPaise;

  /// wallet, upi, card, netbanking, … or null when nothing is refunded.
  final String? refundTo;
  final String? refundStatus;

  String get message {
    if (refundPaise == 0) return 'Cancelled. No refund at this time before departure';
    if (refundTo == null || refundTo == 'wallet') return 'Cancelled. ${rupees(refundPaise)} refunded to your wallet';
    final where = switch (refundTo) {
      'upi' => 'your UPI account',
      'card' => 'your card',
      'netbanking' => 'your bank account',
      _ => 'where you paid from'
    };
    return 'Cancelled. ${rupees(refundPaise)} is on its way back to $where (usually 3 to 5 working days)';
  }
}

/// How a payment method reads on screen.
String paymentMethodLabel(String? method) => switch (method) {
      'wallet' => 'EVGO wallet',
      'upi' => 'UPI',
      'card' => 'Card',
      'netbanking' => 'Netbanking',
      'app_wallet' => 'Wallet app',
      null => '-',
      _ => method.toUpperCase(),
    };

/// A charger for sale in the "Want a charger?" shop. [priceInr] is null when the price is on quote (most DC units).
class ChargerProduct {
  ChargerProduct({
    required this.id,
    required this.name,
    required this.brand,
    required this.current,
    required this.powerKw,
    required this.connectors,
    required this.priceInr,
    required this.warrantyYears,
    required this.installationIncluded,
    required this.suitedFor,
    required this.summary,
    required this.specs,
    required this.isSample,
  });

  factory ChargerProduct.fromJson(Map<String, dynamic> j) => ChargerProduct(
        id: j['id'] as String,
        name: j['name'] as String,
        brand: (j['brand'] as String?) ?? '',
        current: j['current'] as String,
        powerKw: (j['powerKw'] as num).toDouble(),
        connectors: [for (final c in (j['connectors'] as List? ?? const [])) c as String],
        priceInr: j['priceInr'] as int?,
        warrantyYears: (j['warrantyYears'] as int?) ?? 0,
        installationIncluded: (j['installationIncluded'] as bool?) ?? false,
        suitedFor: [for (final c in (j['suitedFor'] as List? ?? const [])) c as String],
        summary: (j['summary'] as String?) ?? '',
        specs: {for (final e in ((j['specs'] as Map?) ?? const {}).entries) e.key as String: '${e.value}'},
        isSample: (j['isSample'] as bool?) ?? false,
      );

  final String id;
  final String name;
  final String brand;

  /// AC or DC.
  final String current;
  final double powerKw;
  final List<String> connectors;
  final int? priceInr;
  final int warrantyYears;
  final bool installationIncluded;
  final List<String> suitedFor;
  final String summary;
  final Map<String, String> specs;

  /// Placeholder product: shown with a "Sample" badge until real products are added.
  final bool isSample;

  bool get isDc => current == 'DC';

  /// "7.4 kW", "60 kW".
  String get powerLabel => '${powerKw == powerKw.roundToDouble() ? powerKw.toStringAsFixed(0) : powerKw.toString()} kW';

  String get priceLabel => priceInr == null ? 'Price on quote' : inr(priceInr!);
}

/// Whole rupees with Indian digit grouping: ₹1,23,456.
String inr(int rupees) => '₹${indianGrouping(rupees)}';

/// A quote request sent from the shop.
class ChargerLead {
  ChargerLead({
    required this.id,
    required this.productName,
    required this.city,
    required this.siteType,
    required this.quantity,
    required this.status,
    required this.createdAt,
  });

  factory ChargerLead.fromJson(Map<String, dynamic> j) => ChargerLead(
        id: j['id'] as String,
        productName: j['productName'] as String?,
        city: j['city'] as String,
        siteType: j['siteType'] as String,
        quantity: (j['quantity'] as int?) ?? 1,
        status: j['status'] as String,
        createdAt: DateTime.parse(j['createdAt'] as String),
      );

  final String id;
  final String? productName;
  final String city;
  final String siteType;
  final int quantity;
  final String status;
  final DateTime createdAt;

  String get statusLabel => switch (status) {
        'NEW' => 'Received',
        'CONTACTED' => 'We called you',
        'QUOTED' => 'Quote sent',
        'WON' => 'Order placed',
        'LOST' => 'Closed',
        _ => status,
      };
}

/// Where the charger will go. Matches the server's list.
const chargerSiteTypes = ['Home', 'Apartment', 'Office', 'Shop', 'Highway', 'Fleet depot', 'Bus depot', 'Other'];

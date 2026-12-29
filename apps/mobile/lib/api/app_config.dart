/// What the server says this app should show. Switched on the server, so opening bus tickets or the
/// wallet later needs no new app version. Until the server has answered once, both stay hidden.
class AppConfig {
  const AppConfig({
    this.bus = false,
    this.wallet = false,
    this.supportPhone = '',
    this.supportEmail = '',
    this.supportHours = '',
    this.privacyUrl = '',
    this.termsUrl = '',
    this.mapTileUrl = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    this.mapAttribution = 'OpenStreetMap contributors',
  });

  factory AppConfig.fromJson(Map<String, dynamic> j) {
    Map<String, dynamic> part(String k) => j[k] is Map<String, dynamic> ? j[k] as Map<String, dynamic> : const {};
    String text(Map<String, dynamic> m, String k, [String fallback = '']) {
      final v = m[k];
      return v is String && v.isNotEmpty ? v : fallback;
    }

    final features = part('features'), support = part('support'), links = part('links'), map = part('map');
    const base = AppConfig();
    return AppConfig(
      bus: features['bus'] == true,
      wallet: features['wallet'] == true,
      supportPhone: text(support, 'phone'),
      supportEmail: text(support, 'email'),
      supportHours: text(support, 'hours'),
      privacyUrl: text(links, 'privacy'),
      termsUrl: text(links, 'terms'),
      mapTileUrl: text(map, 'tileUrl', base.mapTileUrl),
      mapAttribution: text(map, 'attribution', base.mapAttribution),
    );
  }

  final bool bus;
  final bool wallet;
  final String supportPhone;
  final String supportEmail;
  final String supportHours;
  final String privacyUrl;
  final String termsUrl;
  final String mapTileUrl;
  final String mapAttribution;
}

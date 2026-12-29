import 'package:flutter/material.dart';

import 'api/app_config.dart';
import 'api/evgo_api.dart';
import 'brand.dart';
import 'screens/account_sheet.dart';
import 'screens/charge_screen.dart';
import 'screens/home_screen.dart';
import 'screens/login_screen.dart';
import 'screens/shop_screen.dart';
import 'screens/travel_screen.dart';
import 'screens/wallet_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final api = EvgoApi.fromEnvironment();
  await api.restore(); // still logged in from last time
  runApp(EvgoApp(api: api));
}

class EvgoApp extends StatefulWidget {
  const EvgoApp({super.key, required this.api});

  final EvgoApi api;

  @override
  State<EvgoApp> createState() => _EvgoAppState();
}

class _EvgoAppState extends State<EvgoApp> {
  final _navigator = GlobalKey<NavigatorState>();

  @override
  void initState() {
    super.initState();
    widget.api.onLoggedOut = () {
      // Close every screen opened on top (a ticket, a charging session…) so nothing of the
      // signed-out user stays on screen under the login page.
      _navigator.currentState?.popUntil((route) => route.isFirst);
      if (mounted) setState(() {});
    };
    widget.api.loadConfig();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'EVGO',
      theme: Brand.theme(),
      navigatorKey: _navigator,
      home: widget.api.token == null
          ? LoginScreen(api: widget.api, onLoggedIn: () => setState(() {}))
          // Keyed by account: a different login starts from fresh screens with nothing kept from before.
          : AppShell(key: ValueKey('shell-${widget.api.token}'), api: widget.api),
    );
  }
}

enum AppTab {
  home('Home', Icons.home_outlined),
  travel('Travel', Icons.directions_bus_outlined),
  charge('Charge', Icons.ev_station_outlined),
  shop('Shop', Icons.storefront_outlined),
  wallet('Wallet', Icons.account_balance_wallet_outlined);

  const AppTab(this.label, this.icon);
  final String label;
  final IconData icon;
}

/// One app for everything EVGO. Travel and Wallet show only when the server has them switched on.
class AppShell extends StatefulWidget {
  const AppShell({super.key, required this.api});

  final EvgoApi api;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  AppTab _tab = AppTab.home;
  int _visit = 0; // Home and Wallet load afresh each time they are opened

  void _go(AppTab t) => setState(() {
        _tab = t;
        _visit++;
      });

  /// Logo tap from any screen: close anything opened on top and show Home.
  void _goHome() {
    Navigator.of(context).popUntil((route) => route.isFirst);
    _go(AppTab.home);
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
        valueListenable: widget.api.config,
        builder: (context, config, _) => _shell(context, config),
      );

  Widget _shell(BuildContext context, AppConfig config) {
    final tabs = [
      for (final t in AppTab.values)
        if ((t != AppTab.travel || config.bus) && (t != AppTab.wallet || config.wallet)) t
    ];
    final tab = tabs.contains(_tab) ? _tab : AppTab.home;
    final page = switch (tab) {
      AppTab.home => HomeScreen(
          api: widget.api,
          key: ValueKey('home-$_visit-${config.bus}-${config.wallet}'),
          onBookTicket: () => _go(AppTab.travel),
          onCharge: () => _go(AppTab.charge),
          onShop: () => _go(AppTab.shop),
          onWallet: () => _go(AppTab.wallet),
        ),
      AppTab.travel => TravelScreen(api: widget.api, onHome: _goHome),
      AppTab.charge => ChargeScreen(api: widget.api),
      AppTab.shop => ShopScreen(api: widget.api),
      AppTab.wallet => WalletScreen(api: widget.api, key: ValueKey('wallet-$_visit')),
    };
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 4, 4),
              child: Row(
                children: [
                  EvgoLogo(height: 28, onTap: _goHome),
                  const Spacer(),
                  IconButton(
                    tooltip: 'Account',
                    icon: const Icon(Icons.account_circle_outlined, color: Brand.ink),
                    onPressed: () => showAccountSheet(context, widget.api),
                  ),
                ],
              ),
            ),
            const BrandRule(height: 2),
            Expanded(child: page),
          ],
        ),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: tabs.indexOf(tab),
        onDestinationSelected: (i) => _go(tabs[i]),
        destinations: [for (final t in tabs) NavigationDestination(icon: Icon(t.icon), label: t.label)],
      ),
    );
  }
}

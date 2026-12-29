import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../brand.dart';

/// The camera is used in the phone apps. In a web browser the customer types the code.
bool cameraScanEnabled = !kIsWeb;

/// "GNT-HUB-01-1", "GNT-HUB-01 #1", "GNT-HUB-01/1" or the QR payload "EVGO:GNT-HUB-01:1" → (charger, connector).
(String, int)? parseChargerCode(String raw) {
  final s = raw.trim().toUpperCase().replaceFirst(RegExp(r'^EVGO:'), '');
  final m = RegExp(r'^([A-Z0-9._-]+?)\s*[-:#/ ]\s*(\d{1,2})$').firstMatch(s);
  if (m == null) return null;
  return (m.group(1)!, int.parse(m.group(2)!));
}

/// A scanned square counts only if it is an EVGO sticker, so a payment QR next to it is not mistaken for one.
(String, int)? parseChargerQr(String raw) => raw.trim().toUpperCase().startsWith('EVGO:') ? parseChargerCode(raw) : null;

/// Point the camera at the sticker, or type the code printed under it. Returns the charger and plug.
class ScanScreen extends StatefulWidget {
  const ScanScreen({super.key});

  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen> {
  final _code = TextEditingController();
  final MobileScannerController? _camera = cameraScanEnabled ? MobileScannerController(formats: const [BarcodeFormat.qrCode]) : null;
  String? _error;
  bool _done = false;
  bool _otherQr = false;

  @override
  void dispose() {
    _camera?.dispose();
    _code.dispose();
    super.dispose();
  }

  void _finish((String, int) plug) {
    if (_done) return;
    _done = true; // the camera reports the same sticker many times a second
    Navigator.pop(context, plug);
  }

  void _seen(BarcodeCapture capture) {
    if (!mounted || _done) return;
    for (final b in capture.barcodes) {
      final plug = parseChargerQr(b.rawValue ?? '');
      if (plug != null) return _finish(plug);
    }
    if (capture.barcodes.isNotEmpty && !_otherQr) setState(() => _otherQr = true);
  }

  void _typed() {
    final plug = parseChargerCode(_code.text);
    if (plug == null) return setState(() => _error = 'That code does not look right. Example: GNT-HUB-01-1');
    _finish(plug);
  }

  @override
  Widget build(BuildContext context) {
    final camera = _camera;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Scan to charge'),
        actions: [
          if (camera != null)
            ValueListenableBuilder(
              valueListenable: camera,
              builder: (context, state, _) => state.torchState == TorchState.unavailable
                  ? const SizedBox.shrink()
                  : IconButton(
                      tooltip: 'Torch',
                      icon: Icon(state.torchState == TorchState.on ? Icons.flash_on : Icons.flash_off),
                      onPressed: camera.toggleTorch,
                    ),
            ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            if (camera != null)
              Expanded(
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    MobileScanner(
                      controller: camera,
                      onDetect: _seen,
                      errorBuilder: (context, error) => CameraProblem(
                        denied: error.errorCode == MobileScannerErrorCode.permissionDenied,
                        onRetry: camera.start,
                      ),
                    ),
                    if (_otherQr)
                      Align(
                        alignment: Alignment.bottomCenter,
                        child: Container(
                          margin: const EdgeInsets.all(16),
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                          decoration: BoxDecoration(color: Colors.black87, borderRadius: BorderRadius.circular(12)),
                          child: const Text('Point at the EVGO sticker next to the plug you are using.',
                              style: TextStyle(color: Colors.white)),
                        ),
                      ),
                  ],
                ),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(camera == null ? 'Type the code printed under the QR on the charger.' : 'Or type the code printed under the QR.'),
                  const SizedBox(height: 8),
                  TextField(
                    key: const Key('charger-code'),
                    controller: _code,
                    textCapitalization: TextCapitalization.characters,
                    autocorrect: false,
                    onSubmitted: (_) => _typed(),
                    decoration: InputDecoration(
                      labelText: 'Charger code',
                      hintText: 'GNT-HUB-01-1',
                      errorText: _error,
                      border: const OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  FilledButton(
                    key: const Key('charger-code-go'),
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                    onPressed: _typed,
                    child: const Text('Continue'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Shown in place of the camera picture. Typing the code below it always works.
class CameraProblem extends StatelessWidget {
  const CameraProblem({super.key, required this.denied, required this.onRetry});

  final bool denied;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => ColoredBox(
        color: Brand.ink,
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.no_photography_outlined, color: Colors.white, size: 40),
                const SizedBox(height: 12),
                Text(
                  denied
                      ? 'The camera is off for EVGO. Allow it in your phone settings, or type the code below.'
                      : 'The camera did not start. Try again, or type the code below.',
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white),
                ),
                TextButton(onPressed: onRetry, child: const Text('Try again', style: TextStyle(color: Colors.white))),
              ],
            ),
          ),
        ),
      );
}

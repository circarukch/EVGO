import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/evgo_api.dart';
import '../brand.dart';
import 'activity_screen.dart';

/// Account menu: who is logged in, their recent activity, and log out.
Future<void> showAccountSheet(BuildContext context, EvgoApi api) {
  final config = api.config.value;
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheetContext) => SafeArea(
      child: SingleChildScrollView(
          child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(
            leading: const CircleAvatar(backgroundColor: Brand.blue, foregroundColor: Colors.white, child: Icon(Icons.person)),
            title: const Text('Logged in as'),
            subtitle: Text(api.phone ?? 'Your mobile number'),
          ),
          const Divider(),
          ListTile(
            key: const Key('account-activity'),
            leading: const Icon(Icons.history, color: Brand.blue),
            title: const Text('Recent activity'),
            subtitle: Text('${['Charging', if (config.bus) 'bus tickets', if (config.wallet) 'wallet'].join(', ')}, newest first'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () {
              Navigator.pop(sheetContext);
              Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ActivityScreen(api: api)));
            },
          ),
          if (config.supportPhone.isNotEmpty)
            ListTile(
              key: const Key('account-call'),
              leading: const Icon(Icons.support_agent, color: Brand.blue),
              title: const Text('Call support'),
              subtitle: Text([config.supportPhone, if (config.supportHours.isNotEmpty) config.supportHours].join(' · ')),
              onTap: () => _open(Uri(scheme: 'tel', path: config.supportPhone.replaceAll(' ', ''))),
            ),
          if (config.supportEmail.isNotEmpty)
            ListTile(
              leading: const Icon(Icons.mail_outline, color: Brand.blue),
              title: const Text('Email support'),
              subtitle: Text(config.supportEmail),
              onTap: () => _open(Uri(scheme: 'mailto', path: config.supportEmail)),
            ),
          for (final (label, url) in [('Privacy policy', config.privacyUrl), ('Terms of use', config.termsUrl)])
            if (url.isNotEmpty)
              ListTile(
                leading: const Icon(Icons.description_outlined, color: Brand.blue),
                title: Text(label),
                onTap: () => _open(Uri.parse(url)),
              ),
          ListTile(
            leading: const Icon(Icons.logout, color: Colors.red),
            title: const Text('Log out', style: TextStyle(color: Colors.red)),
            subtitle: const Text('You can log back in any time with your mobile number'),
            onTap: () async {
              final yes = await showDialog<bool>(
                context: sheetContext,
                builder: (d) => AlertDialog(
                  title: const Text('Log out of EVGO?'),
                  content: const Text('Your bills and history stay safe. Log in again with your mobile number and a new code.'),
                  actions: [
                    TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('Stay logged in')),
                    FilledButton(onPressed: () => Navigator.pop(d, true), child: const Text('Log out')),
                  ],
                ),
              );
              if (yes != true || !sheetContext.mounted) return;
              Navigator.pop(sheetContext);
              api.logOut();
            },
          ),
          ListTile(
            key: const Key('account-delete'),
            leading: const Icon(Icons.delete_outline, color: Colors.red),
            title: const Text('Delete my account'),
            onTap: () => _deleteAccount(sheetContext, api),
          ),
          const SizedBox(height: 8),
        ],
      )),
    ),
  );
}

Future<void> _open(Uri uri) async {
  try {
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  } catch (_) {
    // No app for it on this phone; the number or address is on screen to copy.
  }
}

Future<void> _deleteAccount(BuildContext sheetContext, EvgoApi api) async {
  final yes = await showDialog<bool>(
    context: sheetContext,
    builder: (d) => AlertDialog(
      title: const Text('Delete your account?'),
      content: const Text('Your name, mobile number and login are removed and you are logged out. '
          'Bills we must keep by law stay without your name or number. This cannot be undone.'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('Keep my account')),
        FilledButton(
          key: const Key('account-delete-yes'),
          style: FilledButton.styleFrom(backgroundColor: Colors.red.shade700),
          onPressed: () => Navigator.pop(d, true),
          child: const Text('Delete'),
        ),
      ],
    ),
  );
  if (yes != true) return;
  String? problem;
  try {
    await api.deleteAccount(); // logs out, which closes the sheet
  } on ApiException catch (e) {
    problem = e.message;
  }
  if (problem == null || !sheetContext.mounted) return;
  await showDialog<void>(
    context: sheetContext,
    builder: (d) => AlertDialog(
      title: const Text('Your account was not deleted'),
      content: Text(problem!),
      actions: [FilledButton(onPressed: () => Navigator.pop(d), child: const Text('OK'))],
    ),
  );
}

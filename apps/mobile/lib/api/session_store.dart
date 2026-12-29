import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Small values kept on the phone between app starts: the login and the last app settings.
abstract class SessionStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

/// Keychain on iPhone, encrypted storage on Android. A phone that cannot open its storage
/// (for example after a restore from backup) just asks for a new login.
class SecureSessionStore implements SessionStore {
  static const _storage = FlutterSecureStorage();

  @override
  Future<String?> read(String key) async {
    try {
      return await _storage.read(key: key);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> write(String key, String value) async {
    try {
      await _storage.write(key: key, value: value);
    } catch (_) {
      // Still logged in until the app closes.
    }
  }

  @override
  Future<void> delete(String key) async {
    try {
      await _storage.delete(key: key);
    } catch (_) {
      // Nothing readable was there.
    }
  }
}

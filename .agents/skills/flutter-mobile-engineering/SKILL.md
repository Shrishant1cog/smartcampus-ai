---
name: flutter-mobile-engineering
description: Flutter and Android security and engineering standards for apps/mobile in SmartCampus AI, aligned with OWASP MASVS/MASTG. Activate when auditing or editing apps/mobile Dart code or Android manifest/Gradle configuration.
---

# Flutter & Android Mobile Engineering

## Activation Criteria

- Auditing or editing `apps/mobile/lib/`, `apps/mobile/test/`, `apps/mobile/android/`, or `apps/mobile/pubspec.yaml`.
- Checking OWASP MASVS / MASTG compliance for Android builds.

## Project-Specific Architecture & Conventions

- **Client:** Flutter mobile app (`apps/mobile`) communicating with `apps/api` over HTTP/JSON using bearer tokens.
- **Storage:** Auth tokens must be stored in `FlutterSecureStorage`, never `SharedPreferences` or plaintext files.

## Standards & Implementation Guidance (OWASP MASVS / MASTG)

- **MASVS-STORAGE:** Store bearer tokens/sensitive state only in `FlutterSecureStorage`; disable Android `android:allowBackup="true"` (`allowBackup="false"`) and sensitive auto-backup; never log tokens or PII via `debugPrint`/`print` in release builds.
- **MASVS-NETWORK:** Enforce HTTPS (`usesCleartextTraffic="false"` in release, or restricted `network_security_config.xml` for local dev only if separated by build flavor).
- **MASVS-PLATFORM:** Audit `AndroidManifest.xml` for exported activities/services/receivers, deep link intent filters (validate scheme/host/redirect), least-privilege permissions, and WebView/PDF viewer risks (disable JS/file access if unnecessary).
- **MASVS-AUTH / CODE:** Ensure release signing config never commits keystores or passwords; verify 401 responses clear stored tokens and route to login.

## Testing Checklist

- [ ] `flutter analyze` and `flutter test` pass in `apps/mobile`.
- [ ] No hardcoded API keys, OAuth secrets, or signing passwords in Dart or Gradle files.
- [ ] `AndroidManifest.xml` has `allowBackup="false"` and safe exported/cleartext settings.
- [ ] Bearer token is cleared on logout and 401 revocation.

## Boundaries

- For backend OAuth and mobile bearer-token issuance/validation, use `smartcampus-security-audit` and `node-express-api-engineering`.

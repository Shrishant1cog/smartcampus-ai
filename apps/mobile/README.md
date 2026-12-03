# SmartCampus AI — mobile client (Flutter)

Flutter/Dart client for SmartCampus AI. Like the web client and the WhatsApp
channel, it is a **thin client over the single backend and single database**
described in [`AGENTS.md`](../../AGENTS.md).

## Status

Phase 1B scaffold only. There is no product feature in this app yet, and it does
not yet call the backend. The app shell in `lib/main.dart` exists so the
project can be analysed and tested before any feature work starts.

## Toolchain

This app is **not** an npm workspace — it is managed by the Dart/Flutter
toolchain.

| Requirement | Version             |
| ----------- | ------------------- |
| Flutter SDK | 3.24+ (Dart >= 3.5) |
| Dart SDK    | >= 3.5.0 < 4.0.0    |

> The Flutter SDK is **not installed** on the current development machine, so
> `flutter pub get`, `flutter analyze`, and `flutter test` have not been run
> yet. Install the Flutter SDK, then run the commands below.

## Setup

```bash
cd apps/mobile

# One-time: generate the platform folders (android/, ios/, linux/, …).
# This rewrites pubspec.yaml/analysis_options.yaml in place, so review the diff.
flutter create --platforms=android,ios,web .

flutter pub get
```

## Commands

```bash
flutter analyze          # static analysis (lint)
flutter test             # widget/unit tests
flutter run              # run on a device or emulator
flutter build apk        # release build
```

## Configuration

The API base URL is supplied at build time:

```bash
flutter run --dart-define=API_BASE_URL=http://127.0.0.1:4000
```

Never place a secret in a `--dart-define`; everything compiled into a mobile
binary is readable by the device owner.

## Relationship to the rest of the monorepo

| Concern        | Owner                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------- |
| API contracts  | `packages/contracts` (TypeScript) — mirrored in Dart when the client starts consuming the API |
| Business logic | The backend (`apps/api`) — never re-implemented here                                          |
| Auth / roles   | The backend — the client only renders what the API returns                                    |

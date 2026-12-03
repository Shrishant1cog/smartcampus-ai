# ADR-0005: Mobile client on Flutter

- **Status:** Accepted
- **Date:** 2026-12-03
- **Deciders:** engineering

## Context

SmartCampus AI needs a mobile client for the Student and Teacher experiences.
It is a **third surface over the same backend and database**, not a separate
product: it must show the same current/next class, the same relevant notes, the
same upcoming events, and the same subject colours as the web client.

The client therefore contains no business logic and no rules of its own.

## Decision

Build the mobile client with **Flutter (Dart)** at `apps/mobile`.

- It is a **monorepo member but not an npm workspace** — Dart dependencies are
  managed by `pub` ([ADR-0001](0001-monorepo-layout-and-workspaces.md)).
- It consumes the same HTTP API as the web client and the WhatsApp channel.
- Timetable cells show the subject name only, and each subject keeps one stable
  colour, exactly as in the web client (`AGENTS.md` §8).
- The API base URL is supplied at build time via `--dart-define`. **No secret
  may ever be passed that way** — everything compiled into a mobile binary is
  readable by the device owner.

## Consequences

### Positive

- One codebase renders both Android and iOS, and Flutter's layout system makes
  the responsive requirement in `AGENTS.md` §8 straightforward.
- Flutter's widget test framework gives the mobile client its own regression
  coverage without a browser.

### Negative / trade-offs

- A third language and a third toolchain in the repository.
- Contract types must be mirrored in Dart, or generated from the shared
  contract source — see [ADR-0009](0009-service-contracts.md).
- Flutter app size and startup cost are higher than a native or web-wrapper
  alternative.

### Neutral / outstanding

- The **Flutter SDK is not installed** on the current development machine, so
  `flutter pub get`, `flutter analyze`, and `flutter test` have **not** been
  run. The platform folders (`android/`, `ios/`) have not been generated;
  `apps/mobile/README.md` documents the `flutter create` step that does it.
- `apps/mobile` is a placeholder shell only — no product feature yet.

## Alternatives considered

| Alternative                                  | Why rejected                                                                                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| React Native / Expo                          | Shares the TypeScript toolchain and would reuse contract types directly — a real advantage. Rejected because Flutter was the selected stack. |
| Native Android (Kotlin) + native iOS (Swift) | Two separate codebases, two teams' worth of surface, for a thin client.                                                                      |
| Responsive web app only                      | Does not satisfy the mobile-client requirement.                                                                                              |

## References

- `AGENTS.md` §8 — UI rules
- `AGENTS.md` §3.1 — clients are thin
- `apps/mobile/README.md`

---
name: fullstack-testing-devops
description: Verification matrix, CI/CD pipelines, secret scanning, dependency auditing, build hygiene, and production readiness for SmartCampus AI. Activate when running full-stack test suites, auditing GitHub workflows, or documenting verification evidence.
---

# Full-Stack Testing & DevOps

## Activation Criteria

- Running or extending test suites across `apps/api`, `apps/web`, `apps/mobile`, `packages/*`, and `services/ai`.
- Auditing `.github/workflows/`, `.githooks/`, `.gitleaks.toml`, `.gitignore`, `npm audit`, or production deployment readiness.

## Project-Specific Architecture & Conventions

- **Root Scripts:** `npm run verify:ci` (`format:check`, `lint`, `typecheck:solution`, `test`), `npm run test:db` (isolated PostgreSQL), `npm run verify:ai` (Python lint/typecheck/pytest), `npm run build` (includes Next.js production build).
- **Mobile:** `flutter analyze` and `flutter test` in `apps/mobile`.
- **Secret Scanning:** `.gitleaks.toml`, `.github/workflows/secret-scan.yml`, and `.githooks/`.

## Standards & Implementation Guidance

- **Real Verification Matrix:** Every critical workflow requires success, invalid-input, unauthorized-role, cross-college isolation, failure/retry, and concurrency coverage where applicable.
- **No Fake Passes:** Never disable security checks, relax assertions, or treat mocked providers as live integration proof. Distinguish clearly between: Implemented, Locally tested, Database tested, Browser E2E tested, Live integration tested, Production deployed, and Independently security reviewed.
- **Supply Chain & Git Hygiene:** Audit `git ls-files` and `git log` for tracked secrets; verify CI workflows pin actions/run security gates; check `npm audit` / `pip-audit` if available.

## Testing Checklist

- [ ] `npm run verify:ci` exits `0`.
- [ ] `npm run test:db` exits `0` with all isolated DB suites passing.
- [ ] `npm run verify:ai` exits `0`.
- [ ] `npm run build` exits `0`.
- [ ] `flutter test` / `flutter analyze` in `apps/mobile` exit `0`.
- [ ] Browser E2E checks verify real user journeys, console errors, and API connectivity.

## Boundaries

- For domain-specific test cases, refer to the respective engineering/security skill (`rbac-multitenancy-security`, `secure-file-ingestion`, `multi-provider-ai-engineering`, etc.).

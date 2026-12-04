---
name: nextjs-react-engineering
description: Next.js 16 and React engineering standards for apps/web in SmartCampus AI, covering SSR/CSR hydration, API client configuration, auth state, permission-aware UI, accessibility, and responsive design. Activate when auditing or editing apps/web.
---

# Next.js & React Engineering

## Activation Criteria

- Auditing or editing `apps/web/src/`, `apps/web/next.config.ts`, or frontend components/pages.
- Checking hydration, auth flows, form validation, accessibility, or API integration.

## Project-Specific Architecture & Conventions

- **Framework:** Next.js 16 App Router (`apps/web`), connecting to `apps/api` via `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:4000`) with `credentials: "include"` for session cookies.
- **Design Language:** Clean white interface, restrained teal accents, readable typography, simple navigation, minimal animation.
- **No Client-Side Authority:** UI hides unauthorized controls for UX only; backend enforces all RBAC.

## Standards & Implementation Guidance

- **Hydration Safety:** Never branch initial render on `window`, `document`, `localStorage`, `Date.now()`, `Math.random()`, or locale-specific formatting without mounting guards. Never use `suppressHydrationWarning` to hide real bugs.
- **Security:** Never embed secrets in `NEXT_PUBLIC_*` env vars or client bundles. Avoid `dangerouslySetInnerHTML` with untrusted content (XSS). Ensure state-changing requests use safe fetch wrappers with proper error handling.
- **Real Connectivity:** Every button, form, filter, and metric must connect to real API endpoints — no fake metrics, mock data, or dead controls.

## Testing Checklist

- [ ] `npm run build` (including `apps/web`) succeeds with zero TypeScript/Next.js errors.
- [ ] Zero React hydration warnings or console errors in a clean browser profile.
- [ ] Unauthenticated users are handled cleanly; loading, error, and empty states render properly.
- [ ] Mobile and desktop viewports have no horizontal overflow or unreachable actions.

## Boundaries

- For backend API enforcement and cookies/CORS, use `node-express-api-engineering` and `rbac-multitenancy-security`.

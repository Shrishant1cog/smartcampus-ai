# SmartCampus AI — Environment Variables Reference

Every environment variable name listed below is extracted directly from [`packages/config/src/env.ts`](../packages/config/src/env.ts), [`packages/config/src/secrets.ts`](../packages/config/src/secrets.ts), [`.env.example`](../.env.example), [`services/ai/app/config.py`](../services/ai/app/config.py), and [`apps/api/src/index.ts`](../apps/api/src/index.ts).

> **Security rules**
>
> - Never commit `.env`, service-account JSON files, or keystores.
> - Never place secrets in `NEXT_PUBLIC_*` variables (they are bundled into browser JavaScript).
> - In `NODE_ENV=production`, the API fails fast on boot if `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `AI_API_KEY`, or a 32+ character `OTP_HMAC_SECRET` is missing.

---

## 1. Core Runtime (`apps/api`)

| Variable                       | Required?      | Default (Dev)           | Purpose                                                                                                    |
| ------------------------------ | -------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                     | Optional       | `development`           | `development`, `test`, or `production`. Enables strict secret checks and `Secure` cookies in `production`. |
| `LOG_LEVEL`                    | Optional       | `info`                  | `debug`, `info`, `warn`, or `error`.                                                                       |
| `API_HOST`                     | Optional       | `127.0.0.1`             | Bind host for Express API (`0.0.0.0` inside containers).                                                   |
| `API_PORT`                     | Optional       | `4000`                  | Port for Express API.                                                                                      |
| `WEB_ORIGIN`                   | **Yes (Prod)** | `http://localhost:3000` | Public origin of the Next.js web app (used for CORS, CSRF Origin checks, and OAuth redirects).             |
| `API_REQUEST_ID_HEADER`        | Optional       | `x-request-id`          | Request correlation header.                                                                                |
| `API_BODY_LIMIT_BYTES`         | Optional       | `1048576`               | Max JSON payload size in bytes (1 MB default).                                                             |
| `PAGINATION_DEFAULT_PAGE_SIZE` | Optional       | `20`                    | Default list page size.                                                                                    |
| `PAGINATION_MAX_PAGE_SIZE`     | Optional       | `100`                   | Maximum allowed page size.                                                                                 |

---

## 2. Database (`packages/database` & `apps/api`)

| Variable                  | Required?        | Default (Dev)                                                                | Purpose                                                                                     |
| ------------------------- | ---------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `DATABASE_URL`            | **Yes (Prod)**   | `postgresql://postgres:postgres@localhost:51214/smartcampus?sslmode=disable` | PostgreSQL connection string for Prisma & Express API.                                      |
| `DATABASE_POOL_SIZE`      | Optional         | `10`                                                                         | Connection pool size.                                                                       |
| `TEST_DATABASE_ADMIN_URL` | Dev scripts only | `postgresql://postgres:postgres@localhost:51214/postgres?sslmode=disable`    | Admin DB URL for `db:create` / `db:recreate` (`test:db` uses isolated `embedded-postgres`). |

---

## 3. Private File Storage (`packages/storage`)

| Variable                      | Required?     | Default (Dev)              | Purpose                                                        |
| ----------------------------- | ------------- | -------------------------- | -------------------------------------------------------------- |
| `STORAGE_DRIVER`              | Optional      | `local`                    | `local` (development) or `s3` (production private bucket).     |
| `STORAGE_ROOT`                | Local only    | `./var/storage`            | Base storage folder in local mode.                             |
| `STORAGE_QUARANTINE_DIR`      | Local only    | `./var/storage/quarantine` | Temporary quarantine folder (must be separate from permanent). |
| `STORAGE_PERMANENT_DIR`       | Local only    | `./var/storage/permanent`  | Permanent accepted files folder.                               |
| `STORAGE_TEMP_TTL_HOURS`      | Optional      | `24`                       | Age after which stalled quarantine files are reaped.           |
| `MAX_UPLOAD_BYTES`            | Optional      | `26214400`                 | Max upload size in bytes (25 MB).                              |
| `STORAGE_S3_BUCKET`           | S3 only       | `smartcampus`              | Private S3/R2/B2 bucket name.                                  |
| `STORAGE_S3_REGION`           | S3 only       | `us-east-1`                | Bucket region (`auto` for Cloudflare R2).                      |
| `STORAGE_S3_ENDPOINT`         | S3-compatible | _(empty)_                  | Custom S3 endpoint URL (e.g., R2 or MinIO).                    |
| `STORAGE_S3_FORCE_PATH_STYLE` | S3-compatible | `true`                     | Path-style S3 addressing.                                      |
| `AWS_ACCESS_KEY_ID`           | S3 only       | —                          | Read directly by AWS SDK v3 from environment / IAM role.       |
| `AWS_SECRET_ACCESS_KEY`       | S3 only       | —                          | Read directly by AWS SDK v3 from environment / IAM role.       |

---

## 4. Google OAuth & Sessions (`apps/api`)

| Variable                        | Required?      | Default (Dev)                                | Purpose                                                             |
| ------------------------------- | -------------- | -------------------------------------------- | ------------------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`              | **Yes (Prod)** | _(empty)_                                    | Google Cloud OAuth 2.0 Web Client ID.                               |
| `GOOGLE_CLIENT_SECRET`          | **Yes (Prod)** | _(empty)_                                    | Google Cloud OAuth 2.0 Client Secret (never exposed to web/mobile). |
| `GOOGLE_REDIRECT_URI`           | **Yes (Prod)** | `http://localhost:4000/auth/google/callback` | Authorized redirect URI registered in Google Cloud Console.         |
| `SESSION_COOKIE_NAME`           | Optional       | `smartcampus_session`                        | Cookie name for web sessions.                                       |
| `SESSION_TTL_HOURS`             | Optional       | `168`                                        | Session lifetime in hours (7 days).                                 |
| `OAUTH_TRANSACTION_TTL_MINUTES` | Optional       | `10`                                         | PKCE/state/nonce transaction expiry.                                |

---

## 5. WhatsApp OTP & Meta Cloud API (`apps/api`)

| Variable                      | Required?                  | Default (Dev)                | Purpose                                                                            |
| ----------------------------- | -------------------------- | ---------------------------- | ---------------------------------------------------------------------------------- |
| `OTP_HMAC_SECRET`             | **Yes (Prod, >=32 chars)** | Dev fallback in `secrets.ts` | Server-side HMAC-SHA-256 secret for hashing WhatsApp OTPs.                         |
| `OTP_TTL_MINUTES`             | Optional                   | `10`                         | OTP expiry window.                                                                 |
| `OTP_MAX_ATTEMPTS`            | Optional                   | `5`                          | Max verification attempts per OTP.                                                 |
| `OTP_RESEND_COOLDOWN_SECONDS` | Optional                   | `60`                         | Minimum wait between OTP resends.                                                  |
| `OTP_MAX_RESENDS`             | Optional                   | `3`                          | Max OTP resends per verification window.                                           |
| `WHATSAPP_TOKEN`              | Optional (Live WA)         | _(empty)_                    | Meta WhatsApp Cloud API permanent System User access token.                        |
| `WHATSAPP_PHONE_NUMBER_ID`    | Optional (Live WA)         | _(empty)_                    | Meta WhatsApp Business Phone Number ID.                                            |
| `WHATSAPP_VERIFY_TOKEN`       | Optional (Live WA)         | _(empty)_                    | Arbitrary secret string you choose for Meta `GET /webhooks/whatsapp` verification. |
| `WHATSAPP_APP_SECRET`         | Recommended (Live WA)      | _(empty)_                    | Meta App Secret used to verify `x-hub-signature-256` on webhook `POST` requests.   |

---

## 6. AI Understanding Service (`services/ai`)

| Variable                        | Required?                  | Default (Dev)                  | Purpose                                                                                                                                  |
| ------------------------------- | -------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_SERVICE_URL`                | Optional                   | `http://127.0.0.1:8000`        | URL the Express API uses to call the Python AI service.                                                                                  |
| `AI_SERVICE_HOST`               | Optional                   | `127.0.0.1`                    | Bind host for FastAPI (`0.0.0.0` in containers).                                                                                         |
| `AI_SERVICE_PORT`               | Optional                   | `8000`                         | Port for FastAPI.                                                                                                                        |
| `AI_REQUEST_TIMEOUT_SECONDS`    | Optional                   | `60`                           | HTTP timeout from API to AI service.                                                                                                     |
| `AI_PROVIDER`                   | Optional (Fallback)        | _(empty)_                      | Optional bootstrap fallback (`groq`, `gemini`, `anthropic`, etc.). Primary AI config lives in Admin Portal `/admin/settings/ai`.         |
| `AI_MODEL`                      | Optional (Fallback)        | _(empty)_                      | Optional fallback model ID when using env-based config.                                                                                  |
| `AI_API_KEY`                    | Optional (Fallback)        | _(empty)_                      | No longer required in production when AI providers are configured via `/admin/settings/ai`.                                              |
| `AI_CREDENTIALS_ENCRYPTION_KEY` | **Yes (Prod, >=32 chars)** | Dev fallback in `ai-crypto.ts` | 64-hex-char (32-byte) AES-256-GCM master key for encrypting Admin Portal AI provider keys at rest. Generate with `openssl rand -hex 32`. |
| `AI_ALLOW_LOCAL_OLLAMA`         | Optional                   | `false`                        | Set `true` only when explicitly authorizing local `http://localhost:11434` Ollama endpoints.                                             |

---

## 7. Push Notifications (`apps/api`)

| Variable                         | Required?            | Default (Dev) | Purpose                                                                                           |
| -------------------------------- | -------------------- | ------------- | ------------------------------------------------------------------------------------------------- |
| `FCM_SERVICE_ACCOUNT_JSON`       | Optional (Live Push) | _(empty)_     | Inline Firebase Admin Service Account JSON string for FCM HTTP v1 (`FcmPushNotificationAdapter`). |
| `GOOGLE_APPLICATION_CREDENTIALS` | Optional (Live Push) | _(empty)_     | Alternative filesystem path to the Firebase Service Account JSON (never commit).                  |

---

## 8. Web & Mobile Clients (`apps/web`, `apps/mobile`)

| Variable                   | Required?                 | Default (Dev)           | Purpose                                                                                                                                                    |
| -------------------------- | ------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_BASE_URL` | **Yes (Prod)**            | `http://127.0.0.1:4000` | Public HTTPS URL of the Express API consumed by Next.js in the browser.                                                                                    |
| `MOBILE_API_BASE_URL`      | Reference / Flutter build | `http://127.0.0.1:4000` | Passed at Flutter build/run time via `--dart-define=API_BASE_URL=https://api.yourdomain.com` (Android emulator default in code is `http://10.0.2.2:4000`). |

# SmartCampus AI — Owner Manual Setup Guide

This beginner-friendly guide explains every external account, credential, and configuration step you must perform yourself to run SmartCampus AI with live cloud integrations and in production.

> **Important Security Rules**
>
> - Never commit `.env`, service account JSON files, or Android `.jks` keystores to Git.
> - Never paste secrets or API keys into chat.
> - **Immediate Security Action:** Delete the untracked `client_secret_*.apps.googleusercontent.com.json` file at the repository root and rotate that OAuth client secret in Google Cloud Console before deploying.

---

## Master Checklist

| Stage                           | Task                                                                                                                       | Required?               |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| **1. Local Testing**            | Copy `.env.example` to `.env`, run `npm run db:dev`, `npm run db:migrate`, `npm run dev`                                   | Required                |
| **1. Local Testing**            | Add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (for live Google sign-in)                            | Optional locally        |
| **1. Local Testing**            | Add `AI_PROVIDER=gemini` and `AI_API_KEY` (for live AI document classification)                                            | Optional locally        |
| **2. Live Integration Testing** | Rotate leaked Google OAuth secret & configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`            | Required                |
| **2. Live Integration Testing** | Set `AI_PROVIDER=gemini`, `AI_MODEL=gemini-2.5-flash`, `AI_API_KEY`                                                        | Required                |
| **2. Live Integration Testing** | Set `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` + public HTTPS tunnel/URL | Required for WhatsApp   |
| **2. Live Integration Testing** | Set `FCM_SERVICE_ACCOUNT_JSON` (or `GOOGLE_APPLICATION_CREDENTIALS`) + `google-services.json` in Android                   | Required for Push       |
| **3. Production Deployment**    | Provision managed PostgreSQL (`DATABASE_URL`) and run `prisma migrate deploy`                                              | Required                |
| **3. Production Deployment**    | Provision private S3/R2 bucket (`STORAGE_DRIVER=s3`, `STORAGE_S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`)    | Required                |
| **3. Production Deployment**    | Generate 32+ char `OTP_HMAC_SECRET`, set `NODE_ENV=production`, `WEB_ORIGIN`, `NEXT_PUBLIC_API_BASE_URL`                   | Required                |
| **3. Production Deployment**    | Host `apps/api`, `services/ai`, and `apps/web` behind HTTPS                                                                | Required                |
| **3. Production Deployment**    | Seed initial Admin user and college/branch/semester/subject structure                                                      | Required                |
| **3. Production Deployment**    | Generate Android release keystore, sign APK/AAB, publish Privacy Policy & Terms                                            | Required for Play Store |

---

## A. Google OAuth & Account Verification

- **What to create:** A Google Cloud project and an OAuth 2.0 Web Application client.
- **Dashboard:** [Google Cloud Console — Credentials](https://console.cloud.google.com/apis/credentials) (Docs: [Google Identity OAuth 2.0](https://developers.google.com/identity/protocols/oauth2)).
- **Steps:**
  1. Open **APIs & Services → OAuth consent screen**, choose **External** (or Internal for Google Workspace), fill in app name (`SmartCampus AI`), support email, and add scopes `openid`, `email`, `profile`.
  2. Open **APIs & Services → Credentials → Create Credentials → OAuth client ID → Web application**.
  3. Under **Authorized redirect URIs**, add:
     - Local: `http://localhost:4000/auth/google/callback`
     - Production: `https://api.yourdomain.com/auth/google/callback`
  4. **Rotate the leaked secret:** Locate the old OAuth client matching `client_secret_*.json` at your repo root, click **Reset Secret** (or delete that client), and delete the JSON file from disk.
- **What to copy & where it belongs:**
  - `GOOGLE_CLIENT_ID` → `.env` / API host environment
  - `GOOGLE_CLIENT_SECRET` → `.env` / API host environment (server-only)
  - `GOOGLE_REDIRECT_URI` → matching callback URL above
- **Payment / Verification:** Free for testing (up to 100 test users). Publishing to all Google users requires Google OAuth consent screen verification (no payment).
- **How to test:** Start the API and Web app, click **Sign in with Google**, complete login, and confirm `GET /auth/me` returns your profile.

---

## B. Multi-Provider AI Configuration (Groq Recommended, Gemini Optional)

- **Recommended primary setup (via Admin Portal):**
  1. Sign in as Admin and open **Admin → AI Providers (`/admin/settings/ai`)**.
  2. Click **Add Provider**, select **Groq** (`https://api.groq.com/openai/v1`), paste your API key from [Groq Console](https://console.groq.com/keys), and click **Save Provider**.
  3. Click **Test Connection** and **Fetch Models** to dynamically load available Groq models (e.g. `llama-3.3-70b-versatile`) and activate the provider.
  4. Optionally add backup providers (**OpenRouter**, **Google Gemini**, **OpenAI**, **Anthropic Claude**, **Together AI**, **Mistral**, **DeepSeek**, **Ollama**, or **Custom OpenAI-compatible**) and configure per-task routing + fallbacks.
- **Google Gemini (Optional):** Create an API key in [Google AI Studio](https://aistudio.google.com/apikey) and add it in `/admin/settings/ai` (or set `AI_PROVIDER=gemini`, `AI_MODEL=gemini-2.5-flash`, `AI_API_KEY` as an optional bootstrap fallback).
- **Security:** Generate a 32-byte master key (`openssl rand -hex 32`) and set `AI_CREDENTIALS_ENCRYPTION_KEY` in your API server environment so all stored provider keys are encrypted with AES-256-GCM.

---

## C. Meta WhatsApp Cloud API & Webhook

- **What to create:** A Meta Developer App with the **WhatsApp** product enabled.
- **Dashboard:** [Meta for Developers](https://developers.facebook.com/apps/) (Docs: [WhatsApp Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started)).
- **What to copy & where it belongs:**
  - `WHATSAPP_TOKEN`: Permanent System User token from **Business Settings → System Users** (temporary 24h tokens work only for short tests).
  - `WHATSAPP_PHONE_NUMBER_ID`: From **WhatsApp → API Setup**.
  - `WHATSAPP_VERIFY_TOKEN`: Any random string you invent (e.g. `openssl rand -hex 24`). Enter the exact same string in Meta's **Webhook → Verify token** field.
  - `WHATSAPP_APP_SECRET`: From **App Settings → Basic → App secret** (used to verify `x-hub-signature-256`).
- **Webhook Setup:**
  1. In Meta **WhatsApp → Configuration → Webhook**, set Callback URL to `https://api.yourdomain.com/webhooks/whatsapp`.
  2. Click **Verify and save** (calls `GET /webhooks/whatsapp`).
  3. Subscribe to the **`messages`** webhook field.
- **Payment / Verification:** Test numbers work for free with up to 5 verified recipient numbers. Production messaging to arbitrary students requires Meta Business Verification and a payment method on your WhatsApp Business Account.
- **How to test:** Link your phone number via `/profile/whatsapp` OTP, then send `/timetable` or `"What is my next class?"` to your WhatsApp Business number.

---

## D. Firebase Project & Android Push Notifications (FCM)

- **What to create:** A Firebase project with an Android app (`edu.smartcampus.smartcampus_mobile`) and a Service Account key.
- **Dashboard:** [Firebase Console](https://console.firebase.google.com/) (Docs: [FCM HTTP v1](https://firebase.google.com/docs/cloud-messaging/migrate-v1)).
- **What to copy & where it belongs:**
  1. Register Android app `edu.smartcampus.smartcampus_mobile`, download `google-services.json`, and place it at `apps/mobile/android/app/google-services.json` (git-ignored).
  2. Go to **Project Settings → Service accounts → Generate new private key** to download the JSON.
  3. Set `FCM_SERVICE_ACCOUNT_JSON` (paste minified JSON as a single-line secret in your API host) OR `GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json`.
- **Payment / Verification:** Free (Spark plan includes FCM).
- **How to test:** Save an FCM token via `PUT /notifications/preferences` and publish an event; verify `notifications.sentPushAt` is populated and the device receives the push.

---

## E. SMS OTP Provider (Optional)

- WhatsApp OTP via `WhatsAppCloudOtpDeliveryAdapter` is already implemented.
- SMS OTP (`channel: "sms"`) uses the `OtpDeliveryAdapter` interface in `apps/api/src/auth/otp-delivery.ts`. If you want SMS fallback (e.g., Twilio or MSG91), implement an adapter for that provider and wire it in `apps/api/src/index.ts`. No SMS provider is required if users verify via WhatsApp.

---

## F. PostgreSQL Production Database

- **What to create:** A managed PostgreSQL 15+ database (Neon, Supabase, Render PostgreSQL, Railway, or AWS RDS).
- **What to copy & where it belongs:** `DATABASE_URL` (with `?sslmode=require` in production).
- **How to apply schema:** Run `npx prisma migrate deploy` from `packages/database` against `DATABASE_URL`.
- **Payment / Verification:** Free tiers available on Neon/Supabase for staging; paid tier recommended for production backups.

---

## G. Private Object Storage (S3 / Cloudflare R2)

- **What to create:** A **private** bucket (Block All Public Access enabled) so notes/PDFs are only served via authenticated API streaming (`/files/:id/content`).
- **Dashboard:** [Cloudflare R2](https://dash.cloudflare.com/) or [AWS S3](https://s3.console.aws.amazon.com/).
- **What to copy & where it belongs:**
  - `STORAGE_DRIVER=s3`
  - `STORAGE_S3_BUCKET=<bucket-name>`
  - `STORAGE_S3_REGION=auto` (for R2) or your AWS region
  - `STORAGE_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com` (for R2; omit for AWS S3)
  - `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`

---

## H. Hosting Backend, Website & AI Service

- See [`PRODUCTION_DEPLOYMENT.md`](./PRODUCTION_DEPLOYMENT.md) for step-by-step hosting instructions for `apps/api`, `services/ai`, and `apps/web`.

---

## I. Domain, HTTPS, CORS & Webhook Configuration

- **Suggested subdomains:**
  - Website: `https://app.yourdomain.com` → set `WEB_ORIGIN=https://app.yourdomain.com`
  - API: `https://api.yourdomain.com` → set `NEXT_PUBLIC_API_BASE_URL=https://api.yourdomain.com` and `GOOGLE_REDIRECT_URI=https://api.yourdomain.com/auth/google/callback`
  - AI Service: internal/private URL (e.g., `http://ai-service.internal:8000`) → set `AI_SERVICE_URL` on the API service only.
- HTTPS is mandatory in production so `HttpOnly; Secure; SameSite=Lax` cookies, Google OAuth, and Meta Webhooks work properly.

---

## J. Android APK Signing & Optional Play Store Publishing

- **Generate a release keystore (run once, store safely outside Git):**
  ```powershell
  keytool -genkey -v -keystore smartcampus-upload-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias smartcampus
  ```
- Create `apps/mobile/android/key.properties` (git-ignored) with `storePassword`, `keyPassword`, `keyAlias`, `storeFile`, and configure signing in `apps/mobile/android/app/build.gradle.kts`.
- Build with production API URL:
  ```powershell
  flutter build appbundle --release --dart-define=API_BASE_URL=https://api.yourdomain.com
  ```
- **Payment / Verification:** Google Play Console requires a one-time \$25 developer registration fee and app review.

---

## K. Initial Admin Account & College Academic Data

- After running `prisma migrate deploy`, seed roles and color slots (`npm run db:seed` automatically loads missing variables from the root `.env` while preserving any `DATABASE_URL` already set in your shell):
  ```powershell
  npm run db:seed
  ```
- Sign in once via Google OAuth with your administrator email, then promote your user row to the `admin` role in PostgreSQL (or adapt `packages/database/src/seed-demo.ts` for your real university, college, branches, semesters, sections, and subjects).
- Once signed in as Admin, use `/admin/users` to grant HOD branch access and manage academic structures.

---

## L. Privacy Policy, Terms, Backups & Production Security

- Publish a **Privacy Policy** and **Terms of Service** URL (required by Google OAuth verification, Meta WhatsApp, and Google Play).
- Enable automated daily PostgreSQL backups and S3/R2 bucket versioning/lifecycle rules.
- Keep `NODE_ENV=production` and a strong random `OTP_HMAC_SECRET` (`openssl rand -hex 32`).

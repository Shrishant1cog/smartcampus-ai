# SmartCampus AI — Production Deployment Guide

This guide walks through deploying all three runtime services (`apps/web`, `apps/api`, `services/ai`) plus PostgreSQL and private object storage.

---

## 1. Architecture Overview

- **`apps/web` (Next.js 16):** Deploy on **Vercel**, **Cloudflare**, or any Node.js container host.
- **`apps/api` (Express 5 + TypeScript):** Deploy as a persistent Node.js service (**Render**, **Railway**, **Fly.io**, or **AWS ECS**) — needs persistent process for the 15-minute event reminder scheduler (`startReminderScheduler`).
- **`services/ai` (Python 3.13 FastAPI):** Deploy as a private/internal service alongside `apps/api` (needs `AI_PROVIDER=gemini`, `AI_MODEL`, `AI_API_KEY`).
- **PostgreSQL:** Managed PostgreSQL 15+ (Neon, Supabase, Render, RDS).
- **Object Storage:** Private AWS S3 or Cloudflare R2 bucket (`STORAGE_DRIVER=s3`).

---

## 2. Step-by-Step Deployment Order

### Step 1: Provision Database & Apply Migrations

1. Create a managed PostgreSQL database and copy its `DATABASE_URL`.
2. From a machine or CI runner with `DATABASE_URL` set:
   ```bash
   npx prisma migrate deploy --schema packages/database/prisma/schema.prisma
   npm run db:seed --workspace @smartcampus/database
   ```

### Step 2: Deploy `services/ai` (Python FastAPI)

1. Build/run command:
   ```bash
   pip install -e services/ai
   uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
2. Environment variables:
   - `AI_SERVICE_HOST=0.0.0.0`
   - `AI_SERVICE_PORT=8000`
   - `AI_PROVIDER=gemini`
   - `AI_MODEL=gemini-2.5-flash`
   - `AI_API_KEY=<your-gemini-key>`
3. Health check: `GET /health`.

### Step 3: Deploy `apps/api` (Node.js Express)

1. Build command:
   ```bash
   npm ci
   npm run build:solution
   ```
2. Start command:
   ```bash
   node apps/api/dist/index.js
   ```
3. Required environment variables:
   - `NODE_ENV=production`
   - `API_HOST=0.0.0.0`
   - `API_PORT=4000`
   - `WEB_ORIGIN=https://app.yourdomain.com`
   - `DATABASE_URL=<postgres-url>`
   - `AI_SERVICE_URL=<internal-or-https-url-to-services-ai>`
   - `AI_CREDENTIALS_ENCRYPTION_KEY=<random-64-hex-chars>`
   - `AI_ALLOW_LOCAL_OLLAMA=false`
   - Optional bootstrap fallback: `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY` (not required when configured in `/admin/settings/ai`)
   - `GOOGLE_CLIENT_ID=<id>`
   - `GOOGLE_CLIENT_SECRET=<secret>`
   - `GOOGLE_REDIRECT_URI=https://api.yourdomain.com/auth/google/callback`
   - `OTP_HMAC_SECRET=<random-64-hex-chars>`
   - `STORAGE_DRIVER=s3`
   - `STORAGE_S3_BUCKET=<bucket>`
   - `STORAGE_S3_REGION=<region>`
   - `STORAGE_S3_ENDPOINT=<optional-r2-endpoint>`
   - `AWS_ACCESS_KEY_ID=<key>`
   - `AWS_SECRET_ACCESS_KEY=<secret>`
   - Optional live WhatsApp: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`
   - Optional live FCM: `FCM_SERVICE_ACCOUNT_JSON`
4. Health check: `GET /health`.

### Step 4: Deploy `apps/web` (Next.js)

1. Set `NEXT_PUBLIC_API_BASE_URL=https://api.yourdomain.com` at **build time** and runtime.
2. Build & start:
   ```bash
   npm ci
   npm run build
   npm run start --workspace @smartcampus/web
   ```

### Step 5: Build Signed Android Release (`apps/mobile`)

```bash
cd apps/mobile
flutter build apk --release --dart-define=API_BASE_URL=https://api.yourdomain.com
# Or Play Store bundle:
flutter build appbundle --release --dart-define=API_BASE_URL=https://api.yourdomain.com
```

---

## 3. Post-Deployment Smoke Checks

1. `curl https://api.yourdomain.com/health` returns `{"ok":true,...}`.
2. Open `https://app.yourdomain.com` and complete Google OAuth sign-in.
3. Upload a sample PDF in `/notes` and confirm AI classification and inline PDF viewing work.
4. Confirm Meta webhook verification succeeds (`GET https://api.yourdomain.com/webhooks/whatsapp`).

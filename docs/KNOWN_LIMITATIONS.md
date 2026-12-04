# SmartCampus AI — Known Limitations

1. **External Integrations Without Live Cloud Credentials in Local Environment:**
   - **WhatsApp Cloud API (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`):** Webhook signature verification, deduplication, and command routing are verified in automated DB tests using adapters, but live Meta Cloud API delivery is not configured in `.env`.
   - **Firebase Cloud Messaging (`FCM_SERVICE_ACCOUNT_JSON` / `FCM_PROJECT_ID`):** Push dispatch falls back to `NoopPushNotificationAdapter` until Firebase service-account credentials are configured.
   - **AI Providers:** Multi-provider AES-256-GCM storage, 13-category error classification, priority/health-aware key rotation, `Retry-After` cooldowns, and fallback are verified in mocked unit/DB tests; live LLM calls depend on the admin configuring a real provider API key in `/admin/settings/ai`.
2. **Rate Limiting Scope:**
   - WhatsApp webhook message ID deduplication is now persisted atomically in PostgreSQL (`whatsapp_webhook_events`), safe across restarts and multiple API instances.
   - Global HTTP rate limiting is not yet backed by Redis; production deployments behind a reverse proxy should add edge/reverse-proxy rate limiting or a Redis store.
3. **Physical Android Device Testing:**
   - `flutter analyze`, `flutter test`, `assembleDebug`, and `assembleRelease` (`48.7 MB`) succeeded locally, but runtime testing on a physical Android device or emulator requires connecting a target device (`adb devices`).
4. **Untracked Local Google OAuth Secret JSON:**
   - `client_secret_*.json` remains untracked and git-ignored on local disk; it must be rotated in Google Cloud Console and deleted before production deployment.
5. **HTTPS & Cleartext Local Dev:**
   - Local development runs over HTTP (`localhost:3000`, `localhost:4000`, `10.0.2.2:4000`). Production deployments must terminate TLS at the reverse proxy and enforce HTTPS origins.

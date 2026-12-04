-- Multi-Provider AI Engine & Admin Configuration

CREATE TABLE IF NOT EXISTS "ai_provider_configs" (
  "id" TEXT NOT NULL,
  "provider_type" TEXT NOT NULL,
  "display_name" TEXT NOT NULL,
  "base_url" TEXT,
  "organization_id" TEXT,
  "default_model_id" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT false,
  "is_verified" BOOLEAN NOT NULL DEFAULT false,
  "last_tested_at" TIMESTAMP(3),
  "last_test_status" TEXT,
  "last_test_error" TEXT,
  "last_latency_ms" INTEGER,
  "created_by_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ai_provider_configs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ai_provider_configs_provider_type_is_active_idx"
  ON "ai_provider_configs"("provider_type", "is_active");

ALTER TABLE "ai_provider_configs"
  ADD CONSTRAINT "ai_provider_configs_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "ai_provider_keys" (
  "id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "encrypted_secret" TEXT NOT NULL,
  "masked_key" TEXT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "health_status" TEXT NOT NULL DEFAULT 'unknown',
  "last_used_at" TIMESTAMP(3),
  "last_error" TEXT,
  "rate_limited_until" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ai_provider_keys_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ai_provider_keys_provider_id_is_active_idx"
  ON "ai_provider_keys"("provider_id", "is_active");

ALTER TABLE "ai_provider_keys"
  ADD CONSTRAINT "ai_provider_keys_provider_id_fkey"
  FOREIGN KEY ("provider_id") REFERENCES "ai_provider_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "ai_model_configs" (
  "id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "model_id" TEXT NOT NULL,
  "display_name" TEXT NOT NULL,
  "capabilities" JSONB NOT NULL,
  "context_window" INTEGER,
  "is_available" BOOLEAN NOT NULL DEFAULT true,
  "is_enabled" BOOLEAN NOT NULL DEFAULT true,
  "is_manual" BOOLEAN NOT NULL DEFAULT false,
  "last_tested_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ai_model_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ai_model_configs_provider_id_model_id_key"
  ON "ai_model_configs"("provider_id", "model_id");
CREATE INDEX IF NOT EXISTS "ai_model_configs_provider_id_is_enabled_idx"
  ON "ai_model_configs"("provider_id", "is_enabled");

ALTER TABLE "ai_model_configs"
  ADD CONSTRAINT "ai_model_configs_provider_id_fkey"
  FOREIGN KEY ("provider_id") REFERENCES "ai_provider_configs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "ai_task_routes" (
  "id" TEXT NOT NULL,
  "task_type" TEXT NOT NULL,
  "is_enabled" BOOLEAN NOT NULL DEFAULT true,
  "primary_provider_id" TEXT,
  "primary_model_id" TEXT,
  "fallback_order" JSONB NOT NULL DEFAULT '[]',
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ai_task_routes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ai_task_routes_task_type_key"
  ON "ai_task_routes"("task_type");

CREATE TABLE IF NOT EXISTS "ai_usage_logs" (
  "id" TEXT NOT NULL,
  "provider_id" TEXT,
  "provider_type" TEXT NOT NULL,
  "model_id" TEXT NOT NULL,
  "task_type" TEXT NOT NULL,
  "key_id" TEXT,
  "success" BOOLEAN NOT NULL,
  "is_fallback" BOOLEAN NOT NULL DEFAULT false,
  "is_rate_limit" BOOLEAN NOT NULL DEFAULT false,
  "latency_ms" INTEGER NOT NULL,
  "input_tokens" INTEGER,
  "output_tokens" INTEGER,
  "error_code" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ai_usage_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ai_usage_logs_provider_type_created_at_idx"
  ON "ai_usage_logs"("provider_type", "created_at");
CREATE INDEX IF NOT EXISTS "ai_usage_logs_task_type_created_at_idx"
  ON "ai_usage_logs"("task_type", "created_at");

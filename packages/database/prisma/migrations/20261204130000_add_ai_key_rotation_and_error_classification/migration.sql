-- DropIndex
DROP INDEX IF EXISTS "ai_provider_keys_provider_id_is_active_idx";

-- AlterTable
ALTER TABLE "ai_provider_configs" ADD COLUMN     "billing_blocked_until" TIMESTAMP(3),
ADD COLUMN     "provider_cooldown_until" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ai_provider_keys" ADD COLUMN     "cooldown_until" TIMESTAMP(3),
ADD COLUMN     "failure_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "last_error_category" TEXT,
ADD COLUMN     "last_failure_at" TIMESTAMP(3),
ADD COLUMN     "last_success_at" TIMESTAMP(3),
ADD COLUMN     "priority" INTEGER NOT NULL DEFAULT 100;

-- AlterTable
ALTER TABLE "ai_usage_logs" ADD COLUMN     "error_category" TEXT,
ADD COLUMN     "request_id" TEXT;

-- CreateIndex
CREATE INDEX "ai_provider_keys_provider_id_is_active_priority_idx" ON "ai_provider_keys"("provider_id", "is_active", "priority");

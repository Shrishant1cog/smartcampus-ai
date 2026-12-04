-- CreateTable
CREATE TABLE "whatsapp_webhook_events" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "from_phone" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_webhook_events_message_id_key" ON "whatsapp_webhook_events"("message_id");

-- CreateIndex
CREATE INDEX "whatsapp_webhook_events_processed_at_idx" ON "whatsapp_webhook_events"("processed_at");

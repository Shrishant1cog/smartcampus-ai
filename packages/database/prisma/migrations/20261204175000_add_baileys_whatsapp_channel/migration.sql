-- CreateTable
CREATE TABLE "whatsapp_auth_states" (
    "id" TEXT NOT NULL,
    "account_key" TEXT NOT NULL,
    "key_type" TEXT NOT NULL,
    "key_id" TEXT NOT NULL,
    "encrypted_data" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_auth_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_channel_configs" (
    "id" TEXT NOT NULL,
    "account_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'disconnected',
    "connected_phone" TEXT,
    "connected_jid" TEXT,
    "groups_enabled" BOOLEAN NOT NULL DEFAULT false,
    "reconnect_attempts" INTEGER NOT NULL DEFAULT 0,
    "last_connected_at" TIMESTAMP(3),
    "last_disconnected_at" TIMESTAMP(3),
    "last_error" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_channel_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_allowed_groups" (
    "id" TEXT NOT NULL,
    "group_jid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "added_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_allowed_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_message_logs" (
    "id" TEXT NOT NULL,
    "message_id" TEXT,
    "direction" TEXT NOT NULL,
    "chat_type" TEXT NOT NULL,
    "sender_masked" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error_summary" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_message_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "whatsapp_auth_states_account_key_idx" ON "whatsapp_auth_states"("account_key");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_auth_states_account_key_key_type_key_id_key" ON "whatsapp_auth_states"("account_key", "key_type", "key_id");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_channel_configs_account_key_key" ON "whatsapp_channel_configs"("account_key");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_allowed_groups_group_jid_key" ON "whatsapp_allowed_groups"("group_jid");

-- CreateIndex
CREATE INDEX "whatsapp_message_logs_created_at_idx" ON "whatsapp_message_logs"("created_at");

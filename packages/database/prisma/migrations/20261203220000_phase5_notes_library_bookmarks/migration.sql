-- CreateTable
CREATE TABLE "file_bookmarks" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "file_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_bookmarks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "file_bookmarks_user_id_idx" ON "file_bookmarks"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "file_bookmarks_user_id_file_id_key" ON "file_bookmarks"("user_id", "file_id");

-- AddForeignKey
ALTER TABLE "file_bookmarks" ADD CONSTRAINT "file_bookmarks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_bookmarks" ADD CONSTRAINT "file_bookmarks_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

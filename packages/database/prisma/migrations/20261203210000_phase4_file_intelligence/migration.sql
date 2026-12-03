-- AlterEnum
ALTER TYPE "FileStatus" ADD VALUE 'needs_review';

-- AlterTable
ALTER TABLE "files"
ADD COLUMN "generated_name" TEXT,
ADD COLUMN "sha256" TEXT,
ADD COLUMN "branch_id" TEXT,
ADD COLUMN "semester_id" TEXT,
ADD COLUMN "subject_id" TEXT,
ADD COLUMN "module_name" TEXT,
ADD COLUMN "category" TEXT,
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "parent_file_id" TEXT,
ADD COLUMN "reviewed_by_id" TEXT,
ADD COLUMN "reviewed_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "file_ai_results"
ADD COLUMN "is_academic_relevant" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "module_name" TEXT,
ADD COLUMN "generated_filename" TEXT,
ADD COLUMN "pages_analyzed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "total_pages" INTEGER,
ADD COLUMN "summary" TEXT;

-- CreateIndex
CREATE INDEX "files_sha256_branch_id_idx" ON "files"("sha256", "branch_id");

-- CreateIndex
CREATE INDEX "files_subject_id_idx" ON "files"("subject_id");

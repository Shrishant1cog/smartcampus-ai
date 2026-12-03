-- AlterTable
ALTER TABLE "student_profiles"
ADD COLUMN "university_id" TEXT NOT NULL,
ADD COLUMN "college_id" TEXT NOT NULL;

-- CreateIndex
CREATE INDEX "student_profiles_college_id_idx" ON "student_profiles"("college_id");

-- CreateIndex
CREATE INDEX "student_profiles_university_id_idx" ON "student_profiles"("university_id");

-- AddForeignKey
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_university_id_fkey" FOREIGN KEY ("university_id") REFERENCES "universities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_college_id_fkey" FOREIGN KEY ("college_id") REFERENCES "colleges"("id") ON DELETE CASCADE ON UPDATE CASCADE;

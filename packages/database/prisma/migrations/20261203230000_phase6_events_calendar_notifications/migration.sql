-- Phase 6: Events, Expiry, Calendar, Timetable Versioning & Notifications

ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'hackathon';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'workshop';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'seminar';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'internal_exam';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'unit_test';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'lab_exam';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'semester_exam';
ALTER TYPE "EventType" ADD VALUE IF NOT EXISTS 'timetable_change';

CREATE TYPE "EventStatus" AS ENUM ('draft', 'pending_approval', 'published', 'expired', 'cancelled');

CREATE TYPE "NotificationType" AS ENUM (
  'event_reminder',
  'event_update',
  'timetable_change',
  'assignment_due',
  'exam_alert',
  'teacher_instruction',
  'announcement',
  'system'
);

ALTER TABLE "events"
  ADD COLUMN IF NOT EXISTS "status" "EventStatus" NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS "semester_id" TEXT,
  ADD COLUMN IF NOT EXISTS "location" TEXT,
  ADD COLUMN IF NOT EXISTS "organizer" TEXT,
  ADD COLUMN IF NOT EXISTS "is_postponed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "approved_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "events_status_expires_at_idx" ON "events"("status", "expires_at");
CREATE INDEX IF NOT EXISTS "events_semester_id_idx" ON "events"("semester_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'events_semester_id_fkey'
  ) THEN
    ALTER TABLE "events"
      ADD CONSTRAINT "events_semester_id_fkey"
      FOREIGN KEY ("semester_id") REFERENCES "semesters"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'events_approved_by_id_fkey'
  ) THEN
    ALTER TABLE "events"
      ADD CONSTRAINT "events_approved_by_id_fkey"
      FOREIGN KEY ("approved_by_id") REFERENCES "users"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "timetable_versions" (
  "id" TEXT NOT NULL,
  "branch_id" TEXT NOT NULL,
  "section_id" TEXT NOT NULL,
  "semester_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "source_file_id" TEXT,
  "status" "ApprovalStatus" NOT NULL DEFAULT 'approved',
  "notes" TEXT,
  "created_by_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "timetable_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "timetable_versions_section_id_version_key"
  ON "timetable_versions"("section_id", "version");
CREATE INDEX IF NOT EXISTS "timetable_versions_branch_id_section_id_idx"
  ON "timetable_versions"("branch_id", "section_id");

ALTER TABLE "timetable_versions"
  ADD CONSTRAINT "timetable_versions_branch_id_fkey"
  FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "timetable_versions"
  ADD CONSTRAINT "timetable_versions_section_id_fkey"
  FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "timetable_versions"
  ADD CONSTRAINT "timetable_versions_semester_id_fkey"
  FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "timetable_versions"
  ADD CONSTRAINT "timetable_versions_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "notifications" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "type" "NotificationType" NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "branch_id" TEXT,
  "semester_id" TEXT,
  "section_id" TEXT,
  "event_id" TEXT,
  "metadata" JSONB,
  "read_at" TIMESTAMP(3),
  "sent_push_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "notifications_user_id_read_at_created_at_idx"
  ON "notifications"("user_id", "read_at", "created_at");
CREATE INDEX IF NOT EXISTS "notifications_event_id_idx"
  ON "notifications"("event_id");

ALTER TABLE "notifications"
  ADD CONSTRAINT "notifications_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notifications"
  ADD CONSTRAINT "notifications_event_id_fkey"
  FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "notification_preferences" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "event_reminder_hours" INTEGER NOT NULL DEFAULT 24,
  "push_enabled" BOOLEAN NOT NULL DEFAULT true,
  "fcm_token" TEXT,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "notification_preferences_user_id_key"
  ON "notification_preferences"("user_id");

ALTER TABLE "notification_preferences"
  ADD CONSTRAINT "notification_preferences_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

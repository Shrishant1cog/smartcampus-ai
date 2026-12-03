export const EVENT_TYPES = [
  "academic",
  "assignment",
  "exam",
  "holiday",
  "announcement",
  "hackathon",
  "workshop",
  "seminar",
  "internal_exam",
  "unit_test",
  "lab_exam",
  "semester_exam",
  "timetable_change",
] as const;

export type EventTypeDto = (typeof EVENT_TYPES)[number];

export const EVENT_STATUSES = [
  "draft",
  "pending_approval",
  "published",
  "expired",
  "cancelled",
] as const;

export type EventStatusDto = (typeof EVENT_STATUSES)[number];

export interface EventDto {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly type: EventTypeDto;
  readonly status: EventStatusDto;
  readonly branchId: string;
  readonly semesterId: string | null;
  readonly subjectId: string | null;
  readonly sectionId: string | null;
  readonly location: string | null;
  readonly organizer: string | null;
  readonly isPostponed: boolean;
  readonly startsAt: string;
  readonly endsAt: string | null;
  readonly expiresAt: string | null;
  readonly isExpired: boolean;
  readonly createdById: string;
  readonly approvedById: string | null;
  readonly approvedAt: string | null;
  readonly subject: {
    readonly id: string;
    readonly name: string;
    readonly code: string;
    readonly colorSlotId: string;
  } | null;
}

export const NOTIFICATION_TYPES = [
  "event_reminder",
  "event_update",
  "timetable_change",
  "assignment_due",
  "exam_alert",
  "teacher_instruction",
  "announcement",
  "system",
] as const;

export type NotificationTypeDto = (typeof NOTIFICATION_TYPES)[number];

export interface NotificationDto {
  readonly id: string;
  readonly userId: string;
  readonly type: NotificationTypeDto;
  readonly title: string;
  readonly body: string;
  readonly branchId: string | null;
  readonly semesterId: string | null;
  readonly sectionId: string | null;
  readonly eventId: string | null;
  readonly readAt: string | null;
  readonly createdAt: string;
}

export interface NotificationPreferenceDto {
  readonly eventReminderHours: number;
  readonly pushEnabled: boolean;
  readonly hasFcmToken: boolean;
}

export interface TimetableVersionDto {
  readonly id: string;
  readonly branchId: string;
  readonly sectionId: string;
  readonly semesterId: string;
  readonly version: number;
  readonly sourceFileId: string | null;
  readonly status: "pending" | "approved" | "rejected";
  readonly notes: string | null;
  readonly createdById: string;
  readonly createdAt: string;
}

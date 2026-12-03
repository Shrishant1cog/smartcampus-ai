/**
 * Shared academic core & timetable contracts (Phase 3).
 *
 * Timetable cells expose the subject name and server-owned color slot only —
 * room numbers are never included in timetable payloads (AGENTS.md §8).
 */

export interface ColorSlotDto {
  readonly id?: string;
  readonly slot: number;
  readonly name: string;
  readonly hexColor: string;
}

export interface BranchDto {
  readonly id: string;
  readonly collegeId: string;
  readonly name: string;
  readonly code: string;
}

export interface SemesterDto {
  readonly id: string;
  readonly branchId: string;
  readonly name: string;
  readonly code: string;
  readonly academicYear: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly isActive: boolean;
}

export interface SectionDto {
  readonly id: string;
  readonly branchId: string;
  readonly semesterId: string;
  readonly name: string;
  readonly code: string | null;
  readonly capacity: number | null;
}

export interface SubjectDto {
  readonly id: string;
  readonly branchId: string;
  readonly semesterId: string | null;
  readonly code: string;
  readonly name: string;
  readonly colorSlot: ColorSlotDto;
}

/**
 * A single timetable cell as returned to Web, Mobile, and WhatsApp.
 * Deliberately omits `room` (AGENTS.md §8).
 */
export interface TimetableCellDto {
  readonly id: string;
  readonly sectionId: string;
  readonly subjectId: string;
  readonly teacherId: string | null;
  readonly semesterId: string;
  readonly dayOfWeek: number;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly subject: {
    readonly id: string;
    readonly name: string;
    readonly code: string;
    readonly colorSlot: ColorSlotDto;
  };
}

export interface CurrentAndNextClassPayload {
  readonly currentClass: TimetableCellDto | null;
  readonly nextClass: TimetableCellDto | null;
}

export interface CreateBranchRequest {
  readonly collegeId: string;
  readonly name: string;
  readonly code: string;
}

export interface CreateSemesterRequest {
  readonly branchId: string;
  readonly name: string;
  readonly code: string;
  readonly academicYear: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly isActive?: boolean;
}

export interface CreateSectionRequest {
  readonly branchId: string;
  readonly semesterId: string;
  readonly name: string;
  readonly code?: string;
  readonly capacity?: number;
}

export interface CreateSubjectRequest {
  readonly branchId: string;
  readonly semesterId?: string;
  readonly code: string;
  readonly name: string;
  readonly colorSlotId?: string;
}

export interface CreateTimetableEntryRequest {
  readonly sectionId: string;
  readonly subjectId: string;
  readonly teacherId?: string;
  readonly dayOfWeek: number;
  readonly startsAt: string;
  readonly endsAt: string;
  /** Stored administratively; never returned in timetable cells. */
  readonly room?: string;
}

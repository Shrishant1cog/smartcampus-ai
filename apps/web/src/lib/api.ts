import type {
  AcademicCatalogPayload,
  AccountStatus,
  AdminUserSummary,
  ApiResult,
  AuthMePayload,
  CurrentAndNextClassPayload,
  EventDto,
  EventTypeDto,
  FileIngestionOutcomePayload,
  FileRecordDto,
  FileReviewDecisionRequest,
  HealthPayload,
  LibraryResourceDto,
  NotificationDto,
  NotificationPreferenceDto,
  OtpChannel,
  PendingStudentVerificationItem,
  PendingTeacherApprovalItem,
  RelevantResourcesPayload,
  StudentRegistrationPayload,
  StudentRegistrationRequest,
  TeacherAccessStatusPayload,
  TimetableCellDto,
  TimetableVersionDto,
  UpdateResourceMetadataRequest,
  UserRole,
  WhatsAppLinkRequestResponse,
  WhatsAppLinkVerifyResponse,
  WhatsAppUnlinkResponse,
} from "@smartcampus/contracts";

export function apiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:4000";
}

export function googleSignInUrl(): string {
  return `${apiBaseUrl()}/auth/google/start?surface=web`;
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const response = await fetch(`${apiBaseUrl()}${path}`, {
      ...init,
      credentials: "include",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    return (await response.json()) as ApiResult<T>;
  } catch {
    return {
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Unable to reach the SmartCampus API" },
    };
  }
}

export async function fetchApiHealth(signal?: AbortSignal): Promise<HealthPayload | null> {
  try {
    const response = await fetch(`${apiBaseUrl()}/health`, { signal, cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as HealthPayload;
  } catch {
    return null;
  }
}

export function fetchCurrentUser(): Promise<ApiResult<AuthMePayload>> {
  return apiRequest<AuthMePayload>("/auth/me");
}

export function logoutSession(): Promise<ApiResult<{ revokedCount: number }>> {
  return apiRequest<{ revokedCount: number }>("/auth/logout", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function fetchOnboardingCatalog(): Promise<ApiResult<AcademicCatalogPayload>> {
  return apiRequest<AcademicCatalogPayload>("/onboarding/catalog");
}

export function fetchStudentRegistrationStatus(): Promise<ApiResult<StudentRegistrationPayload>> {
  return apiRequest<StudentRegistrationPayload>("/students/registration-status");
}

export function submitStudentRegistration(
  body: StudentRegistrationRequest,
): Promise<ApiResult<StudentRegistrationPayload>> {
  return apiRequest<StudentRegistrationPayload>("/students/register", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function fetchTeacherAccessStatus(): Promise<ApiResult<TeacherAccessStatusPayload>> {
  return apiRequest<TeacherAccessStatusPayload>("/teachers/access-status");
}

export function submitTeacherAccessRequest(branchId: string): Promise<ApiResult<unknown>> {
  return apiRequest<unknown>("/teachers/request-access", {
    method: "POST",
    body: JSON.stringify({ branchId }),
  });
}

export function requestWhatsAppOtp(
  phoneNumber: string,
  channel: OtpChannel,
): Promise<ApiResult<WhatsAppLinkRequestResponse>> {
  return apiRequest<WhatsAppLinkRequestResponse>("/auth/whatsapp/link/request", {
    method: "POST",
    body: JSON.stringify({ phoneNumber, channel }),
  });
}

export function verifyWhatsAppOtp(
  verificationId: string,
  otp: string,
): Promise<ApiResult<WhatsAppLinkVerifyResponse>> {
  return apiRequest<WhatsAppLinkVerifyResponse>("/auth/whatsapp/link/verify", {
    method: "POST",
    body: JSON.stringify({ verificationId, otp }),
  });
}

export function unlinkWhatsApp(): Promise<ApiResult<WhatsAppUnlinkResponse>> {
  return apiRequest<WhatsAppUnlinkResponse>("/auth/whatsapp/unlink", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function fetchPendingStudentVerifications(): Promise<
  ApiResult<{ items: PendingStudentVerificationItem[] }>
> {
  return apiRequest<{ items: PendingStudentVerificationItem[] }>("/approvals/students");
}

export function verifyStudentEnrollment(enrollmentId: string): Promise<ApiResult<unknown>> {
  return apiRequest<unknown>(`/approvals/students/${enrollmentId}/verify`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function rejectStudentEnrollment(
  enrollmentId: string,
  reason?: string,
): Promise<ApiResult<unknown>> {
  return apiRequest<unknown>(`/approvals/students/${enrollmentId}/reject`, {
    method: "POST",
    body: JSON.stringify(reason ? { reason } : {}),
  });
}

export function fetchPendingTeacherApprovals(): Promise<
  ApiResult<{ items: PendingTeacherApprovalItem[] }>
> {
  return apiRequest<{ items: PendingTeacherApprovalItem[] }>("/approvals/teachers");
}

export function approveTeacherRequest(approvalId: string): Promise<ApiResult<unknown>> {
  return apiRequest<unknown>(`/approvals/teachers/${approvalId}/approve`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function rejectTeacherRequest(
  approvalId: string,
  reason?: string,
): Promise<ApiResult<unknown>> {
  return apiRequest<unknown>(`/approvals/teachers/${approvalId}/reject`, {
    method: "POST",
    body: JSON.stringify(reason ? { reason } : {}),
  });
}

export function fetchAdminUsers(): Promise<ApiResult<{ users: AdminUserSummary[] }>> {
  return apiRequest<{ users: AdminUserSummary[] }>("/admin/users");
}

export function updateAdminUserRole(userId: string, role: UserRole): Promise<ApiResult<unknown>> {
  return apiRequest<unknown>(`/admin/users/${userId}/role`, {
    method: "PATCH",
    body: JSON.stringify({ role }),
  });
}

export function updateAdminUserStatus(
  userId: string,
  accountStatus: AccountStatus,
): Promise<ApiResult<unknown>> {
  return apiRequest<unknown>(`/admin/users/${userId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ accountStatus }),
  });
}

export function updateAdminHodBranches(
  userId: string,
  branchIds: string[],
): Promise<ApiResult<unknown>> {
  return apiRequest<unknown>(`/admin/users/${userId}/hod-branches`, {
    method: "PUT",
    body: JSON.stringify({ branchIds }),
  });
}

export function fetchTimetable(): Promise<ApiResult<{ entries: TimetableCellDto[] }>> {
  return apiRequest<{ entries: TimetableCellDto[] }>("/timetable");
}

export function fetchCurrentAndNextClass(): Promise<ApiResult<CurrentAndNextClassPayload>> {
  return apiRequest<CurrentAndNextClassPayload>("/timetable/now");
}

export function fetchRelevantResources(): Promise<ApiResult<RelevantResourcesPayload>> {
  return apiRequest<RelevantResourcesPayload>("/library/relevant");
}

export function fetchLibraryResources(
  params: {
    q?: string;
    branchId?: string;
    semesterId?: string;
    subjectId?: string;
    bookmarked?: boolean;
  } = {},
): Promise<ApiResult<{ resources: LibraryResourceDto[] }>> {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.branchId) sp.set("branchId", params.branchId);
  if (params.semesterId) sp.set("semesterId", params.semesterId);
  if (params.subjectId) sp.set("subjectId", params.subjectId);
  if (params.bookmarked) sp.set("bookmarked", "true");
  const qs = sp.toString();
  return apiRequest<{ resources: LibraryResourceDto[] }>(`/library/resources${qs ? `?${qs}` : ""}`);
}

export async function uploadAcademicFile(
  file: File,
  branchId?: string,
): Promise<ApiResult<FileIngestionOutcomePayload>> {
  try {
    const form = new FormData();
    form.append("file", file);
    if (branchId) form.append("branchId", branchId);
    const response = await fetch(`${apiBaseUrl()}/files/upload`, {
      method: "POST",
      credentials: "include",
      body: form,
    });
    return (await response.json()) as ApiResult<FileIngestionOutcomePayload>;
  } catch {
    return {
      ok: false,
      error: { code: "INTERNAL_ERROR", message: "Unable to upload file to the SmartCampus API" },
    };
  }
}

export function toggleBookmarkResource(
  fileId: string,
  bookmark: boolean,
): Promise<ApiResult<{ bookmarked: boolean; fileId: string }>> {
  return apiRequest<{ bookmarked: boolean; fileId: string }>(
    `/library/resources/${fileId}/bookmark`,
    {
      method: bookmark ? "POST" : "DELETE",
      body: bookmark ? JSON.stringify({}) : undefined,
    },
  );
}

export function updateResourceMetadata(
  fileId: string,
  body: UpdateResourceMetadataRequest,
): Promise<ApiResult<{ resource: LibraryResourceDto }>> {
  return apiRequest<{ resource: LibraryResourceDto }>(`/library/resources/${fileId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function fetchFileReviewQueue(): Promise<ApiResult<{ files: FileRecordDto[] }>> {
  return apiRequest<{ files: FileRecordDto[] }>("/files/review-queue");
}

export function decideReviewFile(
  fileId: string,
  body: FileReviewDecisionRequest,
): Promise<ApiResult<{ file: FileRecordDto }>> {
  return apiRequest<{ file: FileRecordDto }>(`/files/${fileId}/decide`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function authenticatedFileContentUrl(fileId: string): string {
  return `${apiBaseUrl()}/files/${fileId}/content`;
}

export function fetchEvents(params?: {
  type?: EventTypeDto;
  branchId?: string;
  semesterId?: string;
  limit?: number;
  includeUnpublished?: boolean;
}): Promise<ApiResult<{ events: EventDto[] }>> {
  const sp = new URLSearchParams();
  if (params?.type) sp.set("type", params.type);
  if (params?.branchId) sp.set("branchId", params.branchId);
  if (params?.semesterId) sp.set("semesterId", params.semesterId);
  if (params?.limit) sp.set("limit", String(params.limit));
  if (params?.includeUnpublished) sp.set("includeUnpublished", "true");
  const qs = sp.toString();
  return apiRequest<{ events: EventDto[] }>(`/events${qs ? `?${qs}` : ""}`);
}

export function fetchCalendarEvents(params?: {
  from?: string;
  to?: string;
  type?: EventTypeDto;
}): Promise<ApiResult<{ events: EventDto[]; byDate: Record<string, EventDto[]> }>> {
  const sp = new URLSearchParams();
  if (params?.from) sp.set("from", params.from);
  if (params?.to) sp.set("to", params.to);
  if (params?.type) sp.set("type", params.type);
  const qs = sp.toString();
  return apiRequest<{ events: EventDto[]; byDate: Record<string, EventDto[]> }>(
    `/events/calendar${qs ? `?${qs}` : ""}`,
  );
}

export function fetchEventHistory(): Promise<ApiResult<{ events: EventDto[] }>> {
  return apiRequest<{ events: EventDto[] }>("/events/history");
}

export function createEvent(body: {
  title: string;
  description?: string;
  type: EventTypeDto;
  status?: "draft" | "pending_approval" | "published";
  branchId: string;
  semesterId?: string;
  subjectId?: string;
  sectionId?: string;
  location?: string;
  organizer?: string;
  startsAt: string;
  endsAt?: string;
  expiresAt?: string;
}): Promise<ApiResult<{ event: EventDto }>> {
  return apiRequest<{ event: EventDto }>("/events", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateEvent(
  id: string,
  body: {
    title?: string;
    isPostponed?: boolean;
    startsAt?: string;
    endsAt?: string | null;
    status?: "draft" | "pending_approval" | "published" | "expired" | "cancelled";
  },
): Promise<ApiResult<{ event: EventDto }>> {
  return apiRequest<{ event: EventDto }>(`/events/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function approveEvent(id: string): Promise<ApiResult<{ event: EventDto }>> {
  return apiRequest<{ event: EventDto }>(`/events/${id}/approve`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function fetchNotifications(
  unreadOnly = false,
  limit = 50,
): Promise<ApiResult<{ notifications: NotificationDto[]; unreadCount: number }>> {
  const sp = new URLSearchParams();
  if (unreadOnly) sp.set("unreadOnly", "true");
  sp.set("limit", String(limit));
  return apiRequest<{ notifications: NotificationDto[]; unreadCount: number }>(
    `/notifications?${sp.toString()}`,
  );
}

export function markNotificationRead(
  id: string,
): Promise<ApiResult<{ notification: NotificationDto }>> {
  return apiRequest<{ notification: NotificationDto }>(`/notifications/${id}/read`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function markAllNotificationsRead(): Promise<ApiResult<{ updatedCount: number }>> {
  return apiRequest<{ updatedCount: number }>("/notifications/read-all", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function fetchNotificationPreferences(): Promise<
  ApiResult<{ preferences: NotificationPreferenceDto }>
> {
  return apiRequest<{ preferences: NotificationPreferenceDto }>("/notifications/preferences");
}

export function updateNotificationPreferences(body: {
  eventReminderHours?: number;
  pushEnabled?: boolean;
}): Promise<ApiResult<{ preferences: NotificationPreferenceDto }>> {
  return apiRequest<{ preferences: NotificationPreferenceDto }>("/notifications/preferences", {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export function fetchTimetableVersions(
  sectionId: string,
): Promise<ApiResult<{ versions: TimetableVersionDto[] }>> {
  return apiRequest<{ versions: TimetableVersionDto[] }>(
    `/timetable/versions?sectionId=${encodeURIComponent(sectionId)}`,
  );
}

export function createTimetableVersion(body: {
  sectionId: string;
  notes?: string;
  notifyStudents?: boolean;
}): Promise<ApiResult<{ version: TimetableVersionDto }>> {
  return apiRequest<{ version: TimetableVersionDto }>("/timetable/versions", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

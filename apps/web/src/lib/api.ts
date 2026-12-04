import type {
  AcademicCatalogPayload,
  AccountStatus,
  AdminTelemetryPayload,
  AdminUserSummary,
  AdminWhatsAppStatusPayload,
  AiCapabilities,
  AiConnectionTestResultDto,
  AiFallbackTargetDto,
  AiOverviewPayload,
  AiProviderType,
  AiTaskType,
  ApiResult,
  AuthMePayload,
  CurrentAndNextClassPayload,
  EventDto,
  EventTypeDto,
  FileIngestionOutcomePayload,
  FileRecordDto,
  FileReviewDecisionRequest,
  ForgotPasswordPayload,
  ForgotPasswordRequest,
  HealthPayload,
  LibraryResourceDto,
  NotificationDto,
  NotificationPreferenceDto,
  OtpChannel,
  PasswordAuthPayload,
  PasswordLoginRequest,
  PasswordRegisterRequest,
  PendingStudentVerificationItem,
  PendingTeacherApprovalItem,
  RelevantResourcesPayload,
  ResetPasswordPayload,
  ResetPasswordRequest,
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
  return process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000";
}

export function googleSignInUrl(): string {
  return `${apiBaseUrl()}/auth/google/start?surface=web`;
}

export async function prepareGoogleSignIn(): Promise<string> {
  try {
    const res = await fetch("/api/auth/start", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (res.ok) {
      const json = (await res.json()) as {
        ok?: boolean;
        data?: { authorizationUrl?: string };
      };
      if (json.ok && json.data?.authorizationUrl) {
        return json.data.authorizationUrl;
      }
    }
  } catch {
    // Fall back to direct backend redirect URL if same-origin start route is unavailable.
  }
  return googleSignInUrl();
}

export async function startGoogleSignIn(): Promise<void> {
  const url = await prepareGoogleSignIn();
  window.location.assign(url);
}

async function sameOriginAuthPost<T>(action: string, body: unknown): Promise<ApiResult<T>> {
  try {
    const response = await fetch(`/api/auth/${action}`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await response.json()) as ApiResult<T>;
  } catch {
    return {
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Unable to reach the SmartCampus authentication service",
      },
    };
  }
}

export function loginWithPasswordApi(
  body: PasswordLoginRequest,
): Promise<ApiResult<PasswordAuthPayload>> {
  return sameOriginAuthPost<PasswordAuthPayload>("login", body);
}

export function registerWithPasswordApi(
  body: PasswordRegisterRequest,
): Promise<ApiResult<PasswordAuthPayload>> {
  return sameOriginAuthPost<PasswordAuthPayload>("register", body);
}

export function forgotPasswordApi(
  body: ForgotPasswordRequest,
): Promise<ApiResult<ForgotPasswordPayload>> {
  return sameOriginAuthPost<ForgotPasswordPayload>("forgot-password", body);
}

export function resetPasswordApi(
  body: ResetPasswordRequest,
): Promise<ApiResult<ResetPasswordPayload>> {
  return sameOriginAuthPost<ResetPasswordPayload>("reset-password", body);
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

export function fetchAiOverview(): Promise<ApiResult<AiOverviewPayload>> {
  return apiRequest<AiOverviewPayload>("/admin/ai/overview");
}

export function createAiProvider(body: {
  providerType: AiProviderType;
  displayName: string;
  apiKey?: string;
  keyLabel?: string;
  baseUrl?: string;
  organizationId?: string;
  defaultModelId?: string;
}): Promise<ApiResult<{ providerId: string }>> {
  return apiRequest<{ providerId: string }>("/admin/ai/providers", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateAiProvider(
  id: string,
  body: {
    displayName?: string;
    baseUrl?: string | null;
    organizationId?: string | null;
    defaultModelId?: string | null;
    isActive?: boolean;
  },
): Promise<ApiResult<{ updated: boolean }>> {
  return apiRequest<{ updated: boolean }>(`/admin/ai/providers/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deleteAiProvider(
  id: string,
  force = false,
): Promise<ApiResult<{ deleted: boolean }>> {
  return apiRequest<{ deleted: boolean }>(
    `/admin/ai/providers/${id}${force ? "?force=true" : ""}`,
    { method: "DELETE" },
  );
}

export function addAiProviderKey(
  providerId: string,
  body: { label: string; apiKey: string; priority?: number },
): Promise<ApiResult<{ key: { id: string } }>> {
  return apiRequest<{ key: { id: string } }>(`/admin/ai/providers/${providerId}/keys`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateAiProviderKey(
  providerId: string,
  keyId: string,
  body: { label?: string; apiKey?: string; isActive?: boolean; priority?: number },
): Promise<ApiResult<{ key: { id: string } }>> {
  return apiRequest<{ key: { id: string } }>(`/admin/ai/providers/${providerId}/keys/${keyId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deleteAiProviderKey(
  providerId: string,
  keyId: string,
): Promise<ApiResult<{ deleted: boolean }>> {
  return apiRequest<{ deleted: boolean }>(`/admin/ai/providers/${providerId}/keys/${keyId}`, {
    method: "DELETE",
  });
}

export function testAiProvider(
  providerId: string,
  body?: { keyId?: string; modelId?: string; prompt?: string; activateOnSuccess?: boolean },
): Promise<ApiResult<{ result: AiConnectionTestResultDto }>> {
  return apiRequest<{ result: AiConnectionTestResultDto }>(
    `/admin/ai/providers/${providerId}/test`,
    {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    },
  );
}

export function discoverAiModels(
  providerId: string,
): Promise<ApiResult<{ discoveredCount: number }>> {
  return apiRequest<{ discoveredCount: number }>(
    `/admin/ai/providers/${providerId}/models/discover`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

export function addManualAiModel(
  providerId: string,
  body: {
    modelId: string;
    displayName?: string;
    contextWindow?: number;
    capabilities?: AiCapabilities;
  },
): Promise<ApiResult<{ model: { id: string } }>> {
  return apiRequest<{ model: { id: string } }>(`/admin/ai/providers/${providerId}/models`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function toggleAiModel(
  providerId: string,
  modelDbId: string,
  isEnabled: boolean,
): Promise<ApiResult<{ updated: boolean }>> {
  return apiRequest<{ updated: boolean }>(`/admin/ai/providers/${providerId}/models/${modelDbId}`, {
    method: "PATCH",
    body: JSON.stringify({ isEnabled }),
  });
}

export function removeAiModel(
  providerId: string,
  modelDbId: string,
): Promise<ApiResult<{ removed: boolean }>> {
  return apiRequest<{ removed: boolean }>(`/admin/ai/providers/${providerId}/models/${modelDbId}`, {
    method: "DELETE",
  });
}

export function updateAiTaskRoute(
  taskType: AiTaskType,
  body: {
    isEnabled: boolean;
    primaryProviderId: string | null;
    primaryModelId: string | null;
    fallbackOrder: AiFallbackTargetDto[];
  },
): Promise<ApiResult<{ route: unknown }>> {
  return apiRequest<{ route: unknown }>(`/admin/ai/routing/${taskType}`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export function testAiTaskRoute(
  taskType: AiTaskType,
): Promise<ApiResult<{ result: AiConnectionTestResultDto }>> {
  return apiRequest<{ result: AiConnectionTestResultDto }>(`/admin/ai/routing/${taskType}/test`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function fetchAdminTelemetry(): Promise<ApiResult<AdminTelemetryPayload>> {
  return apiRequest<AdminTelemetryPayload>("/admin/telemetry");
}

export function updateAdminTeacherBranches(
  userId: string,
  branchIds: string[],
): Promise<ApiResult<{ userId: string; branchIds: string[] }>> {
  return apiRequest<{ userId: string; branchIds: string[] }>(
    `/admin/users/${userId}/teacher-branches`,
    {
      method: "PUT",
      body: JSON.stringify({ branchIds }),
    },
  );
}

export function updateAdminEmailVerified(
  userId: string,
  emailVerified: boolean,
): Promise<ApiResult<{ userId: string; emailVerified: boolean }>> {
  return apiRequest<{ userId: string; emailVerified: boolean }>(
    `/admin/users/${userId}/verify-email`,
    {
      method: "PATCH",
      body: JSON.stringify({ emailVerified }),
    },
  );
}

export function recordGuestVisit(): void {
  void fetch(`${apiBaseUrl()}/telemetry/guest-visit`, {
    method: "POST",
    keepalive: true,
  }).catch(() => undefined);
}

export function fetchAdminWhatsAppStatus(): Promise<ApiResult<AdminWhatsAppStatusPayload>> {
  return apiRequest<AdminWhatsAppStatusPayload>("/admin/whatsapp/status");
}

export function connectAdminWhatsApp(): Promise<ApiResult<AdminWhatsAppStatusPayload>> {
  return apiRequest<AdminWhatsAppStatusPayload>("/admin/whatsapp/connect", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function disconnectAdminWhatsApp(): Promise<ApiResult<AdminWhatsAppStatusPayload>> {
  return apiRequest<AdminWhatsAppStatusPayload>("/admin/whatsapp/disconnect", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function logoutAdminWhatsApp(): Promise<ApiResult<AdminWhatsAppStatusPayload>> {
  return apiRequest<AdminWhatsAppStatusPayload>("/admin/whatsapp/logout", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function updateAdminWhatsAppGroupsEnabled(
  groupsEnabled: boolean,
): Promise<ApiResult<AdminWhatsAppStatusPayload>> {
  return apiRequest<AdminWhatsAppStatusPayload>("/admin/whatsapp/groups/settings", {
    method: "PATCH",
    body: JSON.stringify({ groupsEnabled }),
  });
}

export function addAdminWhatsAppAllowedGroup(
  groupJid: string,
  name: string,
): Promise<ApiResult<AdminWhatsAppStatusPayload>> {
  return apiRequest<AdminWhatsAppStatusPayload>("/admin/whatsapp/groups", {
    method: "POST",
    body: JSON.stringify({ groupJid, name }),
  });
}

export function deleteAdminWhatsAppAllowedGroup(
  id: string,
): Promise<ApiResult<AdminWhatsAppStatusPayload>> {
  return apiRequest<AdminWhatsAppStatusPayload>(`/admin/whatsapp/groups/${id}`, {
    method: "DELETE",
  });
}

/**
 * Shared authentication, identity verification, and WhatsApp linking contracts.
 *
 * Framework-agnostic types shared by the API, web client, and mobile client
 * (ADR-0009, ADR-0013).
 */

export const ACCOUNT_STATUSES = ["active", "suspended", "deactivated"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const VERIFICATION_STATUSES = ["pending", "verified", "rejected"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const OTP_CHANNELS = ["whatsapp", "sms"] as const;
export type OtpChannel = (typeof OTP_CHANNELS)[number];

export const AUTH_SURFACES = ["web", "mobile"] as const;
export type AuthSurface = (typeof AUTH_SURFACES)[number];

export const USER_ROLES = ["admin", "hod", "teacher", "student"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ENROLLMENT_STATUSES = ["active", "completed", "withdrawn"] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

export interface WhatsAppAccountSummary {
  readonly id: string;
  readonly phoneE164: string;
  readonly isVerified: boolean;
  readonly verifiedAt: string | null;
}

export interface AuthenticatedUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly photoUrl: string | null;
  readonly role: UserRole;
  readonly accountStatus: AccountStatus;
  readonly emailVerified: boolean;
  readonly branchIds: readonly string[];
  readonly whatsappAccount: WhatsAppAccountSummary | null;
}

export interface AuthMePayload {
  readonly user: AuthenticatedUser;
}

export interface MobileAuthSessionPayload {
  readonly token: string;
  readonly expiresAt: string;
  readonly user: AuthenticatedUser;
}

export interface LogoutPayload {
  readonly revokedCount: number;
}

export interface StudentRegistrationRequest {
  readonly universityId: string;
  readonly collegeId: string;
  readonly branchId: string;
  readonly semesterId: string;
  readonly sectionId: string;
  readonly rollNumber: string;
}

export interface StudentProfileSummary {
  readonly id: string;
  readonly userId: string;
  readonly universityId: string;
  readonly collegeId: string;
  readonly branchId: string;
  readonly rollNumber: string;
}

export interface StudentRegistrationPayload {
  readonly profile: StudentProfileSummary | null;
  readonly enrollment: EnrollmentSummary | null;
}

export interface UniversityOption {
  readonly id: string;
  readonly name: string;
  readonly code: string;
}

export interface CollegeOption {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly universityId: string;
}

export interface BranchOption {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly collegeId: string;
}

export interface SemesterOption {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly academicYear: string;
  readonly branchId: string;
}

export interface SectionOption {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly semesterId: string;
  readonly branchId: string;
}

export interface AcademicCatalogPayload {
  readonly universities: readonly UniversityOption[];
  readonly colleges: readonly CollegeOption[];
  readonly branches: readonly BranchOption[];
  readonly semesters: readonly SemesterOption[];
  readonly sections: readonly SectionOption[];
}

export interface TeacherAccessRequestBody {
  readonly branchId: string;
}

export interface TeacherAssignmentSummary {
  readonly id: string;
  readonly branchName: string;
  readonly semesterId: string;
  readonly semesterName: string;
  readonly subjectId: string;
  readonly subjectCode: string;
  readonly subjectName: string;
  readonly sectionId: string;
  readonly sectionName: string;
}

export interface TeacherAccessStatusPayload {
  readonly approvals: readonly (TeacherApprovalSummary & { readonly branchName: string })[];
  readonly assignments: readonly TeacherAssignmentSummary[];
}

export interface PendingStudentVerificationItem {
  readonly enrollmentId: string;
  readonly studentId: string;
  readonly studentName: string;
  readonly studentEmail: string;
  readonly studentPhotoUrl: string | null;
  readonly rollNumber: string | null;
  readonly branchId: string;
  readonly branchName: string;
  readonly semesterName: string;
  readonly sectionName: string;
  readonly verificationStatus: VerificationStatus;
  readonly enrolledAt: string;
}

export interface PendingTeacherApprovalItem {
  readonly approvalId: string;
  readonly teacherId: string;
  readonly teacherName: string;
  readonly teacherEmail: string;
  readonly teacherPhotoUrl: string | null;
  readonly branchId: string;
  readonly branchName: string;
  readonly status: ApprovalStatus;
  readonly createdAt: string;
}

export interface AdminUserSummary {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly photoUrl: string | null;
  readonly role: UserRole;
  readonly accountStatus: AccountStatus;
  readonly emailVerified?: boolean;
  readonly hodBranchIds: readonly string[];
  readonly teacherBranchIds?: readonly string[];
  readonly whatsappPhoneE164: string | null;
}

export interface UpdateUserRoleRequest {
  readonly role: UserRole;
}

export interface UpdateUserStatusRequest {
  readonly accountStatus: AccountStatus;
}

export interface UpdateHodBranchesRequest {
  readonly branchIds: readonly string[];
}

export interface EnrollmentSummary {
  readonly id: string;
  readonly studentId: string;
  readonly sectionId: string;
  readonly status: EnrollmentStatus;
  readonly verificationStatus: VerificationStatus;
  readonly verifiedAt: string | null;
  readonly rejectionReason: string | null;
}

export interface TeacherApprovalSummary {
  readonly id: string;
  readonly teacherId: string;
  readonly branchId: string;
  readonly status: ApprovalStatus;
  readonly decidedAt: string | null;
  readonly rejectionReason: string | null;
}

export interface WhatsAppLinkRequest {
  readonly phoneNumber: string;
  readonly channel: OtpChannel;
}

export interface WhatsAppLinkRequestResponse {
  readonly verificationId: string;
  readonly phoneE164: string;
  readonly channel: OtpChannel;
  readonly expiresAt: string;
  readonly resendAvailableAt: string;
}

export interface WhatsAppLinkVerifyRequest {
  readonly verificationId: string;
  readonly otp: string;
}

export interface WhatsAppLinkVerifyResponse {
  readonly account: WhatsAppAccountSummary;
}

export interface WhatsAppUnlinkResponse {
  readonly unlinked: true;
  readonly phoneE164: string;
}

export interface VerificationDecisionRequest {
  readonly reason?: string;
}

export interface PasswordRegisterRequest {
  readonly name: string;
  readonly email: string;
  readonly password: string;
}

export interface PasswordLoginRequest {
  readonly email: string;
  readonly password: string;
}

export interface PasswordAuthPayload {
  readonly user: AuthenticatedUser;
  readonly needsOnboarding: boolean;
}

export interface ForgotPasswordRequest {
  readonly email: string;
}

export interface ForgotPasswordPayload {
  readonly sent: true;
  readonly message: string;
}

export interface ResetPasswordRequest {
  readonly token: string;
  readonly newPassword: string;
}

export interface ResetPasswordPayload {
  readonly reset: true;
  readonly message: string;
}

export interface AppPerformanceMetric {
  readonly app: "web" | "api" | "ai";
  readonly label: string;
  readonly status: "healthy" | "degraded" | "offline";
  readonly latencyMs: number | null;
  readonly requests: number;
  readonly errors: number;
  readonly successRatePct: number;
}

export interface UserPerformanceSummary {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: UserRole;
  readonly accountStatus: AccountStatus;
  readonly emailVerified: boolean;
  readonly sessionsCount: number;
  readonly uploadsCount: number;
  readonly eventsCount: number;
  readonly aiRequestsCount: number;
  readonly errorCount: number;
  readonly lastActiveAt: string | null;
}

export interface UserErrorRecord {
  readonly id: string;
  readonly source: "audit" | "ai";
  readonly userId: string | null;
  readonly userName: string;
  readonly userEmail: string;
  readonly userRole: string;
  readonly category: string;
  readonly detail: string;
  readonly createdAt: string;
}

export interface AdminTelemetryPayload {
  readonly apps: readonly AppPerformanceMetric[];
  readonly roleCounts: Record<UserRole, number>;
  readonly statusCounts: Record<AccountStatus, number>;
  readonly pendingApprovals: {
    readonly teachers: number;
    readonly students: number;
  };
  readonly aiSummary: {
    readonly totalRequests: number;
    readonly successRatePct: number;
    readonly fallbackCount: number;
    readonly rateLimitCount: number;
    readonly avgLatencyMs: number;
  };
  readonly userPerformance: readonly UserPerformanceSummary[];
  readonly recentErrorsByUser: readonly UserErrorRecord[];
}

export type WhatsAppConnectionState =
  "disconnected" | "connecting" | "qr_ready" | "connected" | "reconnecting" | "logged_out";

export interface WhatsAppAllowedGroupDto {
  readonly id: string;
  readonly groupJid: string;
  readonly name: string;
  readonly isEnabled: boolean;
  readonly createdAt: string;
}

export interface WhatsAppMessageLogDto {
  readonly id: string;
  readonly messageId: string | null;
  readonly direction: string;
  readonly chatType: string;
  readonly senderMasked: string;
  readonly action: string;
  readonly status: string;
  readonly errorSummary: string | null;
  readonly createdAt: string;
}

export interface AdminWhatsAppStatusPayload {
  readonly transport: "baileys";
  readonly status: WhatsAppConnectionState;
  readonly connectedPhone: string | null;
  readonly qrDataUrl: string | null;
  readonly qrExpiresAt: string | null;
  readonly reconnectAttempts: number;
  readonly lastConnectedAt: string | null;
  readonly lastDisconnectedAt: string | null;
  readonly lastError: string | null;
  readonly groupsEnabled: boolean;
  readonly allowedGroups: readonly WhatsAppAllowedGroupDto[];
  readonly recentLogs: readonly WhatsAppMessageLogDto[];
}

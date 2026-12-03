import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  createDatabaseClient,
  createSessionRecord,
  type PrismaClient,
} from "@smartcampus/database";
import { createTestFixture, type TestFixture } from "@smartcampus/database/testing";
import { createApp } from "../app.js";
import {
  OtpDeliveryError,
  type OtpDeliveryAdapter,
  type SendOtpParams,
} from "../auth/otp-delivery.js";
import { createSessionMiddleware } from "../auth/session-middleware.js";
import { createAdminRouter } from "./admin.js";
import { createApprovalsRouter } from "./approvals.js";
import { createOnboardingRouter } from "./onboarding.js";
import { createWhatsAppLinkRouter } from "./whatsapp-link.js";

const testDatabaseUrl = process.env["TEST_DATABASE_URL"];
const describeWithDatabase = testDatabaseUrl === undefined ? describe.skip : describe;

class FakeOtpDeliveryAdapter implements OtpDeliveryAdapter {
  readonly sent: SendOtpParams[] = [];

  async sendOtp(params: SendOtpParams): Promise<void> {
    if (params.phoneE164.endsWith("0000")) {
      throw new OtpDeliveryError("provider_error", "Simulated delivery failure");
    }
    this.sent.push(params);
  }
}

describeWithDatabase("Phase 2.4 onboarding, approvals, admin & WhatsApp linking (database)", () => {
  let prisma: PrismaClient;
  let fixture: TestFixture;
  let otpAdapter: FakeOtpDeliveryAdapter;
  let baseUrl: string;
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
  const currentNow = new Date();
  let universityId: string;

  async function bearerFor(userId: string): Promise<string> {
    const { token } = await createSessionRecord(prisma, {
      userId,
      surface: "mobile",
      expiresAt: new Date(currentNow.getTime() + 3_600_000),
    });
    return token;
  }

  before(async () => {
    prisma = createDatabaseClient({ connectionString: testDatabaseUrl as string });
    fixture = await createTestFixture(prisma);
    otpAdapter = new FakeOtpDeliveryAdapter();

    const college = await prisma.college.findUniqueOrThrow({ where: { id: fixture.collegeId } });
    universityId = college.universityId;

    const app = createApp({
      serviceName: "api-p24-test",
      version: "0.1.0",
      webOrigin: "http://localhost:3000",
      sessionMiddleware: createSessionMiddleware({
        prisma,
        sessionCookieName: "smartcampus_session",
        now: () => currentNow,
      }),
      routers: [
        createOnboardingRouter({ prisma, webOrigin: "http://localhost:3000" }),
        createApprovalsRouter({ prisma, webOrigin: "http://localhost:3000" }),
        createAdminRouter({ prisma, webOrigin: "http://localhost:3000" }),
        createWhatsAppLinkRouter({
          prisma,
          otpDeliveryAdapter: otpAdapter,
          otpHmacSecret: "test-otp-hmac-secret-at-least-32-characters",
          otpTtlMinutes: 10,
          otpMaxAttempts: 3,
          otpResendCooldownSeconds: 60,
          otpMaxResends: 2,
          webOrigin: "http://localhost:3000",
          now: () => currentNow,
          generateOtp: () => "739201",
        }),
      ],
    });

    server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    server?.close();
    await prisma?.$disconnect();
  });

  it("handles student registration, pending status, cross-branch denial, and teacher verification", async () => {
    const studentRole = await prisma.role.findUniqueOrThrow({ where: { name: "student" } });
    const newStudent = await prisma.user.create({
      data: {
        email: `fresh-student-${fixture.suffix}@test.local`,
        name: "Fresh Student",
        roleId: studentRole.id,
        emailVerified: true,
      },
    });
    const studentToken = await bearerFor(newStudent.id);

    const catRes = await fetch(`${baseUrl}/onboarding/catalog`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(catRes.status, 200);
    const catBody = (await catRes.json()) as {
      ok: true;
      data: { colleges: Array<{ id: string; universityId: string }> };
    };
    assert.ok(catBody.data.colleges.some((c) => c.id === fixture.collegeId));

    const regRes = await fetch(`${baseUrl}/students/register`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${studentToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        universityId,
        collegeId: fixture.collegeId,
        branchId: fixture.branchAlphaId,
        semesterId: fixture.semesterAlphaId,
        sectionId: fixture.sectionAlphaId,
        rollNumber: `ROLL-${fixture.suffix}`,
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      ok: true;
      data: { enrollment: { id: string; verificationStatus: string } };
    };
    assert.equal(regBody.data.enrollment.verificationStatus, "pending");

    // Duplicate roll number in same branch rejected with 409
    const dupUser = await prisma.user.create({
      data: {
        email: `dup-student-${fixture.suffix}@test.local`,
        name: "Dup Student",
        roleId: studentRole.id,
      },
    });
    const dupToken = await bearerFor(dupUser.id);
    const dupRes = await fetch(`${baseUrl}/students/register`, {
      method: "POST",
      headers: { Authorization: `Bearer ${dupToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        universityId,
        collegeId: fixture.collegeId,
        branchId: fixture.branchAlphaId,
        semesterId: fixture.semesterAlphaId,
        sectionId: fixture.sectionAlphaId,
        rollNumber: `ROLL-${fixture.suffix}`,
      }),
    });
    assert.equal(dupRes.status, 409);

    // Other-branch teacher cannot verify Alpha student (403)
    const otherTeacherToken = await bearerFor(fixture.otherTeacherId);
    const crossVerify = await fetch(
      `${baseUrl}/approvals/students/${regBody.data.enrollment.id}/verify`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${otherTeacherToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(crossVerify.status, 403);

    // Assigned Alpha teacher sees and verifies the student
    const teacherToken = await bearerFor(fixture.teacherId);
    const queueRes = await fetch(`${baseUrl}/approvals/students`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    assert.equal(queueRes.status, 200);
    const queueBody = (await queueRes.json()) as {
      ok: true;
      data: { items: Array<{ enrollmentId: string }> };
    };
    assert.ok(queueBody.data.items.some((i) => i.enrollmentId === regBody.data.enrollment.id));

    const verifyRes = await fetch(
      `${baseUrl}/approvals/students/${regBody.data.enrollment.id}/verify`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${teacherToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    assert.equal(verifyRes.status, 200);

    const statusRes = await fetch(`${baseUrl}/students/registration-status`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    const statusBody = (await statusRes.json()) as {
      ok: true;
      data: { enrollment: { verificationStatus: string } };
    };
    assert.equal(statusBody.data.enrollment.verificationStatus, "verified");
  });

  it("enforces scoped teacher approval by HOD and Admin-only HOD branch grants", async () => {
    const studentRole = await prisma.role.findUniqueOrThrow({ where: { name: "student" } });
    const applicant = await prisma.user.create({
      data: {
        email: `teacher-applicant-${fixture.suffix}@test.local`,
        name: "Teacher Applicant",
        roleId: studentRole.id,
      },
    });
    const applicantToken = await bearerFor(applicant.id);

    // Request teacher access in Beta branch
    const reqRes = await fetch(`${baseUrl}/teachers/request-access`, {
      method: "POST",
      headers: { Authorization: `Bearer ${applicantToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ branchId: fixture.branchBetaId }),
    });
    assert.equal(reqRes.status, 201);
    const approvalId = ((await reqRes.json()) as { data: { id: string } }).data.id;

    // Alpha HOD cannot see or approve Beta teacher request
    const alphaHodToken = await bearerFor(fixture.hodId);
    const hodQueue = await fetch(`${baseUrl}/approvals/teachers`, {
      headers: { Authorization: `Bearer ${alphaHodToken}` },
    });
    const hodQueueBody = (await hodQueue.json()) as {
      data: { items: Array<{ approvalId: string }> };
    };
    assert.equal(
      hodQueueBody.data.items.some((i) => i.approvalId === approvalId),
      false,
    );

    const crossApprove = await fetch(`${baseUrl}/approvals/teachers/${approvalId}/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alphaHodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(crossApprove.status, 403);

    // Non-admin cannot grant HOD branches
    const nonAdminGrant = await fetch(`${baseUrl}/admin/users/${fixture.hodId}/hod-branches`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${alphaHodToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ branchIds: [fixture.branchAlphaId, fixture.branchBetaId] }),
    });
    assert.equal(nonAdminGrant.status, 403);

    // Admin approves Beta teacher request
    const adminToken = await bearerFor(fixture.adminId);
    const adminApprove = await fetch(`${baseUrl}/approvals/teachers/${approvalId}/approve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(adminApprove.status, 200);

    const updatedUser = await prisma.user.findUniqueOrThrow({
      where: { id: applicant.id },
      include: { role: true },
    });
    assert.equal(updatedUser.role.name, "teacher");
  });

  it("links, verifies, blocks duplicates, unlinks, and relinks WhatsApp numbers via OTP", async () => {
    const token1 = await bearerFor(fixture.studentId);
    const token2 = await bearerFor(fixture.otherStudentId);
    const phone = `+9199887${fixture.suffix
      .slice(0, 5)
      .replace(/[^0-9]/g, "3")
      .padEnd(5, "4")}`;

    const reqRes = await fetch(`${baseUrl}/auth/whatsapp/link/request`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}`, "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: phone, channel: "whatsapp" }),
    });
    assert.equal(reqRes.status, 201);
    const reqText = await reqRes.text();
    // OTP must never be exposed in HTTP responses
    assert.equal(reqText.includes("739201"), false);
    const reqData = (JSON.parse(reqText) as { data: { verificationId: string } }).data;
    assert.equal(otpAdapter.sent[otpAdapter.sent.length - 1]?.otp, "739201");

    // Wrong OTP fails with 400
    const badVerify = await fetch(`${baseUrl}/auth/whatsapp/link/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}`, "Content-Type": "application/json" },
      body: JSON.stringify({ verificationId: reqData.verificationId, otp: "000000" }),
    });
    assert.equal(badVerify.status, 400);

    // Correct OTP links account
    const okVerify = await fetch(`${baseUrl}/auth/whatsapp/link/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}`, "Content-Type": "application/json" },
      body: JSON.stringify({ verificationId: reqData.verificationId, otp: "739201" }),
    });
    assert.equal(okVerify.status, 200);

    // Duplicate linking by second user fails with 409
    const dupReq = await fetch(`${baseUrl}/auth/whatsapp/link/request`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token2}`, "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: phone, channel: "sms" }),
    });
    assert.equal(dupReq.status, 409);

    // Unlink first user, then second user can link
    const unlinkRes = await fetch(`${baseUrl}/auth/whatsapp/unlink`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(unlinkRes.status, 200);

    const relinkReq = await fetch(`${baseUrl}/auth/whatsapp/link/request`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token2}`, "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: phone, channel: "sms" }),
    });
    assert.equal(relinkReq.status, 201);
    const relinkId = ((await relinkReq.json()) as { data: { verificationId: string } }).data
      .verificationId;

    const relinkVerify = await fetch(`${baseUrl}/auth/whatsapp/link/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token2}`, "Content-Type": "application/json" },
      body: JSON.stringify({ verificationId: relinkId, otp: "739201" }),
    });
    assert.equal(relinkVerify.status, 200);
  });
});

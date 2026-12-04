"use client";

import { useEffect, useState } from "react";
import type {
  AuthenticatedUser,
  PendingStudentVerificationItem,
  PendingTeacherApprovalItem,
} from "@smartcampus/contracts";
import {
  approveTeacherRequest,
  fetchCurrentUser,
  fetchPendingStudentVerifications,
  fetchPendingTeacherApprovals,
  rejectStudentEnrollment,
  rejectTeacherRequest,
  verifyStudentEnrollment,
} from "../../lib/api";
import { SignInButton } from "../../components/SignInButton";
import { LoadingScreen } from "../../components/LoadingScreen";

export default function ApprovalsPage() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [students, setStudents] = useState<PendingStudentVerificationItem[]>([]);
  const [teachers, setTeachers] = useState<PendingTeacherApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadQueues() {
    setLoading(true);
    setError(null);
    const me = await fetchCurrentUser();
    if (!me.ok) {
      setUser(null);
      setLoading(false);
      return;
    }
    setUser(me.data.user);

    const role = me.data.user.role;
    if (role === "teacher" || role === "hod" || role === "admin") {
      const stuRes = await fetchPendingStudentVerifications();
      if (stuRes.ok) setStudents(stuRes.data.items);
    }
    if (role === "hod" || role === "admin") {
      const teaRes = await fetchPendingTeacherApprovals();
      if (teaRes.ok) setTeachers(teaRes.data.items);
    }
    setLoading(false);
  }

  useEffect(() => {
    void loadQueues();
  }, []);

  async function handleVerifyStudent(enrollmentId: string) {
    setError(null);
    const res = await verifyStudentEnrollment(enrollmentId);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadQueues();
  }

  async function handleRejectStudent(enrollmentId: string) {
    setError(null);
    const res = await rejectStudentEnrollment(enrollmentId, "Rejected during verification");
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadQueues();
  }

  async function handleApproveTeacher(approvalId: string) {
    setError(null);
    const res = await approveTeacherRequest(approvalId);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadQueues();
  }

  async function handleRejectTeacher(approvalId: string) {
    setError(null);
    const res = await rejectTeacherRequest(approvalId, "Rejected by HOD/Admin");
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadQueues();
  }

  if (loading) {
    return <LoadingScreen message="Loading pending approvals…" />;
  }

  if (!user) {
    return (
      <section className="card">
        <h1 className="card__title">Sign in required</h1>
        <SignInButton />
      </section>
    );
  }

  if (user.role === "student") {
    return (
      <section className="card">
        <h1 className="card__title">Approvals</h1>
        <p className="muted">Student accounts do not have approval permissions.</p>
      </section>
    );
  }

  return (
    <div className="stack">
      {error ? <p className="error-text">{error}</p> : null}

      <section className="card stack">
        <h1 className="card__title">Pending Student Verifications</h1>
        {students.length === 0 ? (
          <p className="muted">No pending student verification requests.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Roll Number</th>
                <th>Class</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.enrollmentId}>
                  <td>
                    <div>{s.studentName}</div>
                    <div className="muted">{s.studentEmail}</div>
                  </td>
                  <td>{s.rollNumber ?? "—"}</td>
                  <td>
                    {s.branchName} · {s.semesterName} · {s.sectionName}
                  </td>
                  <td>
                    <div className="row">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => handleVerifyStudent(s.enrollmentId)}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="btn btn--danger"
                        onClick={() => handleRejectStudent(s.enrollmentId)}
                      >
                        Reject
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {(user.role === "hod" || user.role === "admin") && (
        <section className="card stack">
          <h2 className="card__title">Pending Teacher Requests</h2>
          {teachers.length === 0 ? (
            <p className="muted">No pending teacher requests in your scope.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Teacher</th>
                  <th>Branch</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {teachers.map((t) => (
                  <tr key={t.approvalId}>
                    <td>
                      <div>{t.teacherName}</div>
                      <div className="muted">{t.teacherEmail}</div>
                    </td>
                    <td>{t.branchName}</td>
                    <td>
                      <div className="row">
                        <button
                          type="button"
                          className="btn"
                          onClick={() => handleApproveTeacher(t.approvalId)}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="btn btn--danger"
                          onClick={() => handleRejectTeacher(t.approvalId)}
                        >
                          Reject
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}

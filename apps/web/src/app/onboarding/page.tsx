"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  AcademicCatalogPayload,
  AuthenticatedUser,
  StudentRegistrationPayload,
  TeacherAccessStatusPayload,
} from "@smartcampus/contracts";
import {
  fetchCurrentUser,
  fetchOnboardingCatalog,
  fetchStudentRegistrationStatus,
  fetchTeacherAccessStatus,
  googleSignInUrl,
  submitStudentRegistration,
  submitTeacherAccessRequest,
} from "../../lib/api";

export default function OnboardingPage() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [catalog, setCatalog] = useState<AcademicCatalogPayload | null>(null);
  const [studentReg, setStudentReg] = useState<StudentRegistrationPayload | null>(null);
  const [teacherStatus, setTeacherStatus] = useState<TeacherAccessStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [collegeId, setCollegeId] = useState("");
  const [universityId, setUniversityId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [semesterId, setSemesterId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [teacherBranchId, setTeacherBranchId] = useState("");

  async function loadAll() {
    setLoading(true);
    const me = await fetchCurrentUser();
    if (!me.ok) {
      setUser(null);
      setLoading(false);
      return;
    }
    setUser(me.data.user);

    const [catRes, stuRes, teaRes] = await Promise.all([
      fetchOnboardingCatalog(),
      fetchStudentRegistrationStatus(),
      fetchTeacherAccessStatus(),
    ]);
    if (catRes.ok) {
      setCatalog(catRes.data);
      const firstCollege = catRes.data.colleges[0];
      if (firstCollege && !collegeId) {
        setCollegeId(firstCollege.id);
        setUniversityId(firstCollege.universityId);
      }
      const firstBranch = catRes.data.branches[0];
      if (firstBranch && !teacherBranchId) {
        setTeacherBranchId(firstBranch.id);
      }
    }
    if (stuRes.ok) setStudentReg(stuRes.data);
    if (teaRes.ok) setTeacherStatus(teaRes.data);
    setLoading(false);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const filteredBranches = useMemo(
    () => (catalog?.branches ?? []).filter((b) => !collegeId || b.collegeId === collegeId),
    [catalog, collegeId],
  );
  const filteredSemesters = useMemo(
    () => (catalog?.semesters ?? []).filter((s) => !branchId || s.branchId === branchId),
    [catalog, branchId],
  );
  const filteredSections = useMemo(
    () =>
      (catalog?.sections ?? []).filter(
        (sec) =>
          (!branchId || sec.branchId === branchId) &&
          (!semesterId || sec.semesterId === semesterId),
      ),
    [catalog, branchId, semesterId],
  );

  function handleCollegeChange(nextCollegeId: string) {
    setCollegeId(nextCollegeId);
    const college = catalog?.colleges.find((c) => c.id === nextCollegeId);
    if (college) {
      setUniversityId(college.universityId);
    }
    setBranchId("");
    setSemesterId("");
    setSectionId("");
  }

  async function handleStudentSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const res = await submitStudentRegistration({
      universityId,
      collegeId,
      branchId,
      semesterId,
      sectionId,
      rollNumber,
    });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setStudentReg(res.data);
    setMessage("Registration submitted. Status: Pending Teacher Verification.");
  }

  async function handleTeacherRequest(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const res = await submitTeacherAccessRequest(teacherBranchId);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setMessage("Teacher access request submitted to the branch HOD.");
    const teaRes = await fetchTeacherAccessStatus();
    if (teaRes.ok) setTeacherStatus(teaRes.data);
  }

  if (loading) {
    return <p className="muted">Loading registration details...</p>;
  }

  if (!user) {
    return (
      <section className="card">
        <h1 className="card__title">Sign in required</h1>
        <p className="muted">Sign in with your verified Google account to complete registration.</p>
        <a className="btn" href={googleSignInUrl()}>
          Sign in with Google
        </a>
      </section>
    );
  }

  const enrollment = studentReg?.enrollment ?? null;

  return (
    <div className="stack">
      <section className="card">
        <div className="row">
          {user.photoUrl ? <img className="avatar" src={user.photoUrl} alt={user.name} /> : null}
          <div>
            <strong>{user.name}</strong>
            <div className="muted">{user.email}</div>
          </div>
        </div>
      </section>

      {error ? <p className="error-text">{error}</p> : null}
      {message ? <p className="badge badge--ok">{message}</p> : null}

      <section className="card stack">
        <h1 className="card__title">Student Academic Registration</h1>
        {enrollment ? (
          <div className="row">
            <span>Verification status:</span>
            {enrollment.verificationStatus === "verified" ? (
              <span className="badge badge--ok">Verified</span>
            ) : enrollment.verificationStatus === "rejected" ? (
              <span className="badge badge--rejected">
                Rejected{enrollment.rejectionReason ? `: ${enrollment.rejectionReason}` : ""}
              </span>
            ) : (
              <span className="badge badge--pending">Pending Teacher Verification</span>
            )}
          </div>
        ) : null}

        <form className="form" onSubmit={handleStudentSubmit}>
          <div className="field">
            <label htmlFor="college">College</label>
            <select
              id="college"
              value={collegeId}
              onChange={(e) => handleCollegeChange(e.target.value)}
              required
            >
              <option value="">Select college</option>
              {(catalog?.colleges ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="university">University (suggested from college, editable)</label>
            <select
              id="university"
              value={universityId}
              onChange={(e) => setUniversityId(e.target.value)}
              required
            >
              <option value="">Select university</option>
              {(catalog?.universities ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="branch">Branch</label>
            <select
              id="branch"
              value={branchId}
              onChange={(e) => {
                setBranchId(e.target.value);
                setSemesterId("");
                setSectionId("");
              }}
              required
            >
              <option value="">Select branch</option>
              {filteredBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="semester">Semester</label>
            <select
              id="semester"
              value={semesterId}
              onChange={(e) => {
                setSemesterId(e.target.value);
                setSectionId("");
              }}
              required
            >
              <option value="">Select semester</option>
              {filteredSemesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.academicYear})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="section">Section</label>
            <select
              id="section"
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
              required
            >
              <option value="">Select section</option>
              {filteredSections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.code ?? sec.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="rollNumber">Roll Number</label>
            <input
              id="rollNumber"
              type="text"
              value={rollNumber}
              onChange={(e) => setRollNumber(e.target.value)}
              placeholder="e.g. 24CS101"
              required
            />
          </div>

          <div className="row">
            <button type="submit" className="btn">
              Submit Student Registration
            </button>
            <Link className="btn btn--secondary" href="/profile/whatsapp">
              Link WhatsApp Number
            </Link>
          </div>
        </form>
      </section>

      <section className="card stack">
        <h2 className="card__title">Teacher Access Request</h2>
        <form className="form" onSubmit={handleTeacherRequest}>
          <div className="field">
            <label htmlFor="teacherBranch">Branch</label>
            <select
              id="teacherBranch"
              value={teacherBranchId}
              onChange={(e) => setTeacherBranchId(e.target.value)}
              required
            >
              <option value="">Select branch</option>
              {(catalog?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>
          <div>
            <button type="submit" className="btn btn--secondary">
              Request Teacher Access
            </button>
          </div>
        </form>

        {(teacherStatus?.approvals ?? []).length > 0 ? (
          <div className="stack">
            <strong>Request Status</strong>
            {(teacherStatus?.approvals ?? []).map((a) => (
              <div className="row" key={a.id}>
                <span>{a.branchName}</span>
                <span
                  className={`badge ${
                    a.status === "approved"
                      ? "badge--ok"
                      : a.status === "rejected"
                        ? "badge--rejected"
                        : "badge--pending"
                  }`}
                >
                  {a.status}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {(teacherStatus?.assignments ?? []).length > 0 ? (
          <div className="stack">
            <strong>Assigned Semesters &amp; Subjects</strong>
            <table className="table">
              <thead>
                <tr>
                  <th>Semester</th>
                  <th>Subject</th>
                  <th>Section</th>
                </tr>
              </thead>
              <tbody>
                {(teacherStatus?.assignments ?? []).map((asgn) => (
                  <tr key={asgn.id}>
                    <td>{asgn.semesterName}</td>
                    <td>
                      {asgn.subjectCode} — {asgn.subjectName}
                    </td>
                    <td>{asgn.sectionName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}

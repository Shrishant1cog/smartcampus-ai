"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
  submitStudentRegistration,
  submitTeacherAccessRequest,
} from "../../lib/api";
import { SignInButton } from "../../components/SignInButton";
import { LoadingScreen } from "../../components/LoadingScreen";

type OnboardingRoleChoice = "student" | "teacher";

export default function OnboardingPage() {
  const router = useRouter();
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [catalog, setCatalog] = useState<AcademicCatalogPayload | null>(null);
  const [studentReg, setStudentReg] = useState<StudentRegistrationPayload | null>(null);
  const [teacherStatus, setTeacherStatus] = useState<TeacherAccessStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Step-by-step wizard state
  const [step, setStep] = useState(0);
  const [roleChoice, setRoleChoice] = useState<OnboardingRoleChoice>("student");
  const [collegeId, setCollegeId] = useState("");
  const [universityId, setUniversityId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [semesterId, setSemesterId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [rollNumber, setRollNumber] = useState("");

  async function loadAll() {
    setLoading(true);
    const me = await fetchCurrentUser();
    if (!me.ok) {
      setUser(null);
      setLoading(false);
      return;
    }
    setUser(me.data.user);
    if (me.data.user.role === "teacher") {
      setRoleChoice("teacher");
    }

    const [catRes, stuRes, teaRes] = await Promise.all([
      fetchOnboardingCatalog(),
      fetchStudentRegistrationStatus(),
      fetchTeacherAccessStatus(),
    ]);
    if (catRes.ok) {
      setCatalog(catRes.data);
      const firstCollege = catRes.data.colleges[0];
      if (firstCollege) {
        setCollegeId((prev) => prev || firstCollege.id);
        setUniversityId((prev) => prev || firstCollege.universityId);
      }
      const firstBranch = catRes.data.branches[0];
      if (firstBranch) {
        setBranchId((prev) => prev || firstBranch.id);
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

  function handleSetupLater() {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("sc_onboarding_deferred", "1");
    }
    router.push("/");
  }

  const totalSteps = roleChoice === "student" ? 5 : 4;
  const progressPct = Math.round(((step + 1) / totalSteps) * 100);

  function handleSkipStep() {
    setError(null);
    if (step + 1 < totalSteps) {
      setStep((prev) => prev + 1);
    } else {
      handleSetupLater();
    }
  }

  function handleNextStep() {
    setError(null);
    if (step === 1 && !collegeId) {
      setError("Please select your college or click Skip.");
      return;
    }
    if (step === 2 && !branchId) {
      setError("Please select your branch or click Skip.");
      return;
    }
    if (roleChoice === "student" && step === 3 && (!semesterId || !sectionId)) {
      setError("Please select your semester and section or click Skip.");
      return;
    }
    setStep((prev) => Math.min(prev + 1, totalSteps - 1));
  }

  async function handleFinish(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);

    if (roleChoice === "teacher") {
      if (!branchId) {
        setError("Please select a branch before submitting.");
        return;
      }
      setSubmitting(true);
      const res = await submitTeacherAccessRequest(branchId);
      setSubmitting(false);
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setMessage("Teacher access request submitted to your branch HOD.");
      const teaRes = await fetchTeacherAccessStatus();
      if (teaRes.ok) setTeacherStatus(teaRes.data);
      return;
    }

    if (
      !universityId ||
      !collegeId ||
      !branchId ||
      !semesterId ||
      !sectionId ||
      !rollNumber.trim()
    ) {
      setError("Please complete all required student details (or click Setup later to go home).");
      return;
    }

    setSubmitting(true);
    const res = await submitStudentRegistration({
      universityId,
      collegeId,
      branchId,
      semesterId,
      sectionId,
      rollNumber: rollNumber.trim(),
    });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setStudentReg(res.data);
    setMessage("Registration submitted. Status: Pending Teacher Verification.");
  }

  if (loading) {
    return <LoadingScreen message="Preparing your setup steps…" />;
  }

  if (!user) {
    return (
      <section className="card stack sc-enter">
        <h1 className="card__title">Sign in required</h1>
        <p className="muted">Sign in to complete your academic profile setup.</p>
        <div>
          <SignInButton />
        </div>
      </section>
    );
  }

  const enrollment = studentReg?.enrollment ?? null;
  const hasCompletedSetup =
    enrollment !== null || (teacherStatus?.approvals?.length ?? 0) > 0 || user.role === "admin";

  return (
    <div className="stack" style={{ maxWidth: "680px", margin: "0 auto" }}>
      <section className="card sc-enter">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div className="row" style={{ alignItems: "center" }}>
            {user.photoUrl ? <img className="avatar" src={user.photoUrl} alt={user.name} /> : null}
            <div>
              <strong style={{ fontSize: "1.05rem" }}>Welcome, {user.name}</strong>
              <div className="muted" style={{ fontSize: "0.86rem" }}>
                {user.email}
              </div>
            </div>
          </div>
          <button type="button" className="btn btn--secondary" onClick={handleSetupLater}>
            Setup later
          </button>
        </div>
      </section>

      {hasCompletedSetup && (
        <section className="card stack sc-enter">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="card__title" style={{ margin: 0 }}>
              Account Setup Status
            </h2>
            <span className="badge badge--ok">
              {enrollment ? enrollment.verificationStatus : user.role}
            </span>
          </div>
          {enrollment && (
            <p className="muted" style={{ margin: 0 }}>
              Roll Number: <strong>{studentReg?.profile?.rollNumber}</strong> · Verification:{" "}
              <strong>{enrollment.verificationStatus}</strong>
            </p>
          )}
          {teacherStatus && teacherStatus.approvals.length > 0 && (
            <div className="stack" style={{ gap: "0.4rem" }}>
              {teacherStatus.approvals.map((a) => (
                <div
                  key={a.id}
                  className="list-item row"
                  style={{ justifyContent: "space-between" }}
                >
                  <span>Branch {a.branchId.slice(0, 8)}…</span>
                  <span className="badge badge--pending">{a.status}</span>
                </div>
              ))}
            </div>
          )}
          <div className="row">
            <Link className="btn sc-btn-primary" href="/">
              Go to Home Dashboard
            </Link>
          </div>
        </section>
      )}

      {!hasCompletedSetup && (
        <section className="card stack sc-wizard-card sc-enter">
          <div className="stack" style={{ gap: "0.4rem" }}>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <span className="muted" style={{ fontSize: "0.82rem", fontWeight: 600 }}>
                Step {step + 1} of {totalSteps}
              </span>
              <span className="muted" style={{ fontSize: "0.82rem" }}>
                {progressPct}%
              </span>
            </div>
            <div className="sc-progress-track" role="progressbar" aria-valuenow={progressPct}>
              <div className="sc-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
          </div>

          <form className="stack sc-step-enter" key={step} onSubmit={handleFinish}>
            {step === 0 && (
              <div className="stack">
                <h1 className="card__title" style={{ margin: 0 }}>
                  How will you use SmartCampus AI?
                </h1>
                <p className="muted" style={{ margin: 0 }}>
                  Choose your role so we can tailor your timetable, notes, and approvals.
                </p>
                <div className="grid-2">
                  <button
                    type="button"
                    className={`sc-choice-card ${roleChoice === "student" ? "is-selected" : ""}`}
                    onClick={() => setRoleChoice("student")}
                  >
                    <strong>Student</strong>
                    <span className="muted" style={{ fontSize: "0.84rem" }}>
                      View live timetable, notes library, exams, and assignment deadlines.
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`sc-choice-card ${roleChoice === "teacher" ? "is-selected" : ""}`}
                    onClick={() => setRoleChoice("teacher")}
                  >
                    <strong>Teacher / Faculty</strong>
                    <span className="muted" style={{ fontSize: "0.84rem" }}>
                      Upload course notes, publish events, and verify student enrollments.
                    </span>
                  </button>
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="stack">
                <h1 className="card__title" style={{ margin: 0 }}>
                  Which college are you in?
                </h1>
                <p className="muted" style={{ margin: 0 }}>
                  Select your college to load its academic branches and semesters.
                </p>
                <select
                  className="select sc-input"
                  value={collegeId}
                  onChange={(e) => handleCollegeChange(e.target.value)}
                >
                  <option value="">Select college…</option>
                  {(catalog?.colleges ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {step === 2 && (
              <div className="stack">
                <h1 className="card__title" style={{ margin: 0 }}>
                  Select your department / branch
                </h1>
                <p className="muted" style={{ margin: 0 }}>
                  This scopes your class timetable, notes, and announcements.
                </p>
                <select
                  className="select sc-input"
                  value={branchId}
                  onChange={(e) => {
                    setBranchId(e.target.value);
                    setSemesterId("");
                    setSectionId("");
                  }}
                >
                  <option value="">Select branch…</option>
                  {filteredBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {roleChoice === "student" && step === 3 && (
              <div className="stack">
                <h1 className="card__title" style={{ margin: 0 }}>
                  Which semester and section?
                </h1>
                <p className="muted" style={{ margin: 0 }}>
                  Pick your current semester and section for live class tracking.
                </p>
                <label className="sc-field">
                  <span className="sc-field__label">Semester</span>
                  <select
                    className="select sc-input"
                    value={semesterId}
                    onChange={(e) => {
                      setSemesterId(e.target.value);
                      setSectionId("");
                    }}
                  >
                    <option value="">Select semester…</option>
                    {filteredSemesters.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.academicYear})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sc-field">
                  <span className="sc-field__label">Section</span>
                  <select
                    className="select sc-input"
                    value={sectionId}
                    onChange={(e) => setSectionId(e.target.value)}
                  >
                    <option value="">Select section…</option>
                    {filteredSections.map((sec) => (
                      <option key={sec.id} value={sec.id}>
                        {sec.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            {roleChoice === "student" && step === 4 && (
              <div className="stack">
                <h1 className="card__title" style={{ margin: 0 }}>
                  What is your roll number?
                </h1>
                <p className="muted" style={{ margin: 0 }}>
                  Your teacher will verify your roll number to activate full class access.
                </p>
                <input
                  className="input sc-input"
                  placeholder="e.g. 22CS045"
                  value={rollNumber}
                  onChange={(e) => setRollNumber(e.target.value)}
                />
              </div>
            )}

            {roleChoice === "teacher" && step === 3 && (
              <div className="stack">
                <h1 className="card__title" style={{ margin: 0 }}>
                  Request faculty branch access
                </h1>
                <p className="muted" style={{ margin: 0 }}>
                  We&apos;ll send your request to the Head of Department for your selected branch.
                </p>
                <div className="list-item">
                  <strong>Selected Branch:</strong>{" "}
                  <span>
                    {filteredBranches.find((b) => b.id === branchId)?.name ?? "Not selected"}
                  </span>
                </div>
              </div>
            )}

            {error && <div className="sc-alert sc-alert--error">{error}</div>}
            {message && <div className="sc-alert sc-alert--success">{message}</div>}

            <div
              className="row"
              style={{ justifyContent: "space-between", alignItems: "center", marginTop: "0.5rem" }}
            >
              <div className="row">
                {step > 0 && (
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => {
                      setError(null);
                      setStep((prev) => Math.max(0, prev - 1));
                    }}
                  >
                    Back
                  </button>
                )}
                <button type="button" className="btn btn--secondary" onClick={handleSkipStep}>
                  Skip
                </button>
              </div>

              <div className="row">
                <button type="button" className="sc-text-btn" onClick={handleSetupLater}>
                  Setup later
                </button>
                {step + 1 < totalSteps ? (
                  <button type="button" className="btn sc-btn-primary" onClick={handleNextStep}>
                    Continue
                  </button>
                ) : (
                  <button type="submit" className="btn sc-btn-primary" disabled={submitting}>
                    {submitting ? <span className="sc-btn-spinner" aria-hidden="true" /> : null}
                    {submitting ? "Submitting…" : "Finish Setup"}
                  </button>
                )}
              </div>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { resetPasswordApi } from "../../lib/api";
import { LoadingScreen } from "../../components/LoadingScreen";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError("Reset token is missing. Please use the button in your email.");
      return;
    }
    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    const res = await resetPasswordApi({ token, newPassword });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setDoneMessage(res.data.message);
  }

  return (
    <div className="sc-auth-shell">
      <section className="card sc-auth-card sc-enter">
        <div className="sc-auth-brand">
          <div className="sc-brand-dot" aria-hidden="true">
            S
          </div>
          <div>
            <h1 className="card__title" style={{ margin: 0, fontSize: "1.3rem" }}>
              Reset your password
            </h1>
            <p className="muted" style={{ margin: 0, fontSize: "0.88rem" }}>
              Choose a new password for your SmartCampus AI account
            </p>
          </div>
        </div>

        {doneMessage ? (
          <div className="stack" style={{ marginTop: "1rem" }}>
            <div className="sc-alert sc-alert--success">{doneMessage}</div>
            <Link className="btn sc-btn-primary" href="/">
              Continue to Sign In
            </Link>
          </div>
        ) : (
          <form className="stack" style={{ marginTop: "1rem" }} onSubmit={handleSubmit}>
            {!token && (
              <div className="sc-alert sc-alert--error">
                Missing or invalid reset link. Request a new password reset from the sign-in page.
              </div>
            )}
            <label className="sc-field">
              <span className="sc-field__label">New password</span>
              <input
                className="input"
                type="password"
                minLength={8}
                maxLength={128}
                required
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </label>
            <label className="sc-field">
              <span className="sc-field__label">Confirm new password</span>
              <input
                className="input"
                type="password"
                minLength={8}
                maxLength={128}
                required
                autoComplete="new-password"
                placeholder="Re-enter your new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </label>

            {error && <div className="sc-alert sc-alert--error">{error}</div>}

            <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <Link className="sc-text-btn" href="/">
                Back to sign in
              </Link>
              <button type="submit" className="btn sc-btn-primary" disabled={submitting || !token}>
                {submitting ? <span className="sc-btn-spinner" aria-hidden="true" /> : null}
                {submitting ? "Updating..." : "Save Password"}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <ResetPasswordForm />
    </Suspense>
  );
}

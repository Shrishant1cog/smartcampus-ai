"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  forgotPasswordApi,
  loginWithPasswordApi,
  recordGuestVisit,
  registerWithPasswordApi,
} from "../lib/api";
import { GoogleSignInButton } from "./GoogleSignInButton";

type AuthMode = "login" | "signup" | "forgot";

export function AuthSignInPanel() {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  function handleExploreWithoutSigningIn() {
    recordGuestVisit();
    if (typeof window !== "undefined") {
      sessionStorage.setItem("sc_guest_demo", "1");
    }
    router.push("/");
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);

    if (mode === "forgot") {
      const res = await forgotPasswordApi({ email });
      setSubmitting(false);
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setNotice(res.data.message);
      return;
    }

    if (mode === "signup") {
      const res = await registerWithPasswordApi({ name, email, password });
      setSubmitting(false);
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      sessionStorage.removeItem("sc_guest_demo");
      sessionStorage.removeItem("sc_onboarding_deferred");
      router.push("/onboarding");
      router.refresh();
      return;
    }

    const res = await loginWithPasswordApi({ email, password });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }

    sessionStorage.removeItem("sc_guest_demo");
    if (res.data.needsOnboarding && !sessionStorage.getItem("sc_onboarding_deferred")) {
      router.push("/onboarding");
      router.refresh();
      return;
    }
    window.location.assign("/");
  }

  return (
    <div className="sc-signin-box">
      {mode !== "forgot" ? (
        <div className="sc-segmented" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={`sc-segmented__tab ${mode === "login" ? "is-active" : ""}`}
            onClick={() => switchMode("login")}
          >
            Login
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signup"}
            className={`sc-segmented__tab ${mode === "signup" ? "is-active" : ""}`}
            onClick={() => switchMode("signup")}
          >
            Create Account
          </button>
        </div>
      ) : (
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="card__title" style={{ margin: 0, fontSize: "1.08rem" }}>
            Reset password
          </h2>
          <button type="button" className="sc-text-btn" onClick={() => switchMode("login")}>
            Back to Login
          </button>
        </div>
      )}

      <form className="stack sc-step-enter sc-credentials-box" key={mode} onSubmit={handleSubmit}>
        {mode === "signup" && (
          <label className="sc-field">
            <span className="sc-field__label">Full name</span>
            <input
              className="input sc-input sc-input--lg"
              type="text"
              required
              minLength={2}
              maxLength={120}
              autoComplete="name"
              placeholder="Enter your full name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}

        <label className="sc-field">
          <span className="sc-field__label">Email address</span>
          <input
            className="input sc-input sc-input--lg"
            type="email"
            required
            autoComplete="email"
            placeholder="you@college.edu"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>

        {mode !== "forgot" && (
          <div className="stack" style={{ gap: "0.45rem" }}>
            <label className="sc-field">
              <span className="sc-field__label">Password</span>
              <div className="sc-password-wrap">
                <input
                  className="input sc-input sc-input--lg"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={mode === "signup" ? 8 : 1}
                  maxLength={128}
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  placeholder={mode === "signup" ? "At least 8 characters" : "Enter your password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="sc-password-toggle"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </label>

            {mode === "login" && (
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="sc-text-btn" onClick={() => switchMode("forgot")}>
                  Forgot password?
                </button>
              </div>
            )}
          </div>
        )}

        {mode === "forgot" && (
          <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
            We&apos;ll send an email with a <strong>Verify &amp; Reset Password</strong> button so
            you can reset your password in your browser.
          </p>
        )}

        {error && <div className="sc-alert sc-alert--error">{error}</div>}
        {notice && <div className="sc-alert sc-alert--success">{notice}</div>}

        <button
          type="submit"
          className="btn sc-btn-primary sc-btn-full sc-btn-lg"
          disabled={submitting}
        >
          {submitting ? <span className="sc-btn-spinner" aria-hidden="true" /> : null}
          {submitting
            ? mode === "forgot"
              ? "Sending email..."
              : mode === "signup"
                ? "Creating account..."
                : "Logging in..."
            : mode === "forgot"
              ? "Send verification email"
              : mode === "signup"
                ? "Create Account"
                : "Login"}
        </button>
      </form>

      <div className="sc-divider" role="separator">
        <span>or</span>
      </div>

      <GoogleSignInButton fullWidth />

      <button
        type="button"
        className="btn btn--secondary sc-btn-full sc-explore-btn"
        onClick={handleExploreWithoutSigningIn}
      >
        Explore without signing in
      </button>
    </div>
  );
}

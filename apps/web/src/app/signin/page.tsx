"use client";

import Link from "next/link";
import { AuthSignInPanel } from "../../components/AuthSignInPanel";

export default function SignInPage() {
  return (
    <div className="sc-fullpage-auth">
      <div className="sc-fullpage-auth__inner">
        <section className="card sc-auth-card sc-enter" style={{ padding: "1.75rem" }}>
          <div
            className="row"
            style={{ justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}
          >
            <div className="sc-auth-brand">
              <div className="sc-brand-dot" aria-hidden="true">
                S
              </div>
              <div>
                <h1 className="card__title" style={{ margin: 0, fontSize: "1.35rem" }}>
                  SmartCampus AI
                </h1>
                <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
                  Login or create your campus account
                </p>
              </div>
            </div>
            <Link href="/" className="sc-text-btn">
              Home
            </Link>
          </div>

          <AuthSignInPanel />
        </section>
      </div>
    </div>
  );
}

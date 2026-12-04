"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { prepareGoogleSignIn } from "../lib/api";

export function GoogleSignInButton({
  label = "Sign in with Google",
  fullWidth = false,
  style,
}: {
  readonly label?: string;
  readonly fullWidth?: boolean;
  readonly style?: CSSProperties;
}) {
  const [pending, setPending] = useState(false);
  const [googleUrl, setGoogleUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const redirectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  async function handleClick() {
    if (pending) return;
    setPending(true);
    setCopied(false);
    try {
      const url = await prepareGoogleSignIn();
      setGoogleUrl(url);
      setPending(false);
      redirectTimerRef.current = window.setTimeout(() => {
        window.location.assign(url);
      }, 1600);
    } catch {
      setPending(false);
    }
  }

  async function handleCopyLink() {
    if (!googleUrl) return;
    if (redirectTimerRef.current !== null) {
      window.clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    try {
      await navigator.clipboard.writeText(googleUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="stack" style={{ gap: "0.45rem" }}>
      <button
        type="button"
        className={`btn sc-google-btn ${fullWidth ? "sc-btn-full" : ""}`}
        style={style}
        disabled={pending}
        onClick={() => void handleClick()}
      >
        {pending ? (
          <span className="sc-btn-spinner sc-btn-spinner--dark" aria-hidden="true" />
        ) : (
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            aria-hidden="true"
            style={{ flexShrink: 0 }}
          >
            <path
              fill="#4285F4"
              d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.28v3.1A12 12 0 0 0 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.27V6.63H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.37l4-3.1Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.28 6.63l4 3.1C6.23 6.88 8.88 4.77 12 4.77Z"
            />
          </svg>
        )}
        <span>{pending ? "Preparing Google sign-in…" : label}</span>
      </button>

      {googleUrl && (
        <div
          className="row"
          style={{ justifyContent: "center", alignItems: "center", gap: "0.5rem" }}
        >
          <button
            type="button"
            className="btn btn--secondary sc-copy-link-btn"
            onClick={() => void handleCopyLink()}
          >
            {copied ? "Copied Link!" : "Copy Link"}
          </button>
          <a href={googleUrl} className="sc-text-btn">
            Open in this browser
          </a>
        </div>
      )}
    </div>
  );
}

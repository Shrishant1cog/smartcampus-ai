"use client";

import { useEffect, useState, type FormEvent } from "react";
import type {
  AuthenticatedUser,
  OtpChannel,
  WhatsAppLinkRequestResponse,
} from "@smartcampus/contracts";
import {
  fetchCurrentUser,
  requestWhatsAppOtp,
  unlinkWhatsApp,
  verifyWhatsAppOtp,
} from "../../../lib/api";
import { SignInButton } from "../../../components/SignInButton";

export default function WhatsAppLinkingPage() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [channel, setChannel] = useState<OtpChannel>("whatsapp");
  const [challenge, setChallenge] = useState<WhatsAppLinkRequestResponse | null>(null);
  const [otp, setOtp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function refreshUser() {
    setLoading(true);
    const res = await fetchCurrentUser();
    setUser(res.ok ? res.data.user : null);
    setLoading(false);
  }

  useEffect(() => {
    void refreshUser();
  }, []);

  async function handleRequestOtp(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const res = await requestWhatsAppOtp(phoneNumber, channel);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setChallenge(res.data);
    setMessage(`OTP sent via ${res.data.channel.toUpperCase()} to ${res.data.phoneE164}.`);
  }

  async function handleVerifyOtp(event: FormEvent) {
    event.preventDefault();
    if (!challenge) return;
    setError(null);
    setMessage(null);
    const res = await verifyWhatsAppOtp(challenge.verificationId, otp);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setChallenge(null);
    setOtp("");
    setPhoneNumber("");
    setMessage(`Linked ${res.data.account.phoneE164} successfully.`);
    await refreshUser();
  }

  async function handleUnlink() {
    setError(null);
    setMessage(null);
    const res = await unlinkWhatsApp();
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setMessage(`Unlinked ${res.data.phoneE164}.`);
    await refreshUser();
  }

  if (loading) {
    return <p className="muted">Loading WhatsApp settings...</p>;
  }

  if (!user) {
    return (
      <section className="card stack">
        <h1 className="card__title">Sign in required</h1>
        <p className="muted">Sign in to link your WhatsApp number for campus reminders.</p>
        <div>
          <SignInButton />
        </div>
      </section>
    );
  }

  return (
    <div className="stack">
      <section className="card stack">
        <h1 className="card__title">WhatsApp Account Linking</h1>
        {user.whatsappAccount ? (
          <div className="row">
            <span className="badge badge--ok">Linked: {user.whatsappAccount.phoneE164}</span>
            <button type="button" className="btn btn--danger" onClick={handleUnlink}>
              Unlink Number
            </button>
          </div>
        ) : (
          <p className="muted">No WhatsApp number is currently linked to your account.</p>
        )}

        {error ? <p className="error-text">{error}</p> : null}
        {message ? <p className="badge badge--ok">{message}</p> : null}

        <form className="form" onSubmit={handleRequestOtp}>
          <div className="field">
            <label htmlFor="phone">WhatsApp Number (E.164 format)</label>
            <input
              id="phone"
              type="tel"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              placeholder="+919876543210"
              required
            />
          </div>

          <div className="field">
            <label htmlFor="channel">Verification Channel</label>
            <select
              id="channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as OtpChannel)}
            >
              <option value="whatsapp">WhatsApp</option>
              <option value="sms">SMS</option>
            </select>
          </div>

          <div>
            <button type="submit" className="btn">
              {user.whatsappAccount ? "Change Number & Send OTP" : "Send OTP"}
            </button>
          </div>
        </form>

        {challenge ? (
          <form className="form" onSubmit={handleVerifyOtp}>
            <div className="field">
              <label htmlFor="otp">Enter 6-digit OTP for {challenge.phoneE164}</label>
              <input
                id="otp"
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                required
              />
            </div>
            <div>
              <button type="submit" className="btn">
                Verify &amp; Link
              </button>
            </div>
          </form>
        ) : null}
      </section>
    </div>
  );
}

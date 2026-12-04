"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AdminWhatsAppStatusPayload, AuthenticatedUser } from "@smartcampus/contracts";
import {
  addAdminWhatsAppAllowedGroup,
  connectAdminWhatsApp,
  deleteAdminWhatsAppAllowedGroup,
  disconnectAdminWhatsApp,
  fetchAdminWhatsAppStatus,
  fetchCurrentUser,
  logoutAdminWhatsApp,
  updateAdminWhatsAppGroupsEnabled,
} from "../../../lib/api";
import { LoadingScreen } from "../../../components/LoadingScreen";
import { SignInButton } from "../../../components/SignInButton";

export default function AdminWhatsAppPage() {
  const [me, setMe] = useState<AuthenticatedUser | null>(null);
  const [wa, setWa] = useState<AdminWhatsAppStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [groupJid, setGroupJid] = useState("");
  const [groupName, setGroupName] = useState("");

  const loadStatus = useCallback(async () => {
    const meRes = await fetchCurrentUser();
    if (!meRes.ok) {
      setMe(null);
      setLoading(false);
      return;
    }
    setMe(meRes.data.user);
    if (meRes.data.user.role !== "admin") {
      setLoading(false);
      return;
    }
    const res = await fetchAdminWhatsAppStatus();
    if (res.ok) {
      setWa(res.data);
      setError(null);
    } else {
      setError(res.error.message);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!me || me.role !== "admin" || !wa) return;
    if (wa.status !== "connecting" && wa.status !== "qr_ready" && wa.status !== "reconnecting") {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchAdminWhatsAppStatus().then((res) => {
        if (res.ok) setWa(res.data);
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [me, wa]);

  async function runAction(
    fn: () => Promise<
      { ok: true; data: AdminWhatsAppStatusPayload } | { ok: false; error: { message: string } }
    >,
  ) {
    setBusy(true);
    setError(null);
    const res = await fn();
    setBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setWa(res.data);
  }

  async function handleAddGroup(e: FormEvent) {
    e.preventDefault();
    if (!groupJid.trim() || !groupName.trim()) return;
    await runAction(() => addAdminWhatsAppAllowedGroup(groupJid.trim(), groupName.trim()));
    setGroupJid("");
    setGroupName("");
  }

  if (loading) {
    return <LoadingScreen message="Loading WhatsApp QR connection status…" />;
  }

  if (!me) {
    return (
      <section className="card stack sc-enter">
        <h1 className="card__title">Sign in required</h1>
        <p className="muted">Sign in with an administrator account to manage the WhatsApp bot.</p>
        <div>
          <SignInButton />
        </div>
      </section>
    );
  }

  if (me.role !== "admin") {
    return (
      <section className="card sc-enter">
        <h1 className="card__title">Administrator access required</h1>
        <p className="muted">
          Only administrators can pair or manage the dedicated WhatsApp number.
        </p>
      </section>
    );
  }

  const statusBadge =
    wa?.status === "connected"
      ? "badge--ok"
      : wa?.status === "qr_ready" || wa?.status === "connecting" || wa?.status === "reconnecting"
        ? "badge--pending"
        : "badge--danger";

  return (
    <div className="stack">
      <section className="card sc-hero-card sc-enter">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h1 className="card__title" style={{ margin: 0 }}>
              Dedicated WhatsApp Connection (QR / Baileys)
            </h1>
            <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
              Pair your own WhatsApp number directly with SmartCampus AI — no Meta Cloud API or
              webhooks required.
            </p>
          </div>
          <span className={`badge ${statusBadge}`}>{wa?.status ?? "disconnected"}</span>
        </div>

        {error && (
          <div className="sc-alert sc-alert--error" style={{ marginTop: "0.75rem" }}>
            {error}
          </div>
        )}

        <div className="row" style={{ marginTop: "1rem", gap: "0.6rem" }}>
          <button
            type="button"
            className="btn sc-btn-primary"
            disabled={busy}
            onClick={() => void runAction(connectAdminWhatsApp)}
          >
            {wa?.status === "connected" ? "Reconnect" : "Connect / Generate QR"}
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={busy || wa?.status === "disconnected"}
            onClick={() => void runAction(disconnectAdminWhatsApp)}
          >
            Disconnect
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={busy}
            onClick={() => void runAction(logoutAdminWhatsApp)}
          >
            Logout &amp; Unlink Device
          </button>
        </div>
      </section>

      <div className="grid-2 sc-enter sc-enter--d1">
        <section className="card stack">
          <h2 className="card__title" style={{ margin: 0 }}>
            QR Pairing &amp; Session Status
          </h2>
          {wa?.qrDataUrl ? (
            <div className="stack" style={{ alignItems: "center", textAlign: "center" }}>
              <img
                src={wa.qrDataUrl}
                alt="WhatsApp Pairing QR Code"
                width={260}
                height={260}
                style={{ borderRadius: "12px", border: "1px solid var(--border)" }}
              />
              <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
                Open WhatsApp on your phone → <strong>Linked Devices</strong> →{" "}
                <strong>Link a Device</strong> → Scan this QR code.
              </p>
            </div>
          ) : (
            <div className="stack" style={{ gap: "0.4rem" }}>
              <div>
                <strong>Connected Number:</strong> <span>{wa?.connectedPhone ?? "Not paired"}</span>
              </div>
              <div>
                <strong>Reconnect Attempts:</strong> <span>{wa?.reconnectAttempts ?? 0}</span>
              </div>
              <div>
                <strong>Last Connected:</strong>{" "}
                <span className="muted">
                  {wa?.lastConnectedAt ? new Date(wa.lastConnectedAt).toLocaleString() : "—"}
                </span>
              </div>
              <div>
                <strong>Last Disconnected:</strong>{" "}
                <span className="muted">
                  {wa?.lastDisconnectedAt ? new Date(wa.lastDisconnectedAt).toLocaleString() : "—"}
                </span>
              </div>
              {wa?.lastError && (
                <div className="sc-alert sc-alert--error">Last error: {wa.lastError}</div>
              )}
            </div>
          )}
        </section>

        <section className="card stack">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="card__title" style={{ margin: 0 }}>
              Group Allowlist
            </h2>
            <label className="row" style={{ gap: "0.4rem", alignItems: "center" }}>
              <input
                type="checkbox"
                checked={wa?.groupsEnabled ?? false}
                disabled={busy}
                onChange={(e) =>
                  void runAction(() => updateAdminWhatsAppGroupsEnabled(e.target.checked))
                }
              />
              <span style={{ fontSize: "0.85rem" }}>Enable groups</span>
            </label>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: "0.83rem" }}>
            Disabled by default. Only explicitly allowlisted groups can invoke the bot.
          </p>
          <form className="row" onSubmit={(e) => void handleAddGroup(e)}>
            <input
              className="input"
              placeholder="1203630...@g.us"
              value={groupJid}
              onChange={(e) => setGroupJid(e.target.value)}
            />
            <input
              className="input"
              placeholder="Group name"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
            />
            <button type="submit" className="btn btn--secondary" disabled={busy}>
              Add
            </button>
          </form>
          {(wa?.allowedGroups ?? []).length === 0 ? (
            <p className="muted" style={{ margin: 0, fontSize: "0.83rem" }}>
              No allowlisted groups.
            </p>
          ) : (
            <div className="stack" style={{ gap: "0.4rem" }}>
              {(wa?.allowedGroups ?? []).map((g) => (
                <div
                  key={g.id}
                  className="list-item row"
                  style={{ justifyContent: "space-between" }}
                >
                  <div>
                    <strong>{g.name}</strong>
                    <div className="muted" style={{ fontSize: "0.78rem" }}>
                      {g.groupJid}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => void runAction(() => deleteAdminWhatsAppAllowedGroup(g.id))}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="card stack sc-enter sc-enter--d2">
        <h2 className="card__title" style={{ margin: 0 }}>
          Recent Message Activity &amp; Errors
        </h2>
        {(wa?.recentLogs ?? []).length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No WhatsApp messages processed yet.
          </p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Chat</th>
                <th>Sender</th>
                <th>Action</th>
                <th>Status</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {(wa?.recentLogs ?? []).map((log) => (
                <tr key={log.id}>
                  <td className="muted" style={{ fontSize: "0.8rem" }}>
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                  <td>{log.chatType}</td>
                  <td>
                    <code>{log.senderMasked}</code>
                  </td>
                  <td>{log.action}</td>
                  <td>
                    <span
                      className={`badge ${log.status === "ok" ? "badge--ok" : log.status === "error" ? "badge--danger" : "badge--pending"}`}
                    >
                      {log.status}
                    </span>
                  </td>
                  <td className="muted" style={{ fontSize: "0.8rem" }}>
                    {log.errorSummary ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AuthenticatedUser, NotificationDto } from "@smartcampus/contracts";
import {
  fetchCurrentUser,
  fetchNotificationPreferences,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  updateNotificationPreferences,
} from "../../lib/api";
import { SignInButton } from "../../components/SignInButton";

export default function NotificationsPage() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [reminderHours, setReminderHours] = useState(24);
  const [pushEnabled, setPushEnabled] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const meRes = await fetchCurrentUser();
    if (!meRes.ok) {
      setUser(null);
      setLoading(false);
      return;
    }
    setUser(meRes.data.user);
    const [nRes, pRes] = await Promise.all([
      fetchNotifications(false, 50),
      fetchNotificationPreferences(),
    ]);
    if (nRes.ok) {
      setNotifications(nRes.data.notifications);
      setUnreadCount(nRes.data.unreadCount);
    } else {
      setError(nRes.error.message);
    }
    if (pRes.ok) {
      setReminderHours(pRes.data.preferences.eventReminderHours);
      setPushEnabled(pRes.data.preferences.pushEnabled);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleMarkRead(id: string) {
    const res = await markNotificationRead(id);
    if (res.ok) await loadAll();
  }

  async function handleMarkAllRead() {
    const res = await markAllNotificationsRead();
    if (res.ok) await loadAll();
  }

  async function handleSavePrefs(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const res = await updateNotificationPreferences({
      eventReminderHours: reminderHours,
      pushEnabled,
    });
    if (res.ok) {
      setMessage("Notification preferences saved.");
    } else {
      setError(res.error.message);
    }
  }

  if (loading) {
    return (
      <section className="card">
        <p className="muted">Loading notifications...</p>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="card stack">
        <h1 className="card__title">Sign in required</h1>
        <p className="muted">
          Sign in with your Google account to view notifications and reminder preferences.
        </p>
        <div>
          <SignInButton />
        </div>
      </section>
    );
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h1 className="card__title" style={{ margin: 0 }}>
              Notifications ({unreadCount} unread)
            </h1>
            <p className="muted" style={{ margin: 0 }}>
              Event reminders, timetable updates, and faculty instructions.
            </p>
          </div>
          {unreadCount > 0 && (
            <button type="button" className="btn btn--secondary" onClick={handleMarkAllRead}>
              Mark all read
            </button>
          )}
        </div>
        {error && (
          <p className="error-text" style={{ marginTop: "0.5rem" }}>
            {error}
          </p>
        )}
      </section>

      <section className="card">
        <h2 className="card__title">Reminder Preferences</h2>
        <form className="row" style={{ alignItems: "center" }} onSubmit={handleSavePrefs}>
          <label className="row" style={{ alignItems: "center", gap: "0.5rem" }}>
            <span className="muted">Remind me before events (hours):</span>
            <input
              className="input"
              type="number"
              min={1}
              max={168}
              style={{ width: "90px" }}
              value={reminderHours}
              onChange={(e) => setReminderHours(Number(e.target.value))}
            />
          </label>
          <label className="row" style={{ alignItems: "center", gap: "0.4rem" }}>
            <input
              type="checkbox"
              checked={pushEnabled}
              onChange={(e) => setPushEnabled(e.target.checked)}
            />
            <span>Push notifications enabled</span>
          </label>
          <button type="submit" className="btn">
            Save Preferences
          </button>
          {message && <span className="badge badge--ok">{message}</span>}
        </form>
      </section>

      <section className="stack">
        {notifications.length === 0 ? (
          <div className="card">
            <p className="muted">No notifications yet.</p>
          </div>
        ) : (
          notifications.map((n) => (
            <div key={n.id} className="card">
              <div
                className="row"
                style={{ justifyContent: "space-between", alignItems: "center" }}
              >
                <div>
                  <strong>{n.title}</strong>
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {n.type} · {new Date(n.createdAt).toLocaleString()}
                  </div>
                </div>
                <div className="row">
                  {n.readAt === null ? (
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={() => handleMarkRead(n.id)}
                    >
                      Mark read
                    </button>
                  ) : (
                    <span className="badge badge--ok">Read</span>
                  )}
                </div>
              </div>
              <p style={{ marginTop: "0.5rem", marginBottom: 0 }}>{n.body}</p>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

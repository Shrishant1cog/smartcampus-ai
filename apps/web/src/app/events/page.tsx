"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  EVENT_TYPES,
  type AuthenticatedUser,
  type EventDto,
  type EventTypeDto,
} from "@smartcampus/contracts";
import {
  approveEvent,
  createEvent,
  fetchCurrentUser,
  fetchEventHistory,
  fetchEvents,
  fetchOnboardingCatalog,
  updateEvent,
} from "../../lib/api";
import { SignInButton } from "../../components/SignInButton";
import { DEMO_EVENTS } from "../../lib/demo-data";

export default function EventsPage() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [events, setEvents] = useState<EventDto[]>([]);
  const [history, setHistory] = useState<EventDto[]>([]);
  const [tab, setTab] = useState<"active" | "history">("active");
  const [typeFilter, setTypeFilter] = useState<EventTypeDto | "">("");
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [type, setType] = useState<EventTypeDto>("hackathon");
  const [branchId, setBranchId] = useState("");
  const [location, setLocation] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");

  const loadData = useCallback(
    async (selectedType: EventTypeDto | "") => {
      const meRes = await fetchCurrentUser();
      if (!meRes.ok) {
        setUser(null);
        setLoading(false);
        return;
      }
      const me = meRes.data.user;
      setUser(me);
      const [evRes, catRes] = await Promise.all([
        fetchEvents({
          type: selectedType || undefined,
          includeUnpublished: me.role !== "student",
        }),
        fetchOnboardingCatalog(),
      ]);
      if (evRes.ok) {
        setEvents(evRes.data.events);
      }
      if (me.role !== "student") {
        const histRes = await fetchEventHistory();
        if (histRes.ok) setHistory(histRes.data.events);
      }
      if (catRes.ok) {
        setBranches(catRes.data.branches.map((b) => ({ id: b.id, name: b.name })));
        if (catRes.data.branches[0] && !branchId) {
          setBranchId(catRes.data.branches[0].id);
        }
      }
      setLoading(false);
    },
    [branchId],
  );

  useEffect(() => {
    void loadData(typeFilter);
  }, [loadData, typeFilter]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setError(null);
    if (!branchId || !startsAt) {
      setError("Branch and start time are required.");
      return;
    }
    const res = await createEvent({
      title,
      type,
      branchId,
      location: location || undefined,
      startsAt: new Date(startsAt).toISOString(),
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : undefined,
    });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setMessage(`Created "${res.data.event.title}" (${res.data.event.status}).`);
    setTitle("");
    setLocation("");
    await loadData(typeFilter);
  }

  async function handleApprove(id: string) {
    const res = await approveEvent(id);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setMessage(`Approved "${res.data.event.title}".`);
    await loadData(typeFilter);
  }

  async function handlePostpone(id: string) {
    const res = await updateEvent(id, { isPostponed: true });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setMessage(`Marked "${res.data.event.title}" as postponed and notified students.`);
    await loadData(typeFilter);
  }

  const isStaff = user && user.role !== "student";
  const isHodOrAdmin = user && (user.role === "hod" || user.role === "admin");

  if (loading) {
    return (
      <section className="card">
        <p className="muted">Loading campus events...</p>
      </section>
    );
  }

  if (!user) {
    return (
      <div className="stack">
        <section className="card sc-enter">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h1 className="card__title" style={{ margin: 0 }}>
                Campus Events &amp; Exams <span className="badge badge--pending">Demo Preview</span>
              </h1>
              <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
                Sign in to view live college events and publish announcements.
              </p>
            </div>
            <SignInButton />
          </div>
        </section>
        <section className="card stack sc-enter sc-enter--d1">
          {DEMO_EVENTS.map((ev) => (
            <div key={ev.id} className="list-item">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{ev.title}</strong>
                <span className="badge badge--ok">{ev.type}</span>
              </div>
              <div className="muted" style={{ fontSize: "0.84rem" }}>
                {new Date(ev.startsAt).toLocaleString()} · {ev.location}
              </div>
            </div>
          ))}
        </section>
      </div>
    );
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h1 className="card__title" style={{ margin: 0 }}>
              Campus Events & Exams
            </h1>
            <p className="muted" style={{ margin: 0 }}>
              Active published events are visible; expired events are automatically archived.
            </p>
          </div>
          {isStaff && (
            <div className="row">
              <button
                type="button"
                className={`btn ${tab === "active" ? "" : "btn--secondary"}`}
                onClick={() => setTab("active")}
              >
                Active ({events.length})
              </button>
              <button
                type="button"
                className={`btn ${tab === "history" ? "" : "btn--secondary"}`}
                onClick={() => setTab("history")}
              >
                Expired History ({history.length})
              </button>
            </div>
          )}
        </div>

        <div className="row" style={{ marginTop: "0.75rem" }}>
          <select
            className="input"
            style={{ maxWidth: "220px" }}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as EventTypeDto | "")}
          >
            <option value="">All event types</option>
            {EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        {message && (
          <p className="badge badge--ok" style={{ marginTop: "0.5rem" }}>
            {message}
          </p>
        )}
        {error && (
          <p className="error-text" style={{ marginTop: "0.5rem" }}>
            {error}
          </p>
        )}
      </section>

      {isStaff && (
        <section className="card">
          <h2 className="card__title">Create Event / Announcement</h2>
          <form className="grid-2" onSubmit={handleCreate}>
            <input
              className="input"
              placeholder="Event title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
            <select
              className="input"
              value={type}
              onChange={(e) => setType(e.target.value as EventTypeDto)}
            >
              {EVENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              className="input"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              required
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <input
              className="input"
              placeholder="Location (optional)"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
            <label className="stack" style={{ gap: "0.2rem" }}>
              <span className="muted" style={{ fontSize: "0.8rem" }}>
                Starts At
              </span>
              <input
                className="input"
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                required
              />
            </label>
            <label className="stack" style={{ gap: "0.2rem" }}>
              <span className="muted" style={{ fontSize: "0.8rem" }}>
                Expires At (optional)
              </span>
              <input
                className="input"
                type="datetime-local"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
            </label>
            <div>
              <button type="submit" className="btn">
                Create Event
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="stack">
        {(tab === "active" ? events : history).length === 0 ? (
          <div className="card">
            <p className="muted">No events found in this view.</p>
          </div>
        ) : (
          (tab === "active" ? events : history).map((ev) => (
            <div key={ev.id} className="card">
              <div
                className="row"
                style={{ justifyContent: "space-between", alignItems: "center" }}
              >
                <div>
                  <strong>{ev.title}</strong>
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {new Date(ev.startsAt).toLocaleString()}
                    {ev.location ? ` · ${ev.location}` : ""}
                    {ev.organizer ? ` · ${ev.organizer}` : ""}
                  </div>
                </div>
                <div className="row">
                  <span className="badge badge--ok">{ev.type}</span>
                  {ev.isPostponed && <span className="badge badge--pending">Postponed</span>}
                  {ev.status !== "published" && (
                    <span className="badge badge--pending">{ev.status}</span>
                  )}
                </div>
              </div>
              {ev.description && <p style={{ marginTop: "0.5rem" }}>{ev.description}</p>}
              {isStaff && tab === "active" && (
                <div className="row" style={{ marginTop: "0.5rem" }}>
                  {isHodOrAdmin && ev.status === "pending_approval" && (
                    <button type="button" className="btn" onClick={() => handleApprove(ev.id)}>
                      Approve & Publish
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => handlePostpone(ev.id)}
                  >
                    Mark Postponed
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </section>
    </div>
  );
}

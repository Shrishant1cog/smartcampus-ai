"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type {
  AuthenticatedUser,
  CurrentAndNextClassPayload,
  EventDto,
  LibraryResourceDto,
  NotificationDto,
} from "@smartcampus/contracts";
import {
  fetchCurrentAndNextClass,
  fetchCurrentUser,
  fetchEvents,
  fetchNotifications,
  fetchRelevantResources,
  googleSignInUrl,
} from "../lib/api";

export default function HomePage() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [nowClasses, setNowClasses] = useState<CurrentAndNextClassPayload | null>(null);
  const [events, setEvents] = useState<EventDto[]>([]);
  const [notes, setNotes] = useState<LibraryResourceDto[]>([]);
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then(async (result) => {
      if (!active) return;
      if (!result.ok) {
        setUser(null);
        setLoading(false);
        return;
      }
      setUser(result.data.user);
      const [ttRes, evRes, notesRes, notifRes] = await Promise.all([
        fetchCurrentAndNextClass(),
        fetchEvents({ limit: 4 }),
        fetchRelevantResources(),
        fetchNotifications(false, 4),
      ]);
      if (!active) return;
      if (ttRes.ok) setNowClasses(ttRes.data);
      if (evRes.ok) setEvents(evRes.data.events);
      if (notesRes.ok) setNotes(notesRes.data.relevant.slice(0, 4));
      if (notifRes.ok) setNotifications(notifRes.data.notifications);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <section className="card">
        <p className="muted">Loading workspace...</p>
      </section>
    );
  }

  if (user === null) {
    return (
      <div className="stack">
        <section className="card">
          <h1 className="card__title">SmartCampus AI</h1>
          <p className="muted">
            AI-powered academic resource library, live timetable, campus events, and WhatsApp
            assistant.
          </p>
          <div className="row" style={{ marginTop: "0.75rem" }}>
            <a className="btn" href={googleSignInUrl()}>
              Sign in with Google
            </a>
          </div>
        </section>
      </div>
    );
  }

  const isStaff = user.role === "teacher" || user.role === "hod" || user.role === "admin";

  return (
    <div className="stack">
      <section className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div className="row" style={{ alignItems: "center" }}>
            {user.photoUrl ? <img className="avatar" src={user.photoUrl} alt={user.name} /> : null}
            <div>
              <h1 className="card__title" style={{ margin: 0 }}>
                Welcome back, {user.name}
              </h1>
              <div className="muted">
                {user.email} · Role: <code>{user.role}</code>
              </div>
            </div>
          </div>
          <div className="row">
            <Link className="btn btn--secondary" href="/onboarding">
              Academic Profile
            </Link>
            <Link className="btn btn--secondary" href="/profile/whatsapp">
              WhatsApp
            </Link>
          </div>
        </div>
      </section>

      {isStaff && (
        <section className="card">
          <h2 className="card__title">Faculty & Admin Actions</h2>
          <div className="row">
            <Link className="btn" href="/notes">
              Upload & Review Notes
            </Link>
            <Link className="btn btn--secondary" href="/events">
              Manage Events
            </Link>
            <Link className="btn btn--secondary" href="/timetable">
              Timetable Manager
            </Link>
            <Link className="btn btn--secondary" href="/approvals">
              Approvals Queue
            </Link>
            {user.role === "admin" && (
              <Link className="btn btn--secondary" href="/admin/users">
                Admin Users
              </Link>
            )}
          </div>
        </section>
      )}

      <div className="grid-2">
        <section className="card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="card__title" style={{ margin: 0 }}>
              Current & Next Class
            </h2>
            <Link href="/timetable">Full timetable</Link>
          </div>
          <div className="stack" style={{ marginTop: "0.75rem" }}>
            <div className="list-item">
              <div className="muted" style={{ fontSize: "0.8rem" }}>
                NOW
              </div>
              {nowClasses?.currentClass ? (
                <div>
                  <strong>{nowClasses.currentClass.subject.name}</strong>
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {nowClasses.currentClass.startsAt.slice(11, 16)} –{" "}
                    {nowClasses.currentClass.endsAt.slice(11, 16)}
                  </div>
                </div>
              ) : (
                <div className="muted">No class right now</div>
              )}
            </div>
            <div className="list-item">
              <div className="muted" style={{ fontSize: "0.8rem" }}>
                NEXT
              </div>
              {nowClasses?.nextClass ? (
                <div>
                  <strong>{nowClasses.nextClass.subject.name}</strong>
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {nowClasses.nextClass.startsAt.slice(11, 16)} –{" "}
                    {nowClasses.nextClass.endsAt.slice(11, 16)}
                  </div>
                </div>
              ) : (
                <div className="muted">No upcoming class today</div>
              )}
            </div>
          </div>
        </section>

        <section className="card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="card__title" style={{ margin: 0 }}>
              Upcoming Events
            </h2>
            <Link href="/events">All events</Link>
          </div>
          <div className="stack" style={{ marginTop: "0.75rem" }}>
            {events.length === 0 ? (
              <p className="muted">No active upcoming events.</p>
            ) : (
              events.map((ev) => (
                <div key={ev.id} className="list-item">
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>{ev.title}</strong>
                    <span className="badge badge--ok">{ev.type}</span>
                  </div>
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {new Date(ev.startsAt).toLocaleString()}
                    {ev.location ? ` · ${ev.location}` : ""}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="card__title" style={{ margin: 0 }}>
              Relevant Notes
            </h2>
            <Link href="/notes">Open library</Link>
          </div>
          <div className="stack" style={{ marginTop: "0.75rem" }}>
            {notes.length === 0 ? (
              <p className="muted">No accepted notes yet for your scope.</p>
            ) : (
              notes.map((n) => (
                <div key={n.id} className="list-item">
                  <strong>{n.generatedName ?? n.originalName}</strong>
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {n.subjectName ?? "General"} · {n.category ?? "notes"}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="card__title" style={{ margin: 0 }}>
              Recent Notifications
            </h2>
            <Link href="/notifications">View all</Link>
          </div>
          <div className="stack" style={{ marginTop: "0.75rem" }}>
            {notifications.length === 0 ? (
              <p className="muted">You are all caught up.</p>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className="list-item">
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>{n.title}</strong>
                    {n.readAt === null && <span className="badge badge--pending">Unread</span>}
                  </div>
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {n.body}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

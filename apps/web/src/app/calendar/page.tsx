"use client";

import { useEffect, useState } from "react";
import type { AuthenticatedUser, EventDto } from "@smartcampus/contracts";
import { fetchCalendarEvents, fetchCurrentUser } from "../../lib/api";
import { SignInButton } from "../../components/SignInButton";
import { DEMO_EVENTS } from "../../lib/demo-data";

export default function CalendarPage() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [byDate, setByDate] = useState<Record<string, EventDto[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then(async (meRes) => {
      if (!active) return;
      if (!meRes.ok) {
        setUser(null);
        setLoading(false);
        return;
      }
      setUser(meRes.data.user);
      const res = await fetchCalendarEvents();
      if (!active) return;
      if (res.ok) {
        setByDate(res.data.byDate);
      } else {
        setError(res.error.message);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const sortedDates = Object.keys(byDate).sort();

  return (
    <div className="stack">
      <section className="card">
        <h1 className="card__title">Academic Calendar</h1>
        <p className="muted">
          Published active events, exams, and deadlines organized chronologically.
        </p>
      </section>

      {loading ? (
        <section className="card">
          <p className="muted">Loading calendar...</p>
        </section>
      ) : !user ? (
        <section className="card stack sc-enter">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="card__title" style={{ margin: 0 }}>
              Demo Schedule <span className="badge badge--pending">Demo Preview</span>
            </h2>
            <SignInButton />
          </div>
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
      ) : error ? (
        <section className="card">
          <p className="error-text">{error}</p>
        </section>
      ) : sortedDates.length === 0 ? (
        <section className="card">
          <p className="muted">No upcoming events scheduled.</p>
        </section>
      ) : (
        sortedDates.map((dateKey) => (
          <section key={dateKey} className="card">
            <h2 className="card__title">{new Date(`${dateKey}T00:00:00`).toDateString()}</h2>
            <div className="stack">
              {(byDate[dateKey] ?? []).map((ev) => (
                <div key={ev.id} className="list-item">
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>{ev.title}</strong>
                    <span className="badge badge--ok">{ev.type}</span>
                  </div>
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {new Date(ev.startsAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    {ev.location ? ` · ${ev.location}` : ""}
                    {ev.subject ? ` · ${ev.subject.name}` : ""}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

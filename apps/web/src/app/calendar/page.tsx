"use client";

import { useEffect, useState } from "react";
import type { EventDto } from "@smartcampus/contracts";
import { fetchCalendarEvents } from "../../lib/api";

export default function CalendarPage() {
  const [byDate, setByDate] = useState<Record<string, EventDto[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchCalendarEvents().then((res) => {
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

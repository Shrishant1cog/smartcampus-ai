"use client";

import { useEffect, useState } from "react";
import type {
  AuthenticatedUser,
  CurrentAndNextClassPayload,
  TimetableCellDto,
} from "@smartcampus/contracts";
import {
  fetchCurrentAndNextClass,
  fetchCurrentUser,
  fetchTimetable,
  googleSignInUrl,
} from "../../lib/api";

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function formatUtcTime(iso: string): string {
  const date = new Date(iso);
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export default function TimetablePage() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [entries, setEntries] = useState<TimetableCellDto[]>([]);
  const [nowClasses, setNowClasses] = useState<CurrentAndNextClassPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      const me = await fetchCurrentUser();
      if (!me.ok) {
        setUser(null);
        setLoading(false);
        return;
      }
      setUser(me.data.user);

      const [ttRes, nowRes] = await Promise.all([fetchTimetable(), fetchCurrentAndNextClass()]);
      if (ttRes.ok) {
        setEntries(ttRes.data.entries);
      } else {
        setError(ttRes.error.message);
      }
      if (nowRes.ok) {
        setNowClasses(nowRes.data);
      }
      setLoading(false);
    }
    void load();
  }, []);

  if (loading) {
    return <p className="muted">Loading timetable...</p>;
  }

  if (!user) {
    return (
      <section className="card">
        <h1 className="card__title">Sign in required</h1>
        <a className="btn" href={googleSignInUrl()}>
          Sign in with Google
        </a>
      </section>
    );
  }

  return (
    <div className="stack">
      {error ? <p className="error-text">{error}</p> : null}

      <div className="grid">
        <section className="card">
          <h2 className="card__title">Current Class</h2>
          {nowClasses?.currentClass ? (
            <div
              className="badge"
              style={{
                backgroundColor: `${nowClasses.currentClass.subject.colorSlot.hexColor}1a`,
                color: nowClasses.currentClass.subject.colorSlot.hexColor,
                border: `1px solid ${nowClasses.currentClass.subject.colorSlot.hexColor}`,
              }}
            >
              {nowClasses.currentClass.subject.name} (
              {formatUtcTime(nowClasses.currentClass.startsAt)}–
              {formatUtcTime(nowClasses.currentClass.endsAt)})
            </div>
          ) : (
            <p className="muted">No class in session right now.</p>
          )}
        </section>

        <section className="card">
          <h2 className="card__title">Next Class</h2>
          {nowClasses?.nextClass ? (
            <div
              className="badge"
              style={{
                backgroundColor: `${nowClasses.nextClass.subject.colorSlot.hexColor}1a`,
                color: nowClasses.nextClass.subject.colorSlot.hexColor,
                border: `1px solid ${nowClasses.nextClass.subject.colorSlot.hexColor}`,
              }}
            >
              {nowClasses.nextClass.subject.name} (
              {DAY_NAMES[nowClasses.nextClass.dayOfWeek - 1] ?? ""}{" "}
              {formatUtcTime(nowClasses.nextClass.startsAt)}–
              {formatUtcTime(nowClasses.nextClass.endsAt)})
            </div>
          ) : (
            <p className="muted">No upcoming classes scheduled.</p>
          )}
        </section>
      </div>

      <section className="card stack">
        <h1 className="card__title">Weekly Timetable</h1>
        {entries.length === 0 ? (
          <p className="muted">No timetable entries available for your current scope.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Day</th>
                <th>Time</th>
                <th>Subject</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((cell) => (
                <tr key={cell.id}>
                  <td>{DAY_NAMES[cell.dayOfWeek - 1] ?? `Day ${cell.dayOfWeek}`}</td>
                  <td>
                    {formatUtcTime(cell.startsAt)}–{formatUtcTime(cell.endsAt)}
                  </td>
                  <td>
                    <span
                      className="badge"
                      style={{
                        backgroundColor: `${cell.subject.colorSlot.hexColor}1a`,
                        color: cell.subject.colorSlot.hexColor,
                        border: `1px solid ${cell.subject.colorSlot.hexColor}`,
                      }}
                    >
                      {cell.subject.name}
                    </span>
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

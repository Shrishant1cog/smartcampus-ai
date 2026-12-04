"use client";

import { useEffect, useState } from "react";
import type {
  AuthenticatedUser,
  CurrentAndNextClassPayload,
  TimetableCellDto,
} from "@smartcampus/contracts";
import { fetchCurrentAndNextClass, fetchCurrentUser, fetchTimetable } from "../../lib/api";
import { LoadingScreen } from "../../components/LoadingScreen";
import { SignInButton } from "../../components/SignInButton";
import { DEMO_CLASSES } from "../../lib/demo-data";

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
    return <LoadingScreen message="Loading timetable…" />;
  }

  if (!user) {
    return (
      <div className="stack">
        <section className="card sc-enter">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h1 className="card__title" style={{ margin: 0 }}>
                Timetable <span className="badge badge--pending">Demo Preview</span>
              </h1>
              <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
                Sign in to view your live class schedule.
              </p>
            </div>
            <SignInButton />
          </div>
        </section>
        <section className="card stack sc-enter sc-enter--d1">
          {DEMO_CLASSES.map((c) => (
            <div key={c.id} className="list-item" style={{ borderLeft: `4px solid ${c.colorHex}` }}>
              <strong>
                {c.code} · {c.subject}
              </strong>
              <div className="muted" style={{ fontSize: "0.84rem" }}>
                {c.day} · {c.time} · {c.teacher}
              </div>
            </div>
          ))}
        </section>
      </div>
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

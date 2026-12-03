"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { EventDto, LibraryResourceDto } from "@smartcampus/contracts";
import { fetchEvents, fetchLibraryResources } from "../../lib/api";

export default function AssignmentsPage() {
  const [assignmentEvents, setAssignmentEvents] = useState<EventDto[]>([]);
  const [assignmentFiles, setAssignmentFiles] = useState<LibraryResourceDto[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void Promise.all([fetchEvents({ type: "assignment" }), fetchLibraryResources({})]).then(
      ([evRes, libRes]) => {
        if (!active) return;
        if (evRes.ok) setAssignmentEvents(evRes.data.events);
        if (libRes.ok) {
          setAssignmentFiles(libRes.data.resources.filter((r) => r.category === "assignment"));
        }
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="stack">
      <section className="card">
        <h1 className="card__title">Assignments</h1>
        <p className="muted">
          Upcoming assignment deadlines and AI-indexed assignment sheets for your branch.
        </p>
      </section>

      {loading ? (
        <section className="card">
          <p className="muted">Loading assignments...</p>
        </section>
      ) : (
        <div className="grid-2">
          <section className="card">
            <h2 className="card__title">Upcoming Deadlines</h2>
            {assignmentEvents.length === 0 ? (
              <p className="muted">No active assignment deadlines.</p>
            ) : (
              <div className="stack">
                {assignmentEvents.map((ev) => (
                  <div key={ev.id} className="list-item">
                    <strong>{ev.title}</strong>
                    <div className="muted" style={{ fontSize: "0.85rem" }}>
                      Due: {new Date(ev.startsAt).toLocaleString()}
                      {ev.subject ? ` · ${ev.subject.name}` : ""}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <h2 className="card__title" style={{ margin: 0 }}>
                Assignment Sheets
              </h2>
              <Link href="/notes">Open Notes Library</Link>
            </div>
            {assignmentFiles.length === 0 ? (
              <p className="muted" style={{ marginTop: "0.75rem" }}>
                No assignment files uploaded yet.
              </p>
            ) : (
              <div className="stack" style={{ marginTop: "0.75rem" }}>
                {assignmentFiles.map((f) => (
                  <div key={f.id} className="list-item">
                    <strong>{f.generatedName ?? f.originalName}</strong>
                    <div className="muted" style={{ fontSize: "0.85rem" }}>
                      {f.subjectName ?? "General"} · v{f.version}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

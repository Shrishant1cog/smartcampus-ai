"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { AdminTelemetryPayload, AuthenticatedUser } from "@smartcampus/contracts";
import { fetchAdminTelemetry } from "../lib/api";
import { LoadingScreen } from "./LoadingScreen";

export function AdminHomeDashboard({ user }: { readonly user: AuthenticatedUser }) {
  const [telemetry, setTelemetry] = useState<AdminTelemetryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchAdminTelemetry().then((res) => {
      if (!active) return;
      if (res.ok) {
        setTelemetry(res.data);
      } else {
        setError(res.error.message);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return <LoadingScreen message="Loading admin telemetry & app performance…" />;
  }

  if (error || !telemetry) {
    return (
      <section className="card sc-enter">
        <h1 className="card__title">Admin Control Center</h1>
        <p className="error-text">{error ?? "Unable to load admin telemetry."}</p>
      </section>
    );
  }

  const totalUsers =
    telemetry.roleCounts.student +
    telemetry.roleCounts.teacher +
    telemetry.roleCounts.hod +
    telemetry.roleCounts.admin;
  const maxRoleCount = Math.max(
    1,
    telemetry.roleCounts.student,
    telemetry.roleCounts.teacher,
    telemetry.roleCounts.hod,
    telemetry.roleCounts.admin,
  );
  const maxLatency = Math.max(1, ...telemetry.apps.map((a) => a.latencyMs ?? 0));

  return (
    <div className="stack">
      <section className="card sc-hero-card sc-enter">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h1 className="card__title" style={{ margin: 0 }}>
              Admin Control Center
            </h1>
            <div className="muted" style={{ fontSize: "0.88rem" }}>
              {user.name} · {user.email}
            </div>
          </div>
          <div className="row">
            <Link className="btn sc-btn-primary" href="/admin/users">
              Manage Users &amp; Permissions
            </Link>
            <Link className="btn btn--secondary" href="/admin/settings/ai">
              API Keys &amp; AI
            </Link>
            <Link className="btn btn--secondary" href="/admin/whatsapp">
              WhatsApp QR
            </Link>
            <Link className="btn btn--secondary" href="/approvals">
              Approvals ({telemetry.pendingApprovals.teachers + telemetry.pendingApprovals.students}
              )
            </Link>
          </div>
        </div>
      </section>

      {/* Role & Approval Summary Cards */}
      <div className="sc-stat-grid sc-enter sc-enter--d1">
        <div className="card sc-stat-card sc-stat-card--blue">
          <div className="sc-stat-card__label">Total Users</div>
          <div className="sc-stat-card__value">{totalUsers}</div>
          <div className="muted" style={{ fontSize: "0.8rem" }}>
            {telemetry.statusCounts.active} active · {telemetry.statusCounts.suspended} suspended
          </div>
        </div>
        <div className="card sc-stat-card sc-stat-card--green">
          <div className="sc-stat-card__label">Students</div>
          <div className="sc-stat-card__value">{telemetry.roleCounts.student}</div>
          <div className="muted" style={{ fontSize: "0.8rem" }}>
            {telemetry.pendingApprovals.students} pending verification
          </div>
        </div>
        <div className="card sc-stat-card sc-stat-card--amber">
          <div className="sc-stat-card__label">Teachers &amp; Head Teachers</div>
          <div className="sc-stat-card__value">
            {telemetry.roleCounts.teacher} / {telemetry.roleCounts.hod}
          </div>
          <div className="muted" style={{ fontSize: "0.8rem" }}>
            {telemetry.pendingApprovals.teachers} teacher requests pending
          </div>
        </div>
        <div className="card sc-stat-card sc-stat-card--red">
          <div className="sc-stat-card__label">Recent User Errors</div>
          <div className="sc-stat-card__value">{telemetry.recentErrorsByUser.length}</div>
          <div className="muted" style={{ fontSize: "0.8rem" }}>
            AI success: {telemetry.aiSummary.successRatePct}% · Fallbacks:{" "}
            {telemetry.aiSummary.fallbackCount}
          </div>
        </div>
      </div>

      {/* 3-App Performance & Role Statistics Graphs */}
      <div className="grid-2 sc-enter sc-enter--d2">
        <section className="card stack">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="card__title" style={{ margin: 0 }}>
              All 3 Apps Performance Graph
            </h2>
            <span className="muted" style={{ fontSize: "0.8rem" }}>
              Web · API · Python AI
            </span>
          </div>

          <div className="stack" style={{ gap: "0.9rem" }}>
            {telemetry.apps.map((app) => {
              const latencyPct = Math.max(8, Math.round(((app.latencyMs ?? 0) / maxLatency) * 100));
              const colorClass =
                app.app === "web"
                  ? "sc-bar-fill--blue"
                  : app.app === "api"
                    ? "sc-bar-fill--green"
                    : "sc-bar-fill--amber";
              return (
                <div key={app.app} className="stack" style={{ gap: "0.35rem" }}>
                  <div
                    className="row"
                    style={{ justifyContent: "space-between", alignItems: "center" }}
                  >
                    <strong>{app.label}</strong>
                    <div className="row" style={{ gap: "0.4rem", alignItems: "center" }}>
                      <span
                        className={`badge ${app.status === "healthy" ? "badge--ok" : "badge--danger"}`}
                      >
                        {app.status}
                      </span>
                      <span className="muted" style={{ fontSize: "0.82rem" }}>
                        {app.latencyMs !== null ? `${app.latencyMs}ms` : "—"} · {app.successRatePct}
                        % ok
                      </span>
                    </div>
                  </div>
                  <div className="sc-bar-track" title={`Success rate ${app.successRatePct}%`}>
                    <div
                      className={`sc-bar-fill ${colorClass}`}
                      style={{ width: `${Math.max(6, app.successRatePct)}%` }}
                    />
                  </div>
                  <div className="muted" style={{ fontSize: "0.78rem" }}>
                    Requests: {app.requests} · Errors: {app.errors} · Relative latency: {latencyPct}
                    %
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card stack">
          <h2 className="card__title" style={{ margin: 0 }}>
            Users &amp; Roles Distribution
          </h2>
          <div className="stack" style={{ gap: "0.85rem" }}>
            {(
              [
                {
                  label: "Students",
                  count: telemetry.roleCounts.student,
                  cls: "sc-bar-fill--blue",
                },
                {
                  label: "Teachers",
                  count: telemetry.roleCounts.teacher,
                  cls: "sc-bar-fill--green",
                },
                {
                  label: "Head Teachers (HOD)",
                  count: telemetry.roleCounts.hod,
                  cls: "sc-bar-fill--amber",
                },
                { label: "Admins", count: telemetry.roleCounts.admin, cls: "sc-bar-fill--red" },
              ] as const
            ).map((row) => (
              <div key={row.label} className="stack" style={{ gap: "0.3rem" }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span>{row.label}</span>
                  <strong>{row.count}</strong>
                </div>
                <div className="sc-bar-track">
                  <div
                    className={`sc-bar-fill ${row.cls}`}
                    style={{
                      width: `${Math.max(4, Math.round((row.count / maxRoleCount) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Errors by User */}
      <section className="card stack sc-enter sc-enter--d3">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 className="card__title" style={{ margin: 0 }}>
            Errors by User
          </h2>
          <Link className="sc-text-btn" href="/admin/users">
            Open User Permissions →
          </Link>
        </div>

        {telemetry.recentErrorsByUser.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No user errors recorded.
          </p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Category</th>
                <th>Detail</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {telemetry.recentErrorsByUser.slice(0, 12).map((err) => (
                <tr key={err.id}>
                  <td>
                    <div>{err.userName}</div>
                    <div className="muted" style={{ fontSize: "0.8rem" }}>
                      {err.userEmail}
                    </div>
                  </td>
                  <td>
                    <span className="badge badge--pending">{err.userRole}</span>
                  </td>
                  <td>
                    <code>{err.category}</code>
                  </td>
                  <td style={{ maxWidth: "260px", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {err.detail}
                  </td>
                  <td className="muted" style={{ fontSize: "0.8rem" }}>
                    {new Date(err.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* User Performance Table */}
      <section className="card stack sc-enter sc-enter--d3">
        <h2 className="card__title" style={{ margin: 0 }}>
          User Activity &amp; Performance
        </h2>
        <table className="table">
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Sessions</th>
              <th>Uploads / Events</th>
              <th>AI Calls</th>
              <th>Errors</th>
              <th>Last Active</th>
            </tr>
          </thead>
          <tbody>
            {telemetry.userPerformance.slice(0, 15).map((u) => (
              <tr key={u.id}>
                <td>
                  <div>{u.name}</div>
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    {u.email}
                  </div>
                </td>
                <td>
                  <span className="badge badge--ok">{u.role}</span>
                </td>
                <td>{u.sessionsCount}</td>
                <td>
                  {u.uploadsCount} / {u.eventsCount}
                </td>
                <td>{u.aiRequestsCount}</td>
                <td>
                  <span className={u.errorCount > 0 ? "badge badge--danger" : "muted"}>
                    {u.errorCount}
                  </span>
                </td>
                <td className="muted" style={{ fontSize: "0.8rem" }}>
                  {u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleString() : "Never"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

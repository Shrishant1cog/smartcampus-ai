"use client";

import { useEffect, useState } from "react";
import {
  ACCOUNT_STATUSES,
  USER_ROLES,
  type AcademicCatalogPayload,
  type AccountStatus,
  type AdminTelemetryPayload,
  type AdminUserSummary,
  type AuthenticatedUser,
  type UserRole,
} from "@smartcampus/contracts";
import {
  fetchAdminTelemetry,
  fetchAdminUsers,
  fetchCurrentUser,
  fetchOnboardingCatalog,
  updateAdminEmailVerified,
  updateAdminHodBranches,
  updateAdminTeacherBranches,
  updateAdminUserRole,
  updateAdminUserStatus,
} from "../../../lib/api";
import { LoadingScreen } from "../../../components/LoadingScreen";
import { SignInButton } from "../../../components/SignInButton";

export default function AdminUsersPage() {
  const [me, setMe] = useState<AuthenticatedUser | null>(null);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [telemetry, setTelemetry] = useState<AdminTelemetryPayload | null>(null);
  const [catalog, setCatalog] = useState<AcademicCatalogPayload | null>(null);
  const [roleFilter, setRoleFilter] = useState<UserRole | "all">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadAdminData() {
    setLoading(true);
    setError(null);
    const current = await fetchCurrentUser();
    if (!current.ok) {
      setMe(null);
      setLoading(false);
      return;
    }
    setMe(current.data.user);

    if (current.data.user.role === "admin") {
      const [usersRes, catRes, telRes] = await Promise.all([
        fetchAdminUsers(),
        fetchOnboardingCatalog(),
        fetchAdminTelemetry(),
      ]);
      if (usersRes.ok) setUsers(usersRes.data.users);
      if (catRes.ok) setCatalog(catRes.data);
      if (telRes.ok) setTelemetry(telRes.data);
    }
    setLoading(false);
  }

  useEffect(() => {
    void loadAdminData();
  }, []);

  async function handleRoleChange(userId: string, role: UserRole) {
    setError(null);
    const res = await updateAdminUserRole(userId, role);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadAdminData();
  }

  async function handleStatusChange(userId: string, accountStatus: AccountStatus) {
    setError(null);
    const res = await updateAdminUserStatus(userId, accountStatus);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadAdminData();
  }

  async function handleToggleVerified(user: AdminUserSummary) {
    setError(null);
    const res = await updateAdminEmailVerified(user.id, !(user.emailVerified ?? false));
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadAdminData();
  }

  async function handleToggleHodBranch(user: AdminUserSummary, branchId: string) {
    setError(null);
    const current = new Set(user.hodBranchIds);
    if (current.has(branchId)) {
      current.delete(branchId);
    } else {
      current.add(branchId);
    }
    const res = await updateAdminHodBranches(user.id, [...current]);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadAdminData();
  }

  async function handleToggleTeacherBranch(user: AdminUserSummary, branchId: string) {
    setError(null);
    const current = new Set(user.teacherBranchIds ?? []);
    if (current.has(branchId)) {
      current.delete(branchId);
    } else {
      current.add(branchId);
    }
    const res = await updateAdminTeacherBranches(user.id, [...current]);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    await loadAdminData();
  }

  if (loading) {
    return <LoadingScreen message="Loading users, permissions & statistics…" />;
  }

  if (!me) {
    return (
      <section className="card stack sc-enter">
        <h1 className="card__title">Sign in required</h1>
        <p className="muted">Sign in with an administrator account to manage users.</p>
        <div>
          <SignInButton />
        </div>
      </section>
    );
  }

  if (me.role !== "admin") {
    return (
      <section className="card sc-enter">
        <h1 className="card__title">Admin Console</h1>
        <p className="muted">Only platform administrators can manage roles and permissions.</p>
      </section>
    );
  }

  const perfById = new Map((telemetry?.userPerformance ?? []).map((p) => [p.id, p]));
  const filteredUsers = roleFilter === "all" ? users : users.filter((u) => u.role === roleFilter);

  return (
    <div className="stack">
      <section className="card stack sc-enter">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h1 className="card__title" style={{ margin: 0 }}>
              Users, Permissions &amp; Performance
            </h1>
            <p className="muted" style={{ margin: 0, fontSize: "0.85rem" }}>
              Manage roles, account status, branch permissions, and per-user activity &amp; errors.
            </p>
          </div>
          <div className="row">
            {(["all", ...USER_ROLES] as const).map((r) => (
              <button
                key={r}
                type="button"
                className={`btn ${roleFilter === r ? "sc-btn-primary" : "btn--secondary"}`}
                onClick={() => setRoleFilter(r)}
              >
                {r === "all" ? `All (${users.length})` : r.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {error ? <p className="error-text">{error}</p> : null}

        <table className="table">
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Status &amp; Verified</th>
              <th>HOD / Teacher Branches</th>
              <th>Stats (Sess / Files / AI / Err)</th>
            </tr>
          </thead>
          <tbody>
            {filteredUsers.map((u) => {
              const perf = perfById.get(u.id);
              return (
                <tr key={u.id}>
                  <td>
                    <div>
                      <strong>{u.name}</strong>
                    </div>
                    <div className="muted" style={{ fontSize: "0.82rem" }}>
                      {u.email}
                    </div>
                    {u.whatsappPhoneE164 && (
                      <div className="muted" style={{ fontSize: "0.78rem" }}>
                        WA: {u.whatsappPhoneE164}
                      </div>
                    )}
                  </td>
                  <td>
                    <select
                      className="select"
                      aria-label={`Role for ${u.email}`}
                      value={u.role}
                      onChange={(e) => handleRoleChange(u.id, e.target.value as UserRole)}
                    >
                      {USER_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <div className="stack" style={{ gap: "0.35rem" }}>
                      <select
                        className="select"
                        aria-label={`Status for ${u.email}`}
                        value={u.accountStatus}
                        onChange={(e) => handleStatusChange(u.id, e.target.value as AccountStatus)}
                      >
                        {ACCOUNT_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className={`btn ${u.emailVerified ? "" : "btn--secondary"}`}
                        style={{ fontSize: "0.75rem", padding: "0.25rem 0.55rem" }}
                        onClick={() => handleToggleVerified(u)}
                      >
                        {u.emailVerified ? "Email Verified" : "Mark Verified"}
                      </button>
                    </div>
                  </td>
                  <td>
                    <div className="stack" style={{ gap: "0.35rem" }}>
                      <div className="row" style={{ gap: "0.25rem", flexWrap: "wrap" }}>
                        <span className="muted" style={{ fontSize: "0.75rem" }}>
                          HOD:
                        </span>
                        {(catalog?.branches ?? []).map((b) => {
                          const granted = u.hodBranchIds.includes(b.id);
                          return (
                            <button
                              key={`hod-${b.id}`}
                              type="button"
                              className={`btn ${granted ? "" : "btn--secondary"}`}
                              style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem" }}
                              onClick={() => handleToggleHodBranch(u, b.id)}
                            >
                              {b.code}
                            </button>
                          );
                        })}
                      </div>
                      <div className="row" style={{ gap: "0.25rem", flexWrap: "wrap" }}>
                        <span className="muted" style={{ fontSize: "0.75rem" }}>
                          Teacher:
                        </span>
                        {(catalog?.branches ?? []).map((b) => {
                          const granted = (u.teacherBranchIds ?? []).includes(b.id);
                          return (
                            <button
                              key={`tea-${b.id}`}
                              type="button"
                              className={`btn ${granted ? "" : "btn--secondary"}`}
                              style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem" }}
                              onClick={() => handleToggleTeacherBranch(u, b.id)}
                            >
                              {b.code}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </td>
                  <td>
                    {perf ? (
                      <div className="stack" style={{ gap: "0.2rem", fontSize: "0.82rem" }}>
                        <div>
                          {perf.sessionsCount} sess · {perf.uploadsCount} files ·{" "}
                          {perf.aiRequestsCount} AI
                        </div>
                        <div>
                          Errors:{" "}
                          <span className={perf.errorCount > 0 ? "badge badge--danger" : ""}>
                            {perf.errorCount}
                          </span>
                        </div>
                      </div>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}

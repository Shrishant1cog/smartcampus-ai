"use client";

import { useEffect, useState } from "react";
import {
  ACCOUNT_STATUSES,
  USER_ROLES,
  type AcademicCatalogPayload,
  type AccountStatus,
  type AdminUserSummary,
  type AuthenticatedUser,
  type UserRole,
} from "@smartcampus/contracts";
import {
  fetchAdminUsers,
  fetchCurrentUser,
  fetchOnboardingCatalog,
  googleSignInUrl,
  updateAdminHodBranches,
  updateAdminUserRole,
  updateAdminUserStatus,
} from "../../../lib/api";

export default function AdminUsersPage() {
  const [me, setMe] = useState<AuthenticatedUser | null>(null);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [catalog, setCatalog] = useState<AcademicCatalogPayload | null>(null);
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
      const [usersRes, catRes] = await Promise.all([fetchAdminUsers(), fetchOnboardingCatalog()]);
      if (usersRes.ok) setUsers(usersRes.data.users);
      if (catRes.ok) setCatalog(catRes.data);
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

  if (loading) {
    return <p className="muted">Loading admin user management...</p>;
  }

  if (!me) {
    return (
      <section className="card">
        <h1 className="card__title">Sign in required</h1>
        <a className="btn" href={googleSignInUrl()}>
          Sign in with Google
        </a>
      </section>
    );
  }

  if (me.role !== "admin") {
    return (
      <section className="card">
        <h1 className="card__title">Admin Console</h1>
        <p className="muted">Only platform administrators can manage roles and HOD branches.</p>
      </section>
    );
  }

  return (
    <div className="stack">
      <section className="card stack">
        <h1 className="card__title">HOD Authorization &amp; Account Management</h1>
        {error ? <p className="error-text">{error}</p> : null}

        <table className="table">
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Status</th>
              <th>HOD Branches</th>
              <th>WhatsApp</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>
                  <div>{u.name}</div>
                  <div className="muted">{u.email}</div>
                </td>
                <td>
                  <select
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
                  <select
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
                </td>
                <td>
                  <div className="row">
                    {(catalog?.branches ?? []).map((b) => {
                      const granted = u.hodBranchIds.includes(b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          className={`btn ${granted ? "" : "btn--secondary"}`}
                          onClick={() => handleToggleHodBranch(u, b.id)}
                        >
                          {b.code}
                        </button>
                      );
                    })}
                  </div>
                </td>
                <td>{u.whatsappPhoneE164 ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

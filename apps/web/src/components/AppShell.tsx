"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { AuthenticatedUser } from "@smartcampus/contracts";
import { fetchCurrentUser, fetchNotifications, googleSignInUrl, logoutSession } from "../lib/api";

interface NavItem {
  readonly href: string;
  readonly label: string;
  readonly badge?: number;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then((res) => {
      if (!active) return;
      if (res.ok) {
        setUser(res.data.user);
        void fetchNotifications(true, 1).then((nRes) => {
          if (active && nRes.ok) {
            setUnreadCount(nRes.data.unreadCount);
          }
        });
      } else {
        setUser(null);
        setUnreadCount(0);
      }
    });
    return () => {
      active = false;
    };
  }, [pathname]);

  async function handleLogout() {
    await logoutSession();
    setUser(null);
    setUnreadCount(0);
    window.location.href = "/";
  }

  const navItems: NavItem[] = [
    { href: "/", label: "Home" },
    { href: "/notes", label: "Notes" },
    { href: "/events", label: "Events" },
    { href: "/calendar", label: "Calendar" },
    { href: "/timetable", label: "Timetable" },
    { href: "/assignments", label: "Assignments" },
    {
      href: "/notifications",
      label: "Notifications",
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
    { href: "/onboarding", label: "Registration" },
    { href: "/profile/whatsapp", label: "WhatsApp" },
  ];

  if (user && (user.role === "teacher" || user.role === "hod" || user.role === "admin")) {
    navItems.push({ href: "/approvals", label: "Approvals" });
  }
  if (user && user.role === "admin") {
    navItems.push({ href: "/admin/users", label: "Admin" });
  }

  return (
    <div className="app-layout">
      <aside className={`sidebar ${mobileOpen ? "sidebar--open" : ""}`} aria-label="Sidebar">
        <div className="sidebar__brand">
          <Link href="/" className="sidebar__logo" onClick={() => setMobileOpen(false)}>
            SmartCampus AI
          </Link>
          <button
            type="button"
            className="sidebar__toggle"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Toggle navigation"
          >
            {mobileOpen ? "✕" : "☰"}
          </button>
        </div>

        <nav className="sidebar__nav" aria-label="Primary">
          {navItems.map((item) => {
            const isActive = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`sidebar__link ${isActive ? "sidebar__link--active" : ""}`}
                onClick={() => setMobileOpen(false)}
              >
                <span>{item.label}</span>
                {item.badge !== undefined && <span className="sidebar__badge">{item.badge}</span>}
              </Link>
            );
          })}
        </nav>

        <div className="sidebar__footer">
          {user ? (
            <div className="sidebar__user">
              <div className="sidebar__user-name">{user.name}</div>
              <div className="muted" style={{ fontSize: "0.8rem" }}>
                {user.role.toUpperCase()}
              </div>
              <button
                type="button"
                className="btn btn--secondary"
                style={{ width: "100%", marginTop: "0.5rem" }}
                onClick={handleLogout}
              >
                Sign out
              </button>
            </div>
          ) : (
            <a
              className="btn"
              style={{ width: "100%", textAlign: "center" }}
              href={googleSignInUrl()}
            >
              Sign in with Google
            </a>
          )}
        </div>
      </aside>

      <main className="app-main">
        <div className="app-main__inner">{children}</div>
      </main>
    </div>
  );
}

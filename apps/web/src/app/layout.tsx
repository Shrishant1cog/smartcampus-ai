import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SmartCampus AI",
  description: "AI-powered college information and resource management",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <header className="shell__header">
            <span className="shell__brand">SmartCampus AI</span>
            <span className="shell__badge">Phase 1B — foundation</span>
          </header>
          <main className="shell__main">{children}</main>
        </div>
      </body>
    </html>
  );
}

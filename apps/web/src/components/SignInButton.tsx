"use client";

import Link from "next/link";

export function SignInButton({ label = "Sign In" }: { readonly label?: string }) {
  return (
    <Link href="/signin" className="btn sc-btn-primary">
      {label}
    </Link>
  );
}

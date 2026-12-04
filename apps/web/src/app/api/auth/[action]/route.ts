import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const ALLOWED_ACTIONS = new Set(["login", "register", "forgot-password", "reset-password"]);

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (!ALLOWED_ACTIONS.has(action)) {
    return NextResponse.json(
      { ok: false, error: { code: "NOT_FOUND", message: "Unsupported auth action." } },
      { status: 404 },
    );
  }

  const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000";
  const body = await request.text();

  const upstream = await fetch(`${apiBase}/auth/${action}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body,
    cache: "no-store",
  });

  const payload = await upstream.json();
  const response = NextResponse.json(payload, {
    status: upstream.status,
    headers: {
      "Cache-Control": "no-store",
    },
  });

  const setCookies = upstream.headers.getSetCookie?.() ?? [];
  for (const cookie of setCookies) {
    response.headers.append("Set-Cookie", cookie);
  }

  return response;
}

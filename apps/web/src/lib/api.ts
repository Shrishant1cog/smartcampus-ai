import type { HealthPayload } from "@smartcampus/contracts";

/**
 * Typed access to the single SmartCampus AI backend.
 *
 * The web client never talks to the database — only to this API. The response
 * shape comes from the shared contracts package so web, mobile, and WhatsApp
 * stay in step.
 */
export async function fetchApiHealth(signal?: AbortSignal): Promise<HealthPayload | null> {
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:4000";

  try {
    const response = await fetch(`${baseUrl}/health`, {
      signal,
      cache: "no-store",
    });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as HealthPayload;
  } catch {
    return null;
  }
}

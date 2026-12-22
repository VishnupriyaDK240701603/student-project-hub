import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { Logger } from "@/lib/logger";
import { runInviteExpirationJob } from "@/lib/lifecycle/invite-expiration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hasValidCronSecret(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const authorization = request.headers.get("authorization") || "";
  const provided = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const expectedBytes = Buffer.from(secret);
  const providedBytes = Buffer.from(provided);
  return expectedBytes.length === providedBytes.length && timingSafeEqual(expectedBytes, providedBytes);
}

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Invite expiration cron is not configured." }, { status: 503 });
  }
  if (!hasValidCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const result = await runInviteExpirationJob();
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    Logger.error("invite_expiration_cron_failed", {
      error: error instanceof Error ? error : { message: String(error) },
    });
    return NextResponse.json({ error: "Invite expiration failed." }, { status: 500 });
  }
}

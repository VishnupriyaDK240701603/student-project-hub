import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { Logger } from "@/lib/logger";
import { runGraduationDeactivationJob } from "@/lib/lifecycle/graduation";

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

async function run(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Graduation cron is not configured." }, { status: 503 });
  }
  if (!hasValidCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const result = await runGraduationDeactivationJob();
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    Logger.error("graduation_deactivation_cron_failed", {
      error: error instanceof Error ? error : { message: String(error) },
    });
    return NextResponse.json({ error: "Graduation deactivation failed." }, { status: 500 });
  }
}

// Vercel Cron invokes a GET request. POST is supported for other schedulers.
export const GET = run;
export const POST = run;

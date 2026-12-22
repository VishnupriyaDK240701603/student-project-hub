import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { Logger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";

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
    return NextResponse.json({ error: "Application file retention cron is not configured." }, { status: 503 });
  }
  if (!hasValidCronSecret(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const admin = createAdminSupabaseClient();
    if (!admin) {
      return NextResponse.json({ error: "Supabase service-role credentials are required." }, { status: 503 });
    }

    const nowIso = new Date().toISOString();
    const { data: expiredFiles, error: expiredFilesError } = await admin
      .from("application_files")
      .select("id, storage_path")
      .not("retention_expires_at", "is", null)
      .lte("retention_expires_at", nowIso)
      .limit(500);

    if (expiredFilesError) {
      return NextResponse.json({ error: expiredFilesError.message }, { status: 500 });
    }

    const files = expiredFiles || [];
    const paths = files.map((f) => f.storage_path).filter(Boolean);
    if (paths.length > 0) {
      for (const bucket of ["application-files", "resumes"]) {
        const { error: storageError } = await admin.storage.from(bucket).remove(paths);
        if (storageError) {
          Logger.warn("application_file_retention_storage_cleanup_failed", { metadata: { bucket, error: storageError.message } });
        }
      }
      const ids = files.map((f) => f.id);
      const { error: deleteError } = await admin.from("application_files").delete().in("id", ids);
      if (deleteError) {
        return NextResponse.json({ error: deleteError.message }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true, deletedFiles: files.length });
  } catch (error) {
    Logger.error("application_file_retention_cron_failed", {
      error: error instanceof Error ? error : { message: String(error) },
    });
    return NextResponse.json({ error: "Application file retention cleanup failed." }, { status: 500 });
  }
}

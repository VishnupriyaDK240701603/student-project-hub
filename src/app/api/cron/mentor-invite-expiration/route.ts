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
    return NextResponse.json({ error: "Mentor invite expiration cron is not configured." }, { status: 503 });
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
    const { data, error } = await admin.rpc("expire_stale_mentor_invites_unchecked", { p_current_time: nowIso });
    if (error) {
      // Fallback: expire directly if unchecked RPC name differs
      const { data: expiredList, error: listError } = await admin
        .from("mentor_invites")
        .select("id, invited_by, room_id")
        .eq("status", "selected")
        .lte("expires_at", nowIso);
      if (listError) return NextResponse.json({ error: listError.message }, { status: 500 });
      const ids = (expiredList || []).map((r) => r.id);
      if (ids.length > 0) {
        const { error: updateError } = await admin.from("mentor_invites").update({ status: "expired" }).in("id", ids);
        if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });
      }
      return NextResponse.json({ success: true, expiredCount: ids.length, fallback: true });
    }

    const result = data as { expired_count?: number; expired_ids?: string[]; success?: boolean } | number | null;
    const expiredCount = typeof result === "number" ? result : (result?.expired_count ?? 0);
    return NextResponse.json({ success: true, expiredCount });
  } catch (error) {
    Logger.error("mentor_invite_expiration_cron_failed", {
      error: error instanceof Error ? error : { message: String(error) },
    });
    return NextResponse.json({ error: "Mentor invite expiration failed." }, { status: 500 });
  }
}

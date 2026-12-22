import { createAdminSupabaseClient } from "@/lib/supabase/server";

export interface InviteExpirationResult {
  expiredCount: number;
}

export async function runInviteExpirationJob(): Promise<InviteExpirationResult> {
  const supabase = createAdminSupabaseClient();
  if (!supabase) {
    throw new Error("Supabase service-role credentials are required for invite expiration.");
  }

  const { data, error } = await supabase.rpc("expire_pending_application_invites");
  if (error) {
    throw new Error(`Failed to expire pending application invites: ${error.message}`);
  }
  if (typeof data !== "number" || !Number.isInteger(data) || data < 0) {
    throw new Error("Invite expiration returned an invalid expired-count result.");
  }
  return { expiredCount: data };
}

"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { sanitizeText } from "@/lib/sanitize";
import type { ActionResult } from "./rooms";

/**
 * 1. Moderator Deactivates or Reactivates Staff Account (Spec F15 Requirement 2)
 */
export async function toggleStaffDeactivationAction(params: {
  staffId: string;
  deactivate: boolean;
  reason?: string;
}): Promise<ActionResult<{ success: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // Moderator check
  const { data: modRole, error: modRoleError } = await supabase
    .from("app_roles")
    .select("role")
    .eq("user_id", user.id)
    .eq("role", "moderator")
    .maybeSingle();

  if (modRoleError) {
    return { success: false, error: modRoleError.message };
  }
  if (!modRole) {
    return { success: false, error: "Forbidden: Moderator role required." };
  }

  // Fetch staff profile
  const { data: staffProfile, error: profErr } = await supabase
    .from("profiles")
    .select("id, kind, is_deactivated")
    .eq("id", params.staffId)
    .maybeSingle();

  if (profErr) {
    return { success: false, error: profErr.message };
  }
  if (!staffProfile) {
    return { success: false, error: "Staff member profile not found." };
  }

  if (staffProfile.kind !== "staff") {
    return { success: false, error: "Only staff accounts can be managed with this action." };
  }

  // Update profile deactivation status
  const admin = createAdminSupabaseClient();
  if (!admin) return { success: false, error: "Supabase service-role credentials are required for staff deactivation." };
  const { error: updateErr } = await admin
    .from("profiles")
    .update({
      is_deactivated: params.deactivate,
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.staffId);

  if (updateErr) {
    return { success: false, error: updateErr.message };
  }

  // Audit log (IDs only, no sensitive content)
  await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: params.deactivate ? "staff_deactivated" : "staff_reactivated",
    target: `profile:${params.staffId}`,
    metadata: {
      action_by_moderator: user.id,
      reason: params.reason ? sanitizeText(params.reason) : undefined,
    },
  });

  return { success: true, data: { success: true } };
}


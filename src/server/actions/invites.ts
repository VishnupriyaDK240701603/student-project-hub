"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import { sanitizeText } from "@/lib/sanitize";
import {
  validateInviteExpiryHours,
  validateReplacementReason,
} from "@/lib/invites-validation";
import type { Application, Notification } from "@/types/database.types";
import { sendSelectionNotificationPipeline } from "@/server/notifications/selection-pipeline";
import { Logger } from "@/lib/logger";

export interface ActionResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface InviteWithRequestDetails extends Application {
  team_requests: {
    id: string;
    title: string;
    role_needed: string;
    headcount: number;
    lead_id: string;
    status: string;
    profiles?: {
      display_name: string;
      department: string;
    };
  } | null;
}

/**
 * 1. Select Applicant (Lead action)
 * Invariant 4: Open-spot count drops ONLY on acceptance, NOT on selection!
 */
export async function selectApplicant(
  applicationId: string,
  expiryHours: number,
): Promise<ActionResult<{ applicationId: string; expires_at: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();
  if (!user) return { success: false, error: "Unauthorized: Please sign in." };

  const validation = validateInviteExpiryHours(expiryHours);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  const { data, error } = await supabase.rpc("select_application_invite", {
    p_application_id: applicationId,
    p_expiry_hours: expiryHours,
  });
  if (error) return { success: false, error: error.message };

  const result = data as {
    success?: boolean;
    error?: string;
    applicant_id?: string;
    request_id?: string;
    project_title?: string;
    role_needed?: string;
    expires_at?: string;
  } | null;
  if (!result?.success || !result.applicant_id || !result.request_id || !result.expires_at) {
    return { success: false, error: result?.error || "Could not send this invitation." };
  }

  try {
    await sendSelectionNotificationPipeline({
      applicationId,
      applicantId: result.applicant_id,
      projectTitle: result.project_title || "your project",
      roleNeeded: result.role_needed || "team member",
      expiryHours,
    });
  } catch (notificationError) {
    Logger.error("selection_notification_dispatch_failed", {
      targetId: applicationId,
      error: notificationError instanceof Error ? notificationError : { message: String(notificationError) },
    });
  }

  return {
    success: true,
    data: {
      applicationId,
      expires_at: result.expires_at,
    },
  };
}

async function transitionLeadApplication(
  supabase: Awaited<ReturnType<typeof createAuthenticatedSupabaseClient>>["supabase"],
  applicationId: string,
  transition: "reject" | "waitlist",
): Promise<ActionResult<{ applicationId: string }>> {
  const { data, error } = await supabase.rpc("transition_lead_application", {
    p_application_id: applicationId,
    p_transition: transition,
  });
  if (error) return { success: false, error: error.message };

  const result = data as { success?: boolean; error?: string } | null;
  if (!result?.success) {
    return { success: false, error: result?.error || "Could not update this application." };
  }
  return { success: true, data: { applicationId } };
}

/**
 * 2. Reject Applicant (Lead action)
 */
export async function rejectApplicant(
  applicationId: string,
): Promise<ActionResult<{ applicationId: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  return transitionLeadApplication(supabase, applicationId, "reject");
}

/**
 * 3. Waitlist Applicant (Lead action - private waiting list)
 * Invariant: Waitlisted applicants are lead-only and manual
 */
export async function waitlistApplicant(
  applicationId: string,
): Promise<ActionResult<{ applicationId: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  return transitionLeadApplication(supabase, applicationId, "waitlist");
}

/**
 * 4. Accept Invite (Invitee action)
 * Calls Postgres atomic accept_invite RPC to guarantee concurrency safety and row-locking.
 */
export async function acceptInviteAction(
  applicationId: string,
): Promise<ActionResult<{ accepted: boolean; roomId?: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // The RPC owns expiry, status, capacity, notification, and audit decisions atomically.
  const { data: rpcResult, error: rpcError } = await supabase.rpc("accept_invite", {
    p_application_id: applicationId,
  });

  if (rpcError) return { success: false, error: rpcError.message };
  if (!rpcResult?.success) {
    return {
      success: false,
      error: rpcResult?.error || "This team has already filled all available spots.",
    };
  }

  return {
    success: true,
    data: {
      accepted: true,
      roomId: rpcResult?.room_id,
    },
  };
}

/**
 * 5. Decline Invite (Invitee action)
 */
export async function declineInviteAction(
  applicationId: string,
): Promise<ActionResult<{ declined: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  const { data, error } = await supabase.rpc("decline_invite", {
    p_application_id: applicationId,
  });
  if (error) return { success: false, error: error.message };

  const result = data as { success?: boolean; error?: string } | null;
  if (!result?.success) {
    return { success: false, error: result?.error || "This invite can no longer be declined." };
  }
  return { success: true, data: { declined: true } };
}

export async function revokeSelectedInviteAction(
  applicationId: string,
): Promise<ActionResult<{ revoked: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();
  if (!user) return { success: false, error: "Unauthorized" };

  const { data, error } = await supabase.rpc("revoke_application_invite", {
    p_application_id: applicationId,
  });
  if (error) return { success: false, error: error.message };

  const result = data as { success?: boolean; error?: string } | null;
  if (!result?.success) {
    return { success: false, error: result?.error || "This invitation can no longer be cancelled." };
  }
  return { success: true, data: { revoked: true } };
}

/**
 * 6. Raise Headcount (Lead action)
 * Invariant: Headcount can only be raised, never reduced.
 */
export async function raiseHeadcountAction(
  requestId: string,
  newHeadcount: number,
): Promise<ActionResult<{ newHeadcount: number }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  if (!Number.isInteger(newHeadcount) || newHeadcount < 1 || newHeadcount > 10) {
    return { success: false, error: "Headcount must be a whole number between 1 and 10." };
  }

  const { data: request, error: reqError } = await supabase
    .from("team_requests")
    .select("*")
    .eq("id", requestId)
    .single();

  if (reqError || !request) {
    return { success: false, error: "Team request not found." };
  }

  if (request.lead_id !== user.id) {
    return { success: false, error: "Only the project lead can raise headcount." };
  }

  if (newHeadcount <= request.headcount) {
    return {
      success: false,
      error: `New headcount (${newHeadcount}) must be greater than current headcount (${request.headcount}).`,
    };
  }

  const { error: rpcError } = await supabase.rpc("raise_headcount", {
    p_request_id: requestId,
    p_new_headcount: newHeadcount,
  });

  if (rpcError) {
    return { success: false, error: "Could not raise headcount. Check the request limit and try again." };
  }

  // Write audit log entry
  await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: "headcount.raised",
    target: requestId,
    metadata: {
      old_headcount: request.headcount,
      new_headcount: newHeadcount,
    },
  });

  return { success: true, data: { newHeadcount } };
}

/**
 * 7. Replace Member (Lead action with written reason)
 * Invariant: Removal requires a written reason of >= 10 chars. Reopens spot.
 */
export async function replaceMemberAction(
  requestId: string,
  applicationId: string,
  reason: string,
): Promise<ActionResult<{ replaced: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const reasonValidation = validateReplacementReason(reason);
  if (!reasonValidation.valid) {
    return { success: false, error: reasonValidation.error };
  }

  const cleanReason = sanitizeText(reason)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cleanReasonValidation = validateReplacementReason(cleanReason);
  if (!cleanReasonValidation.valid) {
    return { success: false, error: cleanReasonValidation.error };
  }

  const { data, error } = await supabase.rpc("replace_team_member", {
    p_request_id: requestId,
    p_application_id: applicationId,
    p_reason: cleanReason,
  });

  if (error) return { success: false, error: error.message };
  const result = data as { success?: boolean; error?: string } | null;
  if (!result?.success) {
    return { success: false, error: result?.error || "Could not replace this member." };
  }

  return { success: true, data: { replaced: true } };
}

/**
 * 8. Fetch user's pending invites for Inbox
 */
export async function getUserInvitesAction(): Promise<ActionResult<InviteWithRequestDetails[]>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { data, error } = await supabase
    .from("applications")
    .select("*, team_requests(id, title, role_needed, headcount, lead_id, status, profiles:lead_id(display_name, department))")
    .eq("applicant_id", user.id)
    .eq("status", "selected")
    .order("created_at", { ascending: false });

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: (data || []) as unknown as InviteWithRequestDetails[] };
}

/**
 * 9. Fetch user's notifications for Inbox
 */
export async function getUserNotificationsAction(): Promise<ActionResult<Notification[]>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { data, error } = await supabase
    .from("notifications")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: (data || []) as unknown as Notification[] };
}

/**
 * 10. Mark notification as read
 */
export async function markNotificationReadAction(
  notificationId: string,
): Promise<ActionResult<{ id: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", notificationId)
    .eq("user_id", user.id);

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: { id: notificationId } };
}

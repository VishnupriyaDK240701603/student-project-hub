"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import {
  validateReportInput,
  validateJustificationInput,
  validateAppealInput,
  validateJustificationDeadlineHours,
  MODERATION_LIMITS,
} from "@/lib/moderation-validation";
import { sanitizeText } from "@/lib/sanitize";
import type { Report, ReportSnapshot, Justification, Appeal } from "@/types/database.types";
import type { ActionResult } from "./rooms";

export interface ReportWithDetails extends Report {
  snapshot?: ReportSnapshot | null;
  justifications?: Justification[];
  appeals?: Appeal[];
}

export interface RestrictedAccountContext {
  is_blocked: boolean;
  is_deactivated: boolean;
  justifications: Array<{ id: string; deadline: string }>;
  appealable_reports: Array<{ id: string; created_at: string; reason: string }>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function getRestrictedAccountContextAction(): Promise<ActionResult<RestrictedAccountContext>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient({ allowRestrictedAccount: true });
  if (!user) return { success: false, error: "Sign in to view account status." };
  const { data, error } = await supabase.rpc("get_my_restricted_account_context");
  if (error || !data) return { success: false, error: "Could not load your moderation status." };
  return { success: true, data: data as RestrictedAccountContext };
}

/**
 * 1. Submit a Report with Snapshot (Spec F14 Requirement 1)
 * Captures an immutable snapshot of target user/request/messages.
 * Rate limited to 5 reports per user per day.
 */
export async function createReportAction(params: {
  target_type: "user" | "request" | "message";
  target_id: string;
  reason: string;
  selected_message_ids?: string[];
}): Promise<ActionResult<{ reportId: string }>> {
  const validation = validateReportInput({
    target_type: params.target_type,
    target_id: params.target_id,
    reason: params.reason,
  });

  if (!validation.isValid || !validation.sanitizedReason) {
    return { success: false, error: validation.error || "Invalid report input." };
  }

  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // Rate limit: 5 reports in 24h
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count: reportsToday, error: countErr } = await supabase
    .from("reports")
    .select("id", { count: "exact", head: true })
    .eq("reporter_id", user.id)
    .gte("created_at", oneDayAgo);

  if (!countErr && (reportsToday || 0) >= MODERATION_LIMITS.maxReportsPerUserPerDay) {
    return {
      success: false,
      error: `Daily report limit reached (maximum ${MODERATION_LIMITS.maxReportsPerUserPerDay} reports per 24 hours).`,
    };
  }

  const selectedMessageIds = Array.isArray(params.selected_message_ids)
    ? params.selected_message_ids.filter((id): id is string => typeof id === "string" && UUID_PATTERN.test(id)).slice(0, 20)
    : [];

  const { data: reportId, error: reportErr } = await supabase.rpc("create_report_with_snapshot", {
    p_target_type: params.target_type,
    p_target_id: params.target_id,
    p_reason: validation.sanitizedReason,
    p_snapshot_data: selectedMessageIds.length > 0 ? { selected_message_ids: selectedMessageIds } : {},
  });
  if (reportErr || !reportId) {
    return { success: false, error: reportErr?.message || "Failed to submit report." };
  }
  return { success: true, data: { reportId: reportId as string } };
}

/**
 * 2. Get Moderator Queue (Spec F14 Requirement 2)
 * Staff with moderator role only. Invariant D1: Only reads reports and snapshots, NEVER room tables!
 */
export async function getModerationQueueAction(): Promise<ActionResult<ReportWithDetails[]>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // Check moderator role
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

  // Fetch reports
  const { data: reports, error: reportsErr } = await supabase
    .from("reports")
    .select(`
      id,
      reporter_id,
      target_type,
      target_id,
      reason,
      status,
      assigned_moderator_id,
      created_at,
      updated_at
    `)
    .order("created_at", { ascending: false });

  if (reportsErr || !reports) {
    return { success: false, error: reportsErr?.message || "Failed to load reports." };
  }

  // Fetch corresponding snapshots, justifications, appeals
  const reportIds = reports.map((r) => r.id);

  const { data: snapshots } = await supabase
    .from("report_snapshots")
    .select("id, report_id, snapshot_data, created_at")
    .in("report_id", reportIds);

  const { data: justifications } = await supabase
    .from("justifications")
    .select("id, report_id, accused_id, content, deadline, created_at")
    .in("report_id", reportIds);

  const { data: appeals } = await supabase
    .from("appeals")
    .select("id, report_id, appellant_id, reason, status, created_at")
    .in("report_id", reportIds);

  const combined: ReportWithDetails[] = reports.map((rep) => {
    const snap = snapshots?.find((s) => s.report_id === rep.id) || null;
    const justs = justifications?.filter((j) => j.report_id === rep.id) || [];
    const apps = appeals?.filter((a) => a.report_id === rep.id) || [];

    return {
      ...rep,
      snapshot: snap,
      justifications: justs,
      appeals: apps,
    };
  });

  return { success: true, data: combined };
}

/**
 * 3. Request Justification from Accused (Spec F14 Requirement 3)
 */
export async function requestJustificationAction(params: {
  reportId: string;
  accusedId: string;
  deadlineHours: number;
}): Promise<ActionResult<{ justificationId: string }>> {
  const deadlineVal = validateJustificationDeadlineHours(params.deadlineHours);
  if (!deadlineVal.isValid) {
    return { success: false, error: deadlineVal.error || "Invalid deadline duration." };
  }

  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // Verify moderator role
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

  const { data: justificationId, error } = await supabase.rpc("request_report_justification", {
    p_report_id: params.reportId,
    p_accused_id: params.accusedId,
    p_deadline_hours: params.deadlineHours,
  });
  if (error || !justificationId) return { success: false, error: error?.message || "Failed to request justification." };
  return { success: true, data: { justificationId: justificationId as string } };
}

/**
 * 4. Submit Justification (Accused user responding before deadline)
 */
export async function submitJustificationAction(params: {
  justificationId: string;
  content: string;
}): Promise<ActionResult<{ success: boolean }>> {
  if (!params || !UUID_PATTERN.test(params.justificationId)) {
    return { success: false, error: "Select a valid justification request." };
  }
  const validation = validateJustificationInput(params.content);
  if (!validation.isValid || !validation.sanitizedContent) {
    return { success: false, error: validation.error || "Invalid justification content." };
  }

  const { supabase, user } = await createAuthenticatedSupabaseClient({ allowRestrictedAccount: true });

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  const { error } = await supabase.rpc("submit_report_justification", {
    p_justification_id: params.justificationId,
    p_content: validation.sanitizedContent,
  });
  if (error) return { success: false, error: error.message };

  return { success: true, data: { success: true } };
}

/**
 * 5. Dismiss Report (Moderator takes no punitive action)
 */
export async function dismissReportAction(params: {
  reportId: string;
  note?: string;
}): Promise<ActionResult<{ success: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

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

  const { error: updateErr } = await supabase.rpc("dismiss_moderation_report", {
    p_report_id: params.reportId,
    p_note: params.note ? sanitizeText(params.note) : null,
  });
  if (updateErr) return { success: false, error: updateErr.message };

  return { success: true, data: { success: true } };
}

/**
 * 6. Permanently Block User (Spec F14 Requirement 3)
 * Revokes sessions and blocks user everywhere.
 */
export async function blockUserAction(params: {
  reportId: string;
  accusedId: string;
  reason?: string;
}): Promise<ActionResult<{ success: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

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

  const { error } = await supabase.rpc("block_user_from_report", {
    p_report_id: params.reportId,
    p_accused_id: params.accusedId,
    p_reason: params.reason ? sanitizeText(params.reason) : null,
  });
  if (error) return { success: false, error: error.message };

  return { success: true, data: { success: true } };
}

/**
 * 7. Submit Moderation Appeal (Spec F14 Requirement 4)
 * Blocked person submits an appeal for review by a different moderator.
 */
export async function submitAppealAction(params: {
  reportId: string;
  reason: string;
}): Promise<ActionResult<{ appealId: string }>> {
  if (!params || !UUID_PATTERN.test(params.reportId)) {
    return { success: false, error: "Select a valid report." };
  }
  const validation = validateAppealInput(params.reason);
  if (!validation.isValid || !validation.sanitizedReason) {
    return { success: false, error: validation.error || "Invalid appeal reason." };
  }

  const { supabase, user } = await createAuthenticatedSupabaseClient({ allowRestrictedAccount: true });

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  const { data: appealId, error } = await supabase.rpc("submit_moderation_appeal", {
    p_report_id: params.reportId,
    p_reason: validation.sanitizedReason,
  });
  if (error || !appealId) return { success: false, error: error?.message || "Failed to submit appeal." };
  return { success: true, data: { appealId: appealId as string } };
}

/**
 * 8. Resolve Moderation Appeal (Spec F14 Requirement 4)
 * TWO MODERATOR RULE: The deciding moderator MUST be different from the moderator who blocked/actioned the report.
 */
export async function resolveAppealAction(params: {
  appealId: string;
  decision: "approved" | "rejected";
  note?: string;
}): Promise<ActionResult<{ success: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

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

  const { error } = await supabase.rpc("resolve_moderation_appeal", {
    p_appeal_id: params.appealId,
    p_decision: params.decision,
    p_note: params.note ? sanitizeText(params.note) : null,
  });
  if (error) return { success: false, error: error.message };

  return { success: true, data: { success: true } };
}

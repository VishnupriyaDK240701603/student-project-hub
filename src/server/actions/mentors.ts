"use server";

import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import { sanitizeText } from "@/lib/sanitize";
import {
  validateMentorInviteInput,
  validateStaffPendingLimit,
} from "@/lib/mentor-validation";
import { dispatchNotificationEmail } from "@/lib/notifications/email-service";
import { createSafePushPayload, sendWebPushNotification } from "@/lib/notifications/push-service";
import { insertTrustedNotification } from "@/lib/notifications/trusted-write";
import type { MentorInvite, Profile, TeamRequest } from "@/types/database.types";
import type { ActionResult } from "./rooms";

export interface StaffSearchResult {
  id: string;
  display_name: string;
  department: string;
  email: string;
  pendingInviteCount: number;
}

export interface MentorInviteWithDetails extends MentorInvite {
  team_requests: (TeamRequest & { profiles?: Profile | null }) | null;
  inviter: {
    id: string;
    display_name: string;
    department: string;
  } | null;
}

/**
 * 1. Search Staff Members by Name or Department (Spec F12 Requirement 1)
 */
export async function searchStaffAction(
  query: string = "",
  department?: string,
): Promise<ActionResult<StaffSearchResult[]>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  let dbQuery = supabase
    .from("profiles")
    .select("id, display_name, department, email")
    .eq("kind", "staff")
    .eq("is_blocked", false)
    .eq("is_deactivated", false)
    .limit(15);

  const cleanQuery = sanitizeText(query.trim());
  if (cleanQuery.length > 0) {
    dbQuery = dbQuery.ilike("display_name", `%${cleanQuery}%`);
  }

  if (department && department !== "all") {
    dbQuery = dbQuery.eq("department", department);
  }

  const { data: staffList, error } = await dbQuery;
  if (error) {
    return { success: false, error: error.message };
  }

  if (!staffList || staffList.length === 0) {
    return { success: true, data: [] };
  }

  // Count pending invites for each staff member to inform inviter
  const staffIds = staffList.map((s) => s.id);
  const nowIso = new Date().toISOString();
  const { data: pendingInvites } = await supabase
    .from("mentor_invites")
    .select("staff_id")
    .in("staff_id", staffIds)
    .eq("status", "selected")
    .gt("expires_at", nowIso);

  const pendingCountMap: Record<string, number> = {};
  (pendingInvites || []).forEach((pi) => {
    pendingCountMap[pi.staff_id] = (pendingCountMap[pi.staff_id] || 0) + 1;
  });

  const results: StaffSearchResult[] = staffList.map((s) => ({
    id: s.id,
    display_name: s.display_name,
    department: s.department,
    email: s.email,
    pendingInviteCount: pendingCountMap[s.id] || 0,
  }));

  return { success: true, data: results };
}

/**
 * 2. Invite Staff Mentor (Spec F12, Invariant 4, APP_LIMITS: max 10 pending invites)
 */
export async function inviteStaffMentorAction(input: {
  roomId: string;
  staffId: string;
  expiryHours: number;
  note?: string;
}): Promise<ActionResult<{ inviteId: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  const validation = validateMentorInviteInput(input);
  if (!validation.valid || !validation.calculatedExpiresAt) {
    return { success: false, error: validation.error };
  }

  // 1. Verify caller has permission in room
  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("*, team_requests(id, title)")
    .eq("id", input.roomId)
    .single();

  if (roomError || !room) {
    return { success: false, error: "Project room not found." };
  }

  if (room.lead_id !== user.id) {
    const { data: member } = await supabase
      .from("room_members")
      .select("can_invite_mentors, status")
      .eq("room_id", input.roomId)
      .eq("user_id", user.id)
      .single();

    if (!member || member.status !== "active" || !member.can_invite_mentors) {
      return { success: false, error: "Permission denied: only the team lead or members with invite permission can invite mentors." };
    }
  }

  // 2. Verify target staff member exists and is staff
  const { data: staffProfile, error: staffError } = await supabase
    .from("profiles")
    .select("id, display_name, email, kind, is_blocked, is_deactivated")
    .eq("id", input.staffId)
    .single();

  if (staffError || !staffProfile || staffProfile.kind !== "staff") {
    return { success: false, error: "Target user is not a valid staff member." };
  }

  if (staffProfile.is_blocked || staffProfile.is_deactivated) {
    return { success: false, error: "This staff member is currently inactive or restricted." };
  }

  // 3. Enforce maximum 10 pending mentor invites limit
  const nowIso = new Date().toISOString();
  const { count: pendingCount, error: countError } = await supabase
    .from("mentor_invites")
    .select("id", { count: "exact", head: true })
    .eq("staff_id", input.staffId)
    .eq("status", "selected")
    .gt("expires_at", nowIso);

  if (countError) {
    return { success: false, error: "Failed to verify staff pending invitations count." };
  }

  const limitCheck = validateStaffPendingLimit(pendingCount || 0);
  if (!limitCheck.valid) {
    return { success: false, error: limitCheck.error };
  }

  // 4. Invoke atomic stored procedure
  const { data: rpcRes, error: rpcError } = await supabase.rpc("invite_staff_mentor", {
    p_room_id: input.roomId,
    p_inviter_id: user.id,
    p_staff_id: input.staffId,
    p_expires_at: validation.calculatedExpiresAt,
    p_note: input.note ? sanitizeText(input.note) : null,
  });

  if (rpcError || !rpcRes) {
    return { success: false, error: rpcError?.message || "Failed to create mentor invitation." };
  }
  const result = rpcRes as { success: boolean; invite_id?: string; error?: string };
  if (!result.success || !result.invite_id) {
    return { success: false, error: result.error || "Failed to create mentor invitation." };
  }
  const inviteId = result.invite_id;

  // 5. Invariant 11: Transactional Email via Resend
  // Outside production, email is safely restricted to EMAIL_TEST_RECIPIENT
  const { data: inviterProfile } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .single();

  const projectTitle = room.team_requests?.title || "Project Team";
  const inviterName = inviterProfile?.display_name || "Team Lead";

  await dispatchNotificationEmail({
    eventId: `mentor-invite-${inviteId}-${Date.now()}`,
    eventType: "mentor_invite",
    recipientEmail: staffProfile.email,
    recipientName: staffProfile.display_name,
    projectTitle,
    roleOrLead: inviterName,
    expiryHours: input.expiryHours,
    actionUrl: `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/staff/mentor-inbox`,
  });

  // 6. Web Push if staff has active subscription
  const { data: sub } = await supabase
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth_key")
    .eq("user_id", input.staffId)
    .maybeSingle();

  if (sub) {
    const safePayload = createSafePushPayload("Faculty Mentor Invitation", "/staff/mentor-inbox");
    await sendWebPushNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } },
      safePayload,
    );
  }

  return { success: true, data: { inviteId } };
}

/**
 * 3. Fetch Staff Mentor Invites (For Staff Console /staff/mentor-inbox)
 */
export async function getStaffMentorInvitesAction(
  statusFilter: "pending" | "accepted" | "rejected" | "expired" | "all" = "pending",
): Promise<ActionResult<MentorInviteWithDetails[]>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // Verify caller is staff
  const { data: profile } = await supabase
    .from("profiles")
    .select("kind")
    .eq("id", user.id)
    .single();

  if (profile?.kind !== "staff") {
    return { success: false, error: "Access restricted: Staff console is only for faculty/staff." };
  }

  let query = supabase
    .from("mentor_invites")
    .select(
      "*, team_requests(*, profiles:lead_id(display_name, department)), inviter:invited_by(id, display_name, department)",
    )
    .eq("staff_id", user.id)
    .order("created_at", { ascending: false });

  if (statusFilter === "pending") {
    const nowIso = new Date().toISOString();
    query = query.eq("status", "selected").gt("expires_at", nowIso);
  } else if (statusFilter === "accepted") {
    query = query.eq("status", "accepted");
  } else if (statusFilter === "rejected") {
    query = query.eq("status", "rejected");
  } else if (statusFilter === "expired") {
    query = query.eq("status", "expired");
  }

  const { data, error } = await query;
  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: (data || []) as unknown as MentorInviteWithDetails[] };
}

/**
 * 4. Respond to Mentor Invite (Staff member accepts or declines)
 */
export async function respondToMentorInviteAction(
  inviteId: string,
  accept: boolean,
): Promise<ActionResult<{ status: string; roomId?: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // 1. Try atomic database stored procedure
  const { data: rpcRes, error: rpcError } = await supabase.rpc("respond_to_mentor_invite", {
    p_invite_id: inviteId,
    p_staff_id: user.id,
    p_accept: accept,
  });

  if (rpcError || !rpcRes) {
    return { success: false, error: rpcError?.message || "Could not respond to the mentor invitation." };
  }

  const res = rpcRes as { success: boolean; status?: string; room_id?: string; error?: string };
  if (!res.success) return { success: false, error: res.error || "Could not respond to the mentor invitation." };
  return { success: true, data: { status: res.status || (accept ? "accepted" : "rejected"), roomId: res.room_id } };
}

/**
 * 5. Expire Stale Mentor Invites (Scheduled Job / Callable Action)
 * Invariant 4: Selection invites and mentor invites auto-reject after expiry. Time-travel testable.
 */
export async function expireStaleMentorInvitesAction(
  currentTime: Date = new Date(),
): Promise<ActionResult<{ expiredCount: number; expiredIds: string[] }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();
  if (!user) return { success: false, error: "Unauthorized" };
  if (!Number.isFinite(currentTime.getTime()) || currentTime.getTime() > Date.now() + 60_000) {
    return { success: false, error: "Expiry time must be valid and cannot be in the future." };
  }

  const { data: role, error: roleError } = await supabase
    .from("app_roles")
    .select("role")
    .eq("user_id", user.id)
    .maybeSingle();
  if (roleError) return { success: false, error: roleError.message };
  if (!role || !["owner", "moderator"].includes(role.role)) {
    return { success: false, error: "Only moderators can expire stale invitations." };
  }

  const currentIso = currentTime.toISOString();

  // Try RPC
  const { data: rpcRes, error: rpcError } = await supabase.rpc("expire_stale_mentor_invites", {
    p_current_time: currentIso,
  });

  if (!rpcError && rpcRes) {
    const res = rpcRes as { success: boolean; expired_count?: number; expired_ids?: string[] };
    if (!res.success) return { success: false, error: "The database rejected the expiry request." };
    return {
      success: true,
      data: {
        expiredCount: res.expired_count || 0,
        expiredIds: res.expired_ids || [],
      },
    };
  }

  const admin = createAdminSupabaseClient();
  if (!admin) return { success: false, error: "Supabase service-role credentials are required for expiry fallback." };

  const { data: expiredList, error: listError } = await admin
    .from("mentor_invites")
    .select("id, invited_by, room_id")
    .eq("status", "selected")
    .lte("expires_at", currentIso);

  if (listError) return { success: false, error: listError.message };
  if (!expiredList || expiredList.length === 0) {
    return { success: true, data: { expiredCount: 0, expiredIds: [] } };
  }

  const ids = expiredList.map((i) => i.id);
  const { error: updateError } = await admin.from("mentor_invites").update({ status: "expired" }).in("id", ids);
  if (updateError) return { success: false, error: updateError.message };

  for (const inv of expiredList) {
    await insertTrustedNotification({
      user_id: inv.invited_by,
      type: "mentor_invite_expired",
      title: "Mentor Invitation Expired",
      body: "A faculty mentor invitation expired without response.",
      link: inv.room_id ? `/rooms/${inv.room_id}` : "/rooms",
    });
  }

  return {
    success: true,
    data: {
      expiredCount: ids.length,
      expiredIds: ids,
    },
  };
}

/**
 * 6. Get Staff Pending Invites Count (For Header Badge on Staff Console)
 */
export async function getStaffPendingInvitesCountAction(): Promise<ActionResult<number>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const nowIso = new Date().toISOString();
  const { count, error } = await supabase
    .from("mentor_invites")
    .select("id", { count: "exact", head: true })
    .eq("staff_id", user.id)
    .eq("status", "selected")
    .gt("expires_at", nowIso);

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: count || 0 };
}

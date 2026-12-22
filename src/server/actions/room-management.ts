"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { insertTrustedNotification } from "@/lib/notifications/trusted-write";
import {
  validateRemovalReason,
  sanitizeMemberPermissions,
  validateLeadSwapInitiation,
  validateReAddEligibility,
} from "@/lib/room-management-validation";
import type { RoomMember, Profile, RoomEvent, LeadTransfer } from "@/types/database.types";
import type { ActionResult } from "./rooms";

export interface RoomEventWithActor extends RoomEvent {
  actor: {
    id: string;
    display_name: string;
    department: string;
  } | null;
}

export interface RoomMemberWithProfile extends RoomMember {
  profiles: Profile | null;
}

/**
 * 1. Update Member Permissions (Lead Only)
 * Sets per-member permissions: can_edit_tasks, can_set_deadlines, can_invite_mentors.
 */
export async function updateMemberPermissionsAction(
  roomId: string,
  targetUserId: string,
  permissionsInput: {
    can_edit_tasks?: boolean;
    can_set_deadlines?: boolean;
    can_invite_mentors?: boolean;
    can_readd_members?: boolean;
  },
): Promise<ActionResult<{ updated: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  const permissions = sanitizeMemberPermissions({
    ...permissionsInput,
    // Backward compat: if only invite mentor was used historically, do not auto-grant re-add.
  });
  const canReadd = Boolean((permissionsInput as { can_readd_members?: boolean }).can_readd_members ?? (permissions as unknown as { can_readd_members?: boolean }).can_readd_members ?? false);

  // Try database stored procedure first (supports new + legacy signature)
  let { data: rpcRes, error: rpcError } = await supabase.rpc("update_member_permissions", {
    p_room_id: roomId,
    p_lead_id: user.id,
    p_target_user_id: targetUserId,
    p_can_edit_tasks: permissions.can_edit_tasks,
    p_can_set_deadlines: permissions.can_set_deadlines,
    p_can_invite_mentors: permissions.can_invite_mentors,
    p_can_readd_members: canReadd,
  });
  if (rpcError && /p_can_readd_members|function .* does not exist|schema cache/i.test(rpcError.message || "")) {
    ({ data: rpcRes, error: rpcError } = await supabase.rpc("update_member_permissions", {
      p_room_id: roomId,
      p_lead_id: user.id,
      p_target_user_id: targetUserId,
      p_can_edit_tasks: permissions.can_edit_tasks,
      p_can_set_deadlines: permissions.can_set_deadlines,
      p_can_invite_mentors: permissions.can_invite_mentors,
    }));
  }

  if (!rpcError && rpcRes) {
    const res = rpcRes as { success: boolean; error?: string };
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: { updated: true } };
  }

  // Fallback transactional flow
  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("lead_id")
    .eq("id", roomId)
    .single();

  if (roomError || !room) {
    return { success: false, error: "Project room not found." };
  }

  if (room.lead_id !== user.id) {
    return { success: false, error: "Only the project lead can configure member permissions." };
  }

  if (targetUserId === user.id) {
    return { success: false, error: "Lead permissions cannot be modified directly." };
  }

  const admin = createAdminSupabaseClient();
  if (!admin) return { success: false, error: "Supabase service-role credentials are required for permission updates." };
  const updatePayload: Record<string, unknown> = {
      can_edit_tasks: permissions.can_edit_tasks,
      can_set_deadlines: permissions.can_set_deadlines,
      can_invite_mentors: permissions.can_invite_mentors,
      can_readd_members: canReadd,
      updated_at: new Date().toISOString(),
    };
  let { data: changed, error: updateError } = await admin
    .from("room_members")
    .update(updatePayload)
    .eq("room_id", roomId)
    .eq("user_id", targetUserId)
    .eq("status", "active")
    .neq("role", "lead")
    .neq("role", "mentor")
    .select("id")
    .maybeSingle();
  if (updateError && /can_readd_members/i.test(updateError.message || "")) {
    const { can_readd_members: _unusedCanReadd, ...legacyPayload } = updatePayload; void _unusedCanReadd;
    ({ data: changed, error: updateError } = await admin
      .from("room_members")
      .update(legacyPayload)
      .eq("room_id", roomId)
      .eq("user_id", targetUserId)
      .eq("status", "active")
      .neq("role", "lead")
      .neq("role", "mentor")
      .select("id")
      .maybeSingle());
  }

  if (updateError) {
    return { success: false, error: updateError.message };
  }
  if (!changed) return { success: false, error: "Active removable member not found." };

  // Insert room event
  await supabase.from("room_events").insert({
    room_id: roomId,
    actor_id: user.id,
    event_type: "permissions_updated",
    metadata: {
      target_user_id: targetUserId,
      ...permissions,
      can_readd_members: canReadd,
    },
  });

  // Insert audit log (IDs only)
  await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: "room.permissions_updated",
    target: roomId,
    metadata: {
      target_user_id: targetUserId,
      ...permissions,
      can_readd_members: canReadd,
    },
  });

  return { success: true, data: { updated: true } };
}

/**
 * 2. Offer Lead Swap (Flow A: Lead offers leadership to teammate)
 */
export async function offerLeadSwapAction(
  roomId: string,
  targetUserId: string,
): Promise<ActionResult<{ transferId: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("lead_id, team_requests(title)")
    .eq("id", roomId)
    .single();

  if (roomError || !room) {
    return { success: false, error: "Project room not found." };
  }

  const val = validateLeadSwapInitiation(user.id, room.lead_id, targetUserId);
  if (!val.valid || val.flow !== "offer") {
    return { success: false, error: val.error || "Only the current lead can offer leadership." };
  }

  // Verify target is an active non-mentor member
  const { data: targetMember } = await supabase
    .from("room_members")
    .select("role, status")
    .eq("room_id", roomId)
    .eq("user_id", targetUserId)
    .single();

  if (!targetMember || targetMember.status !== "active" || targetMember.role === "mentor") {
    return { success: false, error: "Leadership can only be offered to active student team members." };
  }

  const { data: existingPending } = await supabase
    .from("lead_transfers")
    .select("id")
    .eq("room_id", roomId)
    .in("status", ["applied", "selected"])
    .maybeSingle();
  if (existingPending) {
    return { success: false, error: "There is already a pending leadership transfer for this room." };
  }

  // Create lead transfer record (status = 'selected' for offer)
  const { data: transfer, error: insertError } = await supabase
    .from("lead_transfers")
    .insert({
      room_id: roomId,
      current_lead_id: user.id,
      target_lead_id: targetUserId,
      status: "selected",
    })
    .select()
    .single();

  if (insertError || !transfer) {
    return { success: false, error: insertError?.message || "Failed to create lead transfer offer." };
  }

  // Send notification to teammate
  const projectTitle = (room.team_requests as unknown as { title: string })?.title || "Project Room";
  await insertTrustedNotification({
    user_id: targetUserId,
    type: "lead_swap_offered",
    title: "Leadership Offer Received",
    body: `You have been offered leadership of team "${projectTitle}". Accept or decline in your inbox.`,
    link: `/rooms/${roomId}?tab=members`,
  });

  // Write audit log
  await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: "room.lead_swap_offered",
    target: roomId,
    metadata: {
      transfer_id: transfer.id,
      target_user_id: targetUserId,
    },
  });

  return { success: true, data: { transferId: transfer.id } };
}

/**
 * 3. Request Lead Swap (Flow B: Teammate asks lead for leadership)
 */
export async function requestLeadSwapAction(
  roomId: string,
): Promise<ActionResult<{ transferId: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("lead_id, team_requests(title)")
    .eq("id", roomId)
    .single();

  if (roomError || !room) {
    return { success: false, error: "Project room not found." };
  }

  if (room.lead_id === user.id) {
    return { success: false, error: "You are already the project lead." };
  }

  // Verify caller is active member
  const { data: member } = await supabase
    .from("room_members")
    .select("role, status")
    .eq("room_id", roomId)
    .eq("user_id", user.id)
    .single();

  if (!member || member.status !== "active" || member.role === "mentor") {
    return { success: false, error: "Only active student team members can request leadership." };
  }

  const { data: existingPending } = await supabase
    .from("lead_transfers")
    .select("id")
    .eq("room_id", roomId)
    .in("status", ["applied", "selected"])
    .maybeSingle();
  if (existingPending) {
    return { success: false, error: "There is already a pending leadership transfer for this room." };
  }

  // Create lead transfer record (status = 'applied' for request)
  const { data: transfer, error: insertError } = await supabase
    .from("lead_transfers")
    .insert({
      room_id: roomId,
      current_lead_id: room.lead_id,
      target_lead_id: user.id,
      status: "applied",
    })
    .select()
    .single();

  if (insertError || !transfer) {
    return { success: false, error: insertError?.message || "Failed to submit leadership request." };
  }

  // Send notification to current lead
  const projectTitle = (room.team_requests as unknown as { title: string })?.title || "Project Room";
  await insertTrustedNotification({
    user_id: room.lead_id,
    type: "lead_swap_requested",
    title: "Leadership Request Received",
    body: `A teammate has requested leadership for "${projectTitle}". Review in your room members tab.`,
    link: `/rooms/${roomId}?tab=members`,
  });

  // Write audit log
  await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: "room.lead_swap_requested",
    target: roomId,
    metadata: {
      transfer_id: transfer.id,
      lead_id: room.lead_id,
    },
  });

  return { success: true, data: { transferId: transfer.id } };
}

/**
 * 4. Respond to Lead Swap (Accept or Reject)
 * Atomically updates rooms.lead_id, team_requests.lead_id, applicants, and waitlists.
 */
export async function respondToLeadSwapAction(
  transferId: string,
  accept: boolean,
): Promise<ActionResult<{ status: string; newLeadId?: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // 1. Try atomic database stored procedure
  const { data: rpcRes, error: rpcError } = await supabase.rpc("execute_lead_swap", {
    p_transfer_id: transferId,
    p_responder_id: user.id,
    p_accept: accept,
  });

  if (!rpcError && rpcRes) {
    const res = rpcRes as { success: boolean; status?: string; new_lead_id?: string; error?: string };
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: { status: res.status || (accept ? "accepted" : "rejected"), newLeadId: res.new_lead_id } };
  }

  // 2. Transactional fallback
  const { data: transfer, error: transferError } = await supabase
    .from("lead_transfers")
    .select("*, rooms(*)")
    .eq("id", transferId)
    .single();

  if (transferError || !transfer) {
    return { success: false, error: "Lead transfer request not found." };
  }

  if (transfer.status !== "applied" && transfer.status !== "selected") {
    return { success: false, error: "This leadership transfer is no longer pending." };
  }

  // Check responder authorization
  if (transfer.status === "selected" && transfer.target_lead_id !== user.id) {
    return { success: false, error: "Only the invited teammate can accept or decline this offer." };
  }
  if (transfer.status === "applied" && transfer.current_lead_id !== user.id) {
    return { success: false, error: "Only the current project lead can approve or reject this request." };
  }

  if (!accept) {
    const { data: rejectedRows } = await supabase
      .from("lead_transfers")
      .update({ status: "rejected" })
      .eq("id", transferId)
      .in("status", ["applied", "selected"])
      .select("id");
    if (!rejectedRows || rejectedRows.length === 0) {
      return { success: false, error: "This leadership transfer is no longer pending." };
    }
    await supabase.from("room_events").insert({
      room_id: transfer.room_id,
      actor_id: user.id,
      event_type: "lead_swap_declined",
      metadata: { transfer_id: transferId },
    });
    return { success: true, data: { status: "rejected" } };
  }

  // Perform swap
  const newLeadId = transfer.target_lead_id;
  const oldLeadId = transfer.current_lead_id;
  const admin = createAdminSupabaseClient();
  if (!admin) return { success: false, error: "Supabase service-role credentials are required for leadership changes." };

  // A. Room update
  await supabase.from("rooms").update({ lead_id: newLeadId, updated_at: new Date().toISOString() }).eq("id", transfer.room_id);

  // B. Team requests update (moves request ownership, applicants and waitlist)
  await admin
    .from("team_requests")
    .update({ lead_id: newLeadId, updated_at: new Date().toISOString() })
    .or(`room_id.eq.${transfer.room_id},id.eq.${transfer.rooms.request_id}`);

  // C. Old lead becomes regular member
  await admin
    .from("room_members")
    .update({
      role: "member",
      can_edit_tasks: true,
      can_set_deadlines: false,
      can_invite_mentors: false,
      updated_at: new Date().toISOString(),
    })
    .eq("room_id", transfer.room_id)
    .eq("user_id", oldLeadId);

  // D. New lead becomes lead
  const newLeadUpdate: Record<string, unknown> = {
      role: "lead",
      can_edit_tasks: true,
      can_set_deadlines: true,
      can_invite_mentors: true,
      can_readd_members: true,
      updated_at: new Date().toISOString(),
    };
  const { error: newLeadErr } = await admin
    .from("room_members")
    .update(newLeadUpdate)
    .eq("room_id", transfer.room_id)
    .eq("user_id", newLeadId);
  if (newLeadErr && /can_readd_members/i.test(newLeadErr.message || "")) {
    const { can_readd_members: _unusedCanReadd, ...legacy } = newLeadUpdate;
    void _unusedCanReadd;
    await admin
      .from("room_members")
      .update(legacy)
      .eq("room_id", transfer.room_id)
      .eq("user_id", newLeadId);
  }

  // E. Mark transfer accepted
  await supabase.from("lead_transfers").update({ status: "accepted" }).eq("id", transferId);

  // F. Room event
  await supabase.from("room_events").insert({
    room_id: transfer.room_id,
    actor_id: user.id,
    event_type: "lead_swapped",
    metadata: {
      transfer_id: transferId,
      old_lead_id: oldLeadId,
      new_lead_id: newLeadId,
    },
  });

  // G. Audit log
  await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: "room.lead_swapped",
    target: transfer.room_id,
    metadata: {
      old_lead_id: oldLeadId,
      new_lead_id: newLeadId,
      transfer_id: transferId,
    },
  });

  return { success: true, data: { status: "accepted", newLeadId } };
}

/**
 * 5. Remove Room Member (Lead Only)
 * Invariant 8: Removal needs a written reason (minimum length 10 characters) shown in the room's event feed.
 * Removed members lose access immediately; their messages and files remain with attribution.
 */
export async function removeMemberAction(
  roomId: string,
  targetUserId: string,
  reason: string,
): Promise<ActionResult<{ removed: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // 1. Validate written reason (minimum 10 chars)
  const validation = validateRemovalReason(reason);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  // 2. Try atomic database stored procedure
  const { data: rpcRes, error: rpcError } = await supabase.rpc("remove_room_member", {
    p_room_id: roomId,
    p_lead_id: user.id,
    p_target_user_id: targetUserId,
    p_reason: validation.trimmedReason,
  });

  if (!rpcError && rpcRes) {
    const res = rpcRes as { success: boolean; error?: string };
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: { removed: true } };
  }

  // 3. Fallback transactional flow
  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("lead_id")
    .eq("id", roomId)
    .single();

  if (roomError || !room) {
    return { success: false, error: "Project room not found." };
  }

  if (room.lead_id !== user.id) {
    return { success: false, error: "Only the project lead can remove members." };
  }

  if (targetUserId === user.id) {
    return { success: false, error: "The project lead cannot be removed. Transfer leadership first." };
  }

  // Update room member to removed
  const admin = createAdminSupabaseClient();
  if (!admin) return { success: false, error: "Supabase service-role credentials are required to remove a room member." };
  const { data: changed, error: updateError } = await admin
    .from("room_members")
    .update({
      status: "removed",
      removed_reason: validation.trimmedReason,
      updated_at: new Date().toISOString(),
    })
    .eq("room_id", roomId)
    .eq("user_id", targetUserId)
    .eq("status", "active")
    .neq("role", "lead")
    .neq("role", "mentor")
    .select("id")
    .maybeSingle();

  if (updateError) {
    return { success: false, error: updateError.message };
  }
  if (!changed) return { success: false, error: "Active removable member not found." };

  // Post to room_events feed visible to all members
  await supabase.from("room_events").insert({
    room_id: roomId,
    actor_id: user.id,
    event_type: "member_removed",
    metadata: {
      target_user_id: targetUserId,
      reason: validation.trimmedReason,
    },
  });

  // Notify removed member
  await insertTrustedNotification({
    user_id: targetUserId,
    type: "room_member_removed",
    title: "Removed from Project Room",
    body: `You were removed from the room: ${validation.trimmedReason.slice(0, 60)}...`,
    link: "/rooms",
  });

  // Audit log (IDs only)
  await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: "room.member_removed",
    target: roomId,
    metadata: {
      target_user_id: targetUserId,
    },
  });

  return { success: true, data: { removed: true } };
}

/**
 * 6. Leave Room ("Delete room" for that member)
 * Invariant: Member's access ends, the room continues.
 */
export async function leaveRoomAction(
  roomId: string,
): Promise<ActionResult<{ left: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // Try database stored procedure
  const { data: rpcRes, error: rpcError } = await supabase.rpc("leave_room", {
    p_room_id: roomId,
    p_user_id: user.id,
  });

  if (rpcError) return { success: false, error: rpcError.message };
  const result = rpcRes as { success?: boolean; error?: string } | null;
  if (!result?.success) {
    return { success: false, error: result?.error || "Could not leave the project room." };
  }
  return { success: true, data: { left: true } };
}

/**
 * 7. Re-add Member
 * Invariant: The lead can re-add only someone who previously accepted, and never a blocked user.
 */
export async function reAddMemberAction(
  roomId: string,
  targetUserId: string,
): Promise<ActionResult<{ readded: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // 1. Try database stored procedure
  const { data: rpcRes, error: rpcError } = await supabase.rpc("re_add_room_member", {
    p_room_id: roomId,
    p_actor_id: user.id,
    p_target_user_id: targetUserId,
  });

  if (!rpcError && rpcRes) {
    const res = rpcRes as { success: boolean; error?: string };
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: { readded: true } };
  }

  // 2. Fallback validation and restoration
  const { data: room } = await supabase.from("rooms").select("id, lead_id, request_id").eq("id", roomId).single();
  if (!room) return { success: false, error: "Project room not found." };

  const { data: actorMember } = await supabase
    .from("room_members")
    .select("role, can_invite_mentors")
    .eq("room_id", roomId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .single();

  if (!actorMember || (room.lead_id !== user.id && !actorMember.can_invite_mentors)) {
    return { success: false, error: "Permission denied: must be lead or have re-add permission." };
  }

  const { data: targetProfile } = await supabase
    .from("profiles")
    .select("is_blocked")
    .eq("id", targetUserId)
    .single();

  if (!targetProfile || targetProfile.is_blocked) {
    return { success: false, error: "Blocked users cannot be re-added to any project room." };
  }

  // Check if target user previously accepted
  const { data: prevMember } = await supabase
    .from("room_members")
    .select("id")
    .eq("room_id", roomId)
    .eq("user_id", targetUserId)
    .maybeSingle();

  const { data: acceptedApp } = await supabase
    .from("applications")
    .select("id")
    .eq("request_id", room.request_id)
    .eq("applicant_id", targetUserId)
    .eq("status", "accepted")
    .maybeSingle();

  const hadAccepted = Boolean(prevMember || acceptedApp);
  const eligibility = validateReAddEligibility(hadAccepted, targetProfile.is_blocked);
  if (!eligibility.valid) {
    return { success: false, error: eligibility.error };
  }

  const admin = createAdminSupabaseClient();
  if (!admin) return { success: false, error: "Supabase service-role credentials are required to re-add a room member." };
  const { data: restored, error: restoreError } = await admin
    .from("room_members")
    .upsert({
      room_id: roomId,
      user_id: targetUserId,
      status: "active",
      removed_reason: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "room_id,user_id" }).select("id").maybeSingle();
  if (restoreError) return { success: false, error: restoreError.message };
  if (!restored) return { success: false, error: "Eligible room membership could not be restored." };

  await supabase.from("room_events").insert({
    room_id: roomId,
    actor_id: user.id,
    event_type: "member_readded",
    metadata: { user_id: targetUserId, readded_by: user.id },
  });

  await insertTrustedNotification({
    user_id: targetUserId,
    type: "room_member_readded",
    title: "Re-added to Project Room",
    body: "You have been re-added to your project room.",
    link: `/rooms/${roomId}`,
  });

  await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: "room.member_readded",
    target: roomId,
    metadata: { target_user_id: targetUserId },
  });

  return { success: true, data: { readded: true } };
}

/**
 * 8. Fetch Room Events Feed
 */
export async function getRoomEventsAction(
  roomId: string,
): Promise<ActionResult<RoomEventWithActor[]>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { data, error } = await supabase
    .from("room_events")
    .select("*, actor:actor_id(id, display_name, department)")
    .eq("room_id", roomId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: (data || []) as unknown as RoomEventWithActor[] };
}

/**
 * 9. Fetch Pending Lead Transfer for Current User / Room
 */
export async function getPendingLeadSwapAction(
  roomId: string,
): Promise<ActionResult<LeadTransfer | null>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { data, error } = await supabase
    .from("lead_transfers")
    .select("*")
    .eq("room_id", roomId)
    .in("status", ["applied", "selected"])
    .or(`current_lead_id.eq.${user.id},target_lead_id.eq.${user.id}`)
    .order("created_at", { ascending: false })
    .maybeSingle();

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: (data as LeadTransfer) || null };
}

/**
 * 10. Fetch Candidates Eligible to be Re-Added (Past accepted members who left or were removed)
 */
export async function getRoomEligibleReAddCandidatesAction(
  roomId: string,
): Promise<ActionResult<Array<{ id: string; display_name: string; department: string; status: string }>>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("id, lead_id, request_id")
    .eq("id", roomId)
    .maybeSingle();
  if (roomError || !room) return { success: false, error: "Project room not found." };

  const { data: actorMember, error: memberError } = await supabase
    .from("room_members")
    .select("status, can_invite_mentors, can_readd_members")
    .eq("room_id", roomId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (memberError) return { success: false, error: memberError.message };
  const canReadd = room.lead_id === user.id || Boolean((actorMember as { can_readd_members?: boolean } | null)?.can_readd_members);
  if (!canReadd || actorMember?.status !== "active") {
    return { success: false, error: "Only the project lead or an authorized member can view re-add candidates." };
  }

  const { data, error } = await supabase
    .from("room_members")
    .select("user_id, status, role, profiles:user_id(id, display_name, department, is_blocked)")
    .eq("room_id", roomId)
    .in("status", ["left", "removed"]);

  if (error) {
    return { success: false, error: error.message };
  }

  const eligible = (data || [])
    .filter((m) => {
      const p = m.profiles as unknown as { is_blocked: boolean };
      return p && !p.is_blocked && m.role !== "mentor";
    })
    .map((m) => {
      const p = m.profiles as unknown as { id: string; display_name: string; department: string };
      return {
        id: p.id,
        display_name: p.display_name,
        department: p.department,
        status: m.status,
      };
    });

  const { data: acceptedApps, error: acceptedError } = await supabase
    .from("applications")
    .select("applicant_id")
    .eq("request_id", room.request_id)
    .eq("status", "accepted");
  if (acceptedError) return { success: false, error: acceptedError.message };
  const accepted = new Set((acceptedApps ?? []).map((app) => app.applicant_id));
  const eligibleAccepted = eligible.filter((candidate) => accepted.has(candidate.id));

  return { success: true, data: eligibleAccepted };
}

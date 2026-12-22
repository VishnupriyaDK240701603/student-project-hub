"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import {
  validateFollowUpRequestInput,
  type FollowUpRequestInput,
} from "@/lib/retention-validation";
import type { TeamRequest, Room, RoomMember, Profile } from "@/types/database.types";

export interface ActionResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface RoomWithDetails extends Room {
  team_requests: TeamRequest | null;
  room_members: (RoomMember & { profiles: Profile | null })[];
}

async function collectRoomStoragePaths(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  roomId: string,
): Promise<{ paths: string[]; error?: string }> {
  const [roomFilesResult, tasksResult] = await Promise.all([
    supabase.from("room_files").select("storage_path").eq("room_id", roomId),
    supabase.from("tasks").select("id").eq("room_id", roomId),
  ]);

  if (roomFilesResult.error || tasksResult.error) {
    return { paths: [], error: roomFilesResult.error?.message || tasksResult.error?.message };
  }

  const taskIds = (tasksResult.data ?? []).map((task) => task.id);
  const attachmentsResult = taskIds.length
    ? await supabase.from("task_attachments").select("storage_path").in("task_id", taskIds)
    : { data: [], error: null };

  if (attachmentsResult.error) {
    return { paths: [], error: attachmentsResult.error.message };
  }

  return {
    paths: [
      ...(roomFilesResult.data ?? []),
      ...(attachmentsResult.data ?? []),
    ].map((file) => file.storage_path),
  };
}

/** Permanently remove a team request and its uploaded application files. */
export async function deleteTeamRequestAction(
  requestId: string,
  confirmation: string,
): Promise<ActionResult<{ deleted: true }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();
  if (!user) return { success: false, error: "Please sign in to delete this request." };

  const { data: request, error: requestError } = await supabase
    .from("team_requests").select("id, lead_id, title").eq("id", requestId).maybeSingle();
  if (requestError) return { success: false, error: requestError.message };
  if (!request) return { success: false, error: "Team request not found." };
  if (request.lead_id !== user.id) return { success: false, error: "Only the team lead can delete this request." };
  if (typeof confirmation !== "string" || confirmation.trim().toLowerCase() !== request.title.trim().toLowerCase()) {
    return { success: false, error: "Type the team request title to confirm deletion." };
  }

  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("id")
    .eq("request_id", requestId)
    .maybeSingle();
  if (roomError) return { success: false, error: roomError.message };
  if (room) {
    return {
      success: false,
      error: "Delete the project room first. This keeps its collaboration data from being removed with the request.",
    };
  }

  const { data: applications, error: applicationsError } = await supabase
    .from("applications")
    .select("id")
    .eq("request_id", requestId);
  if (applicationsError) return { success: false, error: applicationsError.message };
  const appIds = (applications ?? []).map((app) => app.id);
  let applicationFilesRemoved = false;
  if (appIds.length) {
    const { data: files, error: filesError } = await supabase
      .from("application_files")
      .select("storage_path")
      .in("application_id", appIds);
    if (filesError) return { success: false, error: filesError.message };
    const paths = (files ?? []).map((file) => file.storage_path);
    if (paths.length) {
      for (const bucket of ["application-files", "resumes"]) {
        const { error: storageError } = await supabase.storage.from(bucket).remove(paths);
        if (storageError) {
          return { success: false, error: `Could not remove stored application files: ${storageError.message}` };
        }
      }
      applicationFilesRemoved = true;
    }
  }

  const { data, error } = await supabase.rpc("delete_team_request", {
    p_request_id: requestId,
    p_confirmation: confirmation,
  });
  if (error) {
    return {
      success: false,
      error: applicationFilesRemoved
        ? `Uploaded application files were removed, but request deletion failed: ${error.message}`
        : error.message,
    };
  }
  const result = data as { success?: boolean; error?: string } | null;
  if (!result?.success) {
    return {
      success: false,
      error: applicationFilesRemoved
        ? `Uploaded application files were removed, but request deletion failed: ${result?.error || "Please retry."}`
        : result?.error || "Could not delete the team request.",
    };
  }

  return { success: true, data: { deleted: true } };
}

/** Remove a room while preserving its original team request. */
export async function deleteProjectRoomAction(
  roomId: string,
  confirmation: string,
): Promise<ActionResult<{ deleted: true }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();
  if (!user) return { success: false, error: "Please sign in to delete this room." };
  const { data: room, error: roomError } = await supabase
    .from("rooms")
    .select("id, lead_id, request_id")
    .eq("id", roomId)
    .maybeSingle();
  if (roomError) return { success: false, error: roomError.message };
  if (!room) return { success: false, error: "Project room not found." };
  if (room.lead_id !== user.id) return { success: false, error: "Only the team lead can delete this room." };

  const { data: request, error: requestError } = await supabase
    .from("team_requests")
    .select("id, title")
    .eq("id", room.request_id)
    .maybeSingle();
  if (requestError) return { success: false, error: requestError.message };
  if (!request) return { success: false, error: "The original team request could not be verified." };
  if (typeof confirmation !== "string" || confirmation.trim().toLowerCase() !== request.title.trim().toLowerCase()) {
    return { success: false, error: "Type the project title to confirm room deletion." };
  }

  const { data: followUps, error: followUpsError } = await supabase
    .from("team_requests")
    .select("id")
    .eq("room_id", roomId)
    .neq("id", room.request_id);
  if (followUpsError) return { success: false, error: followUpsError.message };
  if (followUps?.length) {
    return {
      success: false,
      error: "Delete linked follow-up requests before deleting this project room.",
    };
  }

  const roomStorage = await collectRoomStoragePaths(supabase, roomId);
  if (roomStorage.error) return { success: false, error: roomStorage.error };
  let roomFilesRemoved = false;
  if (roomStorage.paths.length) {
    const { error: storageError } = await supabase.storage.from("room-files").remove(roomStorage.paths);
    if (storageError) {
      return { success: false, error: `Could not remove stored room files: ${storageError.message}` };
    }
    roomFilesRemoved = true;
  }

  const { data, error } = await supabase.rpc("delete_project_room", {
    p_room_id: roomId,
    p_confirmation: confirmation,
  });
  if (error) {
    return {
      success: false,
      error: roomFilesRemoved
        ? `Room files were removed, but the project room could not be deleted: ${error.message}`
        : error.message,
    };
  }
  const result = data as { success?: boolean; error?: string } | null;
  if (!result?.success) {
    return {
      success: false,
      error: roomFilesRemoved
        ? `Room files were removed, but the project room could not be deleted: ${result?.error || "Please retry."}`
        : result?.error || "Could not delete the project room.",
    };
  }

  // Defensive cleanup: prevent stale request->room links if RPC/schema drift leaves them behind.
  await supabase
    .from("team_requests")
    .update({ room_id: null, status: "closed", updated_at: new Date().toISOString() })
    .eq("id", room.request_id)
    .eq("room_id", roomId);

  return { success: true, data: { deleted: true } };
}

/**
 * Finalize Team & Form Project Room (Lead action)
 * Invariant 9: Forms room when team lead finalizes the team or closes recruitment,
 * populates confirmed members into room_members, and sets 30-day retention on unselected applicants' files.
 */
export async function finalizeTeamAction(
  requestId: string,
): Promise<ActionResult<{ closed: boolean; roomId?: string }>> {
  return closeRequestAction(requestId);
}

export async function closeRequestAction(
  requestId: string,
): Promise<ActionResult<{ closed: boolean; roomId?: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // 1. Fetch request ensuring lead ownership
  const { data: request, error: reqError } = await supabase
    .from("team_requests")
    .select("*")
    .eq("id", requestId)
    .single();

  if (reqError || !request) {
    return { success: false, error: "Team request not found." };
  }

  if (request.lead_id !== user.id) {
    return { success: false, error: "Only the project lead can close this request." };
  }

  if (request.status === "closed") {
    return { success: false, error: "This request is already closed." };
  }

  const { data: roomId, error: closeError } = await supabase.rpc("close_request", {
    p_request_id: requestId,
    p_lead_id: user.id,
  });
  if (closeError) return { success: false, error: closeError.message };

  // Write audit log entry
  await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: "request.closed",
    target: requestId,
    metadata: {
      room_id: roomId || null,
    },
  });

  return {
    success: true,
    data: {
      closed: true,
      roomId: roomId || undefined,
    },
  };
}

/**
 * 2. Create Follow-Up Request (Lead action)
 * Requirement 2: Linked to existing room, shows current members, extra people needed.
 * Accepted people join the same room automatically.
 */
export async function createFollowUpRequestAction(
  input: FollowUpRequestInput,
): Promise<ActionResult<{ request: TeamRequest }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const validation = validateFollowUpRequestInput(input);
  if (!validation.valid || !validation.sanitized) {
    return { success: false, error: validation.error };
  }
  const cleanInput = validation.sanitized;
  const { data, error } = await supabase.rpc("reopen_follow_up_request", {
    p_room_id: cleanInput.roomId,
    p_role_needed: cleanInput.roleNeeded,
    p_description: cleanInput.description,
    p_extra_headcount: cleanInput.extraHeadcount,
    p_tags: cleanInput.tags ?? null,
    p_filter_years: cleanInput.filterYears ?? null,
    p_filter_departments: cleanInput.filterDepartments ?? null,
    p_filter_genders: cleanInput.filterGenders ?? null,
    p_resume_required: cleanInput.resumeRequired ?? null,
  });

  if (error) return { success: false, error: error.message };
  const result = data as { success?: boolean; error?: string; request?: TeamRequest } | null;
  if (!result?.success || !result.request) {
    return { success: false, error: result?.error || "Could not reopen the project request." };
  }

  return { success: true, data: { request: result.request } };
}

/**
 * 4. Fetch Room with Members (For Follow-Up Request overview and room navigation)
 */
export async function getRoomDetailsAction(
  roomId: string,
): Promise<ActionResult<RoomWithDetails>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { data: membership, error: membershipError } = await supabase
    .from("room_members")
    .select("id")
    .eq("room_id", roomId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();
  if (membershipError) {
    return { success: false, error: membershipError.message };
  }
  if (!membership) {
    return { success: false, error: "Room not found or access denied." };
  }

  const { data: room, error } = await supabase
    .from("rooms")
    .select(
      "*, team_requests:team_requests!rooms_request_id_fkey(*), room_members(*, profiles:user_id(display_name, department, admission_year, kind))",
    )
    .eq("id", roomId)
    .eq("room_members.status", "active")
    .single();

  if (error || !room) {
    return { success: false, error: "Room not found or access denied." };
  }

  let linkedRequest = (room.team_requests as TeamRequest | null) || null;
  if (!linkedRequest && room.request_id) {
    const { data: req } = await supabase
      .from("team_requests")
      .select("*")
      .eq("id", room.request_id)
      .maybeSingle();
    linkedRequest = req as TeamRequest | null;
  }

  return {
    success: true,
    data: {
      ...room,
      team_requests: linkedRequest,
    } as unknown as RoomWithDetails,
  };
}

/**
 * 5. Fetch User's Active Rooms
 */
export async function getMyRoomsAction(): Promise<
  ActionResult<Array<Room & { team_requests: TeamRequest | null }>>
> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { data: memberRooms, error } = await supabase
    .from("room_members")
    .select("room_id, rooms(*, team_requests:team_requests!rooms_request_id_fkey(*))")
    .eq("user_id", user.id)
    .eq("status", "active");

  if (error) {
    return { success: false, error: error.message };
  }

  const rawRooms = (memberRooms || [])
    .map((mr) => mr.rooms)
    .filter(Boolean) as unknown as Array<Room & { team_requests: TeamRequest | null }>;

  if (rawRooms.length === 0) {
    return { success: true, data: [] };
  }

  const reqMap = new Map<string, TeamRequest>();
  const roomsMissingLinkedRequest = rawRooms.filter((room) => !room.team_requests);
  if (roomsMissingLinkedRequest.length > 0) {
    const { data: linkedRequests } = await supabase
      .from("team_requests")
      .select("*")
      .in("room_id", roomsMissingLinkedRequest.map((room) => room.id));
    (linkedRequests || []).forEach((req) => {
      if (req.room_id) reqMap.set(req.room_id, req as TeamRequest);
    });
  }

  rawRooms.forEach((room) => {
    const req = room.team_requests;
    if (!req) return;
    if (req.room_id) reqMap.set(req.room_id, req as TeamRequest);
    if (req.id) reqMap.set(req.id, req as TeamRequest);
  });

  const formatted = rawRooms.map((room) => ({
    ...room,
    team_requests:
      room.team_requests ||
      reqMap.get(room.id) ||
      (room.request_id ? reqMap.get(room.request_id) : null) ||
      null,
  }));

  return { success: true, data: formatted };
}

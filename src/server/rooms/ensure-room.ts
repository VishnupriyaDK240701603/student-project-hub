import { createAdminSupabaseClient } from "@/lib/supabase/server";

export async function ensureRoomForRequest(
  requestId: string,
  leadId: string,
  title: string,
): Promise<string | null> {
  const admin = createAdminSupabaseClient();
  if (!admin) throw new Error("Supabase service-role credentials are required to create a project room.");

  const { data: request, error: requestError } = await admin
    .from("team_requests")
    .select("id, lead_id, room_id")
    .eq("id", requestId)
    .maybeSingle();
  if (requestError || !request || request.lead_id !== leadId) return null;

  const { data: existingRoom } = await admin
    .from("rooms")
    .select("id")
    .eq("request_id", requestId)
    .maybeSingle();
  let roomId = existingRoom?.id || request.room_id || null;

  if (!roomId) {
    const { data: newRoom, error } = await admin
      .from("rooms")
      .insert({
        name: title || "Project Team Room",
        request_id: requestId,
        lead_id: leadId,
      })
      .select("id")
      .maybeSingle();
    if (error || !newRoom) {
      console.error("Failed to create room:", error?.message);
      return null;
    }
    roomId = newRoom.id;
  }

  const { error: linkError } = await admin
    .from("team_requests")
    .update({ room_id: roomId })
    .eq("id", requestId)
    .eq("lead_id", leadId);
  if (linkError) throw new Error(`Failed to link room to team request: ${linkError.message}`);

  const { error: leadError } = await admin.from("room_members").upsert(
    {
      room_id: roomId,
      user_id: leadId,
      role: "lead",
      status: "active",
      can_edit_tasks: true,
      can_set_deadlines: true,
      can_invite_mentors: true,
    },
    { onConflict: "room_id,user_id" },
  );
  if (leadError) throw new Error(`Failed to add lead to project room: ${leadError.message}`);

  const { data: teamApps, error: appsError } = await admin
    .from("applications")
    .select("applicant_id, status")
    .eq("request_id", requestId)
    .in("status", ["accepted", "selected"]);
  if (appsError) throw new Error(`Failed to fetch selected team members: ${appsError.message}`);

  for (const app of teamApps || []) {
    if (app.status === "selected") {
      const { error } = await admin
        .from("applications")
        .update({ status: "accepted", updated_at: new Date().toISOString() })
        .eq("request_id", requestId)
        .eq("applicant_id", app.applicant_id);
      if (error) throw new Error(`Failed to accept selected application: ${error.message}`);
    }

    const { error } = await admin.from("room_members").upsert(
      {
        room_id: roomId,
        user_id: app.applicant_id,
        role: "member",
        status: "active",
      },
      { onConflict: "room_id,user_id" },
    );
    if (error) throw new Error(`Failed to add accepted member to project room: ${error.message}`);
  }

  return roomId;
}

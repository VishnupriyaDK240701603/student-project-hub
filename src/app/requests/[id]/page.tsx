import { redirect } from "next/navigation";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import { getApplicationsForRequest, type ApplicationWithDetails } from "@/server/actions/applications";
import type { Application, ApplicationFile, TeamRequest } from "@/types/database.types";
import RequestDetailsClient, { type InitialRequestDetails } from "./RequestDetailsClient";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function RequestDetailsPage({ params }: PageProps) {
  const { id: requestId } = await params;
  const { supabase, user } = await createAuthenticatedSupabaseClient();
  if (!user) redirect("/login");

  const initialData: InitialRequestDetails = {
    request: null,
    currentUserId: user.id,
    leadProfile: null,
    myApplication: null,
    leadApplications: [],
    activeRoomId: null,
    isOriginalProjectRequest: true,
    activeRoomMembers: [],
    error: null,
  };

  const { data, error } = await supabase
    .from("team_requests")
    .select("*, profiles:lead_id(display_name, department, admission_year)")
    .eq("id", requestId)
    .maybeSingle();

  if (error || !data) {
    initialData.error =
      error?.message ||
      "This request could not be found or you may not be eligible to view it based on department, year, or gender filters.";
    return <RequestDetailsClient requestId={requestId} initialData={initialData} />;
  }

  const request = data as unknown as TeamRequest & {
    profiles?: { display_name: string; department: string; admission_year: number | null };
  };
  initialData.request = request;
  initialData.leadProfile = request.profiles ?? null;

  let targetRoomId = request.room_id || null;
  if (!targetRoomId && (request.status === "full" || request.status === "closed")) {
    const { data: room } = await supabase
      .from("rooms")
      .select("id")
      .eq("request_id", requestId)
      .maybeSingle();
    if (room) targetRoomId = room.id;
  } else if (targetRoomId) {
    const { data: room } = await supabase
      .from("rooms")
      .select("request_id")
      .eq("id", targetRoomId)
      .maybeSingle();
    initialData.isOriginalProjectRequest =
      !room?.request_id || room.request_id === requestId;
  }

  initialData.activeRoomId = targetRoomId;
  if (targetRoomId) {
    const { data: members } = await supabase
      .from("room_members")
      .select("id, user_id, role, profiles:user_id(display_name, department)")
      .eq("room_id", targetRoomId)
      .eq("status", "active");
    initialData.activeRoomMembers = (members || []) as unknown as InitialRequestDetails["activeRoomMembers"];
  }

  if (request.lead_id === user.id) {
    const applications = await getApplicationsForRequest(requestId);
    if (applications.success && applications.data) {
      initialData.leadApplications = applications.data as ApplicationWithDetails[];
    }
  } else {
    const { data: application } = await supabase
      .from("applications")
      .select("*, application_files(*)")
      .eq("request_id", requestId)
      .eq("applicant_id", user.id)
      .maybeSingle();
    initialData.myApplication = application as (Application & { application_files?: ApplicationFile[] }) | null;
  }

  return <RequestDetailsClient requestId={requestId} initialData={initialData} />;
}

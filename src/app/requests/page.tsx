import RequestsClient from "./RequestsClient";
import { getTeamRequestsFeed } from "@/server/actions/requests";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import type { TeamRequest } from "@/types/database.types";
import { redirect } from "next/navigation";

// This page is private and must render data for the current request's user.
export const dynamic = "force-dynamic";

export default async function RequestsPage() {
  const { user, profile } = await createAuthenticatedSupabaseClient();
  if (!user) redirect("/login");

  const result = await getTeamRequestsFeed();
  const initialRequests: TeamRequest[] =
    result.success && result.data ? result.data.requests : [];

  return (
    <RequestsClient
      initialRequests={initialRequests}
      initialTotal={result.success && result.data ? result.data.total : 0}
      currentUserId={user.id}
      currentUserName={profile?.display_name || "Student"}
      currentUserDept={profile?.department || "CSE"}
    />
  );
}

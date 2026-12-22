import { redirect } from "next/navigation";
import { CURRENT_CONSENT_VERSION } from "@/config/consent";
import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import ProfileClient, { type ProfileData } from "./ProfileClient";
import type { GenderEnum } from "@/types/database.types";

export default async function ProfilePage() {
  const { authenticated, user, profile, profileError } =
    await createAuthenticatedSupabaseClient();

  if (!authenticated) redirect("/login");
  if (profileError) {
    return <ProfileClient initialProfile={null} initialError="Failed to load profile." />;
  }
  if (!profile) redirect("/onboarding");
  if (profile.is_blocked || profile.is_deactivated) {
    redirect(`/blocked?reason=${profile.is_deactivated ? "deactivated" : "blocked"}`);
  }
  if (!user || profile.consent_version !== CURRENT_CONSENT_VERSION) {
    redirect("/onboarding");
  }

  const initialProfile: ProfileData = {
    email: profile.email,
    display_name: profile.display_name || "",
    kind: profile.kind as ProfileData["kind"],
    admission_year: profile.admission_year,
    department: profile.department,
    gender: (profile.gender || "prefer_not_to_say") as GenderEnum,
  };

  return <ProfileClient initialProfile={initialProfile} />;
}

"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import { sanitizeDisplayName } from "@/lib/sanitize";
import type { GenderEnum } from "@/types/database.types";

const VALID_GENDERS = new Set<GenderEnum>(["female", "male", "other", "prefer_not_to_say"]);

export async function updateOwnProfileAction(input: {
  displayName: string;
  gender: GenderEnum;
}): Promise<{ success: true; displayName: string; gender: GenderEnum } | { success: false; error: string }> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();
  if (!user) return { success: false, error: "Your session or account status could not be verified. Sign in again." };

  if (!input || typeof input.displayName !== "string" || !VALID_GENDERS.has(input.gender)) {
    return { success: false, error: "Enter valid profile details." };
  }

  const displayName = sanitizeDisplayName(input.displayName);
  const characterCount = Array.from(displayName).length;
  if (characterCount < 2 || characterCount > 100) {
    return { success: false, error: "Display name must be between 2 and 100 characters." };
  }

  const { data: currentProfile, error: currentProfileError } = await supabase
    .from("profiles")
    .select("display_name, gender")
    .eq("id", user.id)
    .maybeSingle();
  if (currentProfileError || !currentProfile) {
    return { success: false, error: "Could not load your current profile. Try again." };
  }
  if (currentProfile.display_name === displayName && currentProfile.gender === input.gender) {
    await supabase.from("audit_log").insert({
    actor_id: user.id,
    action: "profile.updated",
    target: user.id,
    metadata: { changed: ["display_name", "gender"] },
  });

  return { success: true, displayName, gender: input.gender };
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({ display_name: displayName, gender: input.gender, updated_at: new Date().toISOString() })
    .eq("id", user.id)
    .select("id")
    .maybeSingle();
  if (error || !data) {
    return { success: false, error: "Could not save your profile. Check your account status and try again." };
  }
  return { success: true, displayName, gender: input.gender };
}

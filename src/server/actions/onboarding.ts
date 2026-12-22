"use server";

import { createServerSupabaseClient, createAdminSupabaseClient } from "@/lib/supabase/server";
import { parseConfiguredSignInEmail } from "@/lib/auth/environment";
import type { GenderEnum } from "@/types/database.types";
import { CURRENT_CONSENT_VERSION } from "@/config/consent";
import { sanitizeDisplayName } from "@/lib/sanitize";

const GENDERS = new Set<GenderEnum>(["female", "male", "other", "prefer_not_to_say"]);

export async function completeOnboardingAction(input: {
  displayName: string;
  gender: GenderEnum;
  consentAccepted: boolean;
  consentVersion: string;
}): Promise<{ success: true } | { success: false; error: string }> {
  const supabase = await createServerSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user?.email || !user.email_confirmed_at) {
    return { success: false, error: "Your verified sign-in session has expired. Please sign in again." };
  }

  const parsed = parseConfiguredSignInEmail(user.email);
  if (!parsed) return { success: false, error: "This account is not allowed to use the college project hub." };

  if (!input || typeof input.displayName !== "string") {
    return { success: false, error: "Enter a valid display name." };
  }
  const displayName = sanitizeDisplayName(input.displayName);
  if (Array.from(displayName).length < 2 || Array.from(displayName).length > 100) {
    return { success: false, error: "Display name must be between 2 and 100 characters." };
  }
  if (!GENDERS.has(input.gender)) {
    return { success: false, error: "Choose a valid gender preference." };
  }
  if (input.consentAccepted !== true || input.consentVersion !== CURRENT_CONSENT_VERSION) {
    return { success: false, error: "Accept the current privacy notice to continue." };
  }

  const admin = createAdminSupabaseClient();
  if (!admin) return { success: false, error: "Profile saving is temporarily unavailable. Please try again later." };

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("is_blocked, is_deactivated, consent_version")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError || !profile) {
    return { success: false, error: "Your profile could not be verified. Please sign in again." };
  }
  if (profile.is_blocked || profile.is_deactivated) {
    return { success: false, error: "This account is restricted from updating its profile." };
  }
  if (profile.consent_version === CURRENT_CONSENT_VERSION) {
    return { success: false, error: "Your profile is already complete. Open Profile Settings to edit it." };
  }

  const { data: updatedProfile, error } = await admin
    .from("profiles")
    .update({
      email: parsed.email,
      display_name: displayName,
      kind: parsed.kind,
      admission_year: parsed.year,
      department: parsed.department,
      gender: input.gender,
      consent_version: CURRENT_CONSENT_VERSION,
      consent_given_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", user.id)
    .eq("is_blocked", false)
    .eq("is_deactivated", false)
    .neq("consent_version", CURRENT_CONSENT_VERSION)
    .select("id")
    .maybeSingle();

  if (error || !updatedProfile) {
    return { success: false, error: "We couldn't save your profile. Please try again." };
  }
  return { success: true };
}

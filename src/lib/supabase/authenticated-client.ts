import { createServerSupabaseClient } from "./server";
import { CURRENT_CONSENT_VERSION } from "@/config/consent";
import { parseConfiguredSignInEmail } from "@/lib/auth/environment";
import { cache } from "react";

const resolveAuthenticatedSupabaseClient = cache(async (allowRestrictedAccount: boolean) => {
  const supabase = await createServerSupabaseClient();
  const {
    data,
  } = await supabase.auth.getClaims();
  const claims = data?.claims;

  const user = claims?.sub ? { id: claims.sub } : null;
  if (!user) {
    return {
      supabase,
      user: null,
      profile: null,
      authenticated: false,
      profileError: null,
    };
  }

  // Never trust a client action just because middleware was bypassed. Restricted
  // moderation actions still require a college/demo allowlisted identity.
  const email = typeof claims?.email === "string" ? claims.email : "";
  if (!parseConfiguredSignInEmail(email)) {
    return {
      supabase,
      user: null,
      profile: null,
      authenticated: false,
      profileError: null,
    };
  }
  if (allowRestrictedAccount) {
    return {
      supabase,
      user,
      profile: null,
      authenticated: true,
      profileError: null,
    };
  }

  const { data: profile, error } = await supabase
    .from("profiles")
    .select(
      "is_blocked, is_deactivated, consent_version, display_name, department, kind, email, admission_year, gender",
    )
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    return { supabase, user: null, profile: null, authenticated: true, profileError: error };
  }
  if (!profile) {
    return { supabase, user: null, profile: null, authenticated: true, profileError: null };
  }

  if (
    profile.is_blocked ||
    profile.is_deactivated ||
    profile.consent_version !== CURRENT_CONSENT_VERSION
  ) {
    return { supabase, user: null, profile, authenticated: true, profileError: null };
  }

  return { supabase, user, profile, authenticated: true, profileError: null };
});

export async function createAuthenticatedSupabaseClient(options: { allowRestrictedAccount?: boolean } = {}) {
  return resolveAuthenticatedSupabaseClient(options.allowRestrictedAccount === true);
}

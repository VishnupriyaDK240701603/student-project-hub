import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { Logger } from "@/lib/logger";
import { parseConfiguredSignInEmail } from "@/lib/auth/environment";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { CURRENT_CONSENT_VERSION } from "@/config/consent";

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (process.env.NODE_ENV === "production" && !configuredSiteUrl) {
    return NextResponse.json({ error: "Authentication callback is not configured." }, { status: 503 });
  }
  let origin: string;
  try {
    if (configuredSiteUrl) {
      const siteUrl = new URL(configuredSiteUrl);
      if (!['https:', 'http:'].includes(siteUrl.protocol) || siteUrl.username || siteUrl.password ||
          (process.env.NODE_ENV === 'production' && siteUrl.protocol !== 'https:')) {
        throw new Error('Invalid site URL');
      }
      origin = siteUrl.origin;
    } else {
      origin = requestUrl.origin;
    }
  } catch {
    return NextResponse.json({ error: "Authentication callback is not configured." }, { status: 503 });
  }
  const code = requestUrl.searchParams.get("code");
  if (!code) return NextResponse.redirect(new URL("/login?error=auth_failed", origin));

  const cookieStore = await cookies();
  const cookiesToForward: Array<{
    name: string;
    value: string;
    options?: Parameters<typeof cookieStore.set>[2];
  }> = [];
  const withCookies = (response: NextResponse) => {
    cookiesToForward.forEach(({ name, value, options }) => {
      response.cookies.set(name, value, options);
    });
    return response;
  };
  const redirect = (path: string) => withCookies(NextResponse.redirect(new URL(path, origin)));
  const abortAuthenticatedCallback = async (path: string, actorId: string) => {
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        Logger.error("auth_callback_cleanup_failed", { actorId, error: signOutError });
      }
    } catch (error) {
      // Cookie clearing below remains mandatory even if the Auth endpoint throws.
      Logger.error("auth_callback_cleanup_failed", {
        actorId,
        error: error instanceof Error ? error : { message: String(error) },
      });
    }
    const response = redirect(path);
    // Do not forward the just-exchanged session when server-side profile setup failed.
    for (const { name } of cookiesToForward) response.cookies.delete(name);
    for (const { name } of cookieStore.getAll()) {
      if (name.startsWith("sb-") || name.includes("auth") || name.includes("token")) {
        response.cookies.delete(name);
      }
    }
    return response;
  };

  const { url, anonKey } = getSupabasePublicConfig();
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value, options }) => {
          cookiesToForward.push({ name, value, options });
        });
      },
    },
  });

  const { data: sessionData, error: exchangeError } =
    await supabase.auth.exchangeCodeForSession(code);
  const user = sessionData?.user;

  if (exchangeError || !user) {
    Logger.error("auth_code_exchange_failed", { error: exchangeError ?? undefined });
    return redirect("/login?error=auth_failed");
  }

  const email = (user.email || "").trim().toLowerCase();
  const parsed = parseConfiguredSignInEmail(email);
  if (!user.email_confirmed_at || !parsed) {
    Logger.warn("unauthorized_sign_in_rejected", { actorId: user.id });
    return abortAuthenticatedCallback(
      parsed ? "/login?error=email_unverified" : "/login?error=unauthorized_domain",
      user.id,
    );
  }

  const adminSupabase = createAdminSupabaseClient();
  if (!adminSupabase) {
    Logger.error("auth_profile_sync_unavailable", { actorId: user.id });
    return abortAuthenticatedCallback("/login?error=service_unavailable", user.id);
  }

  const { data: profileBeforeCreate, error: profileLookupError } = await adminSupabase
    .from("profiles")
    .select("id, is_blocked, is_deactivated, consent_version")
    .eq("id", user.id)
    .maybeSingle();

  if (profileLookupError) {
    Logger.error("auth_profile_lookup_failed", {
      actorId: user.id,
      error: profileLookupError,
    });
    return abortAuthenticatedCallback("/login?error=service_unavailable", user.id);
  }

  if (!profileBeforeCreate) {
    const metadataName = typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name.trim()
      : "";
    const parsedName = `${parsed.name.charAt(0).toUpperCase() + parsed.name.slice(1)}${parsed.initial ? ` ${parsed.initial.toUpperCase()}` : ""}`;
    const normalizeName = (value: string) =>
      Array.from(value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, 100).join("");
    const displayName = [metadataName, parsedName, parsed.kind === "staff" ? "Staff User" : "Student User"]
      .map(normalizeName)
      .find((value) => Array.from(value).length >= 2) || "Student User";
    const { error: profileInsertError } = await adminSupabase.from("profiles").upsert({
      id: user.id,
      email,
      display_name: displayName,
      kind: parsed.kind,
      admission_year: parsed.year,
      department: parsed.department,
      gender: "prefer_not_to_say",
      // The user has not accepted the notice yet. Middleware keeps this account
      // on onboarding until the authenticated onboarding action records consent.
      consent_version: "pending",
    }, { onConflict: "id", ignoreDuplicates: true });

    if (profileInsertError) {
      Logger.error("auth_profile_create_failed", {
        actorId: user.id,
        error: profileInsertError,
      });
      return abortAuthenticatedCallback("/login?error=service_unavailable", user.id);
    }

    // A concurrent callback may have won the insert and onboarding may even
    // have completed while this request was in flight. Re-read; never overwrite.
  }

  const { data: existingProfile, error: profileRefreshError } = await adminSupabase
    .from("profiles")
    .select("id, is_blocked, is_deactivated, consent_version")
    .eq("id", user.id)
    .maybeSingle();
  if (profileRefreshError || !existingProfile) {
    Logger.error("auth_profile_recheck_failed", { actorId: user.id, error: profileRefreshError || undefined });
    return abortAuthenticatedCallback("/login?error=service_unavailable", user.id);
  }

  if (existingProfile.is_blocked || existingProfile.is_deactivated) {
    return redirect(`/blocked?reason=${existingProfile.is_deactivated ? "deactivated" : "blocked"}`);
  }

  // These attributes are derived from the verified institutional address and
  // must be repaired on sign-in for profiles written by older client versions.
  const { error: profileSyncError } = await adminSupabase
    .from("profiles")
    .update({
      email,
      kind: parsed.kind,
      admission_year: parsed.year,
      department: parsed.department,
      updated_at: new Date().toISOString(),
    })
    .eq("id", user.id);
  if (profileSyncError) {
    Logger.error("auth_profile_attribute_sync_failed", { actorId: user.id, error: profileSyncError });
    return abortAuthenticatedCallback("/login?error=service_unavailable", user.id);
  }

  if (existingProfile.consent_version !== CURRENT_CONSENT_VERSION) return redirect("/onboarding");

  const requestedDestination = requestUrl.searchParams.get("next") || "/";
  const destination = new URL(requestedDestination, origin);
  const safeDestination = destination.origin === origin ? destination : new URL("/", origin);
  return withCookies(NextResponse.redirect(safeDestination));
}

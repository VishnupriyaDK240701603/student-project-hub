import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { Logger } from "@/lib/logger";
import { parseConfiguredSignInEmail } from "@/lib/auth/environment";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { CURRENT_CONSENT_VERSION } from "@/config/consent";

const AUTHZ_COOKIE = "sph_az";
const AUTHZ_TTL_MS = 2 * 60 * 1000;

type AuthzCache = {
  sub: string;
  kind: "student" | "staff";
  consent: string;
  blocked: boolean;
  deactivated: boolean;
  role: "" | "owner" | "moderator";
  exp: number;
};

async function signAuthz(payload: string): Promise<string | null> {
  const secret = process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const b64 = btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return b64;
}

async function readAuthzCookie(request: NextRequest, sub: string): Promise<AuthzCache | null> {
  const raw = request.cookies.get(AUTHZ_COOKIE)?.value;
  if (!raw) return null;
  const [payloadB64, sig] = raw.split(".");
  if (!payloadB64 || !sig) return null;
  const expected = await signAuthz(payloadB64);
  if (!expected || expected !== sig) return null;
  try {
    const json = JSON.parse(atob(payloadB64.replace(/-/g, "+").replace(/_/g, "/"))) as AuthzCache;
    if (json.sub !== sub || json.exp < Date.now()) return null;
    return json;
  } catch {
    return null;
  }
}

async function writeAuthzCookie(response: NextResponse, cache: AuthzCache): Promise<void> {
  const payloadB64 = btoa(JSON.stringify(cache)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const sig = await signAuthz(payloadB64);
  if (!sig) return;
  response.cookies.set(AUTHZ_COOKIE, `${payloadB64}.${sig}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(AUTHZ_TTL_MS / 1000),
  });
}

const publicPaths = [
  "/login",
  "/auth",
  "/privacy",
  "/api/auth",
  "/api/cron/graduation-deactivation",
  "/api/cron/application-file-retention",
  "/api/cron/invite-expiration",
  "/api/health",
  "/_next",
  "/favicon.ico",
  "/manifest.json",
  "/icons",
  "/sw.js",
  "/offline",
  "/design",
];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const loginError = request.nextUrl.searchParams.get("error");
  if (
    pathname === "/login" &&
    loginError === "unauthorized_domain"
  ) {
    const { url, anonKey } = getSupabasePublicConfig();
    let response = NextResponse.next({ request });
    const supabase = createServerClient(url, anonKey, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    });
    try {
      const { error } = await supabase.auth.signOut();
      if (error) Logger.warn("login_restricted_session_signout_failed", { error });
    } catch (error) {
      Logger.warn("login_restricted_session_signout_failed", {
        error: error instanceof Error ? error : { message: String(error) },
      });
    }
    for (const { name } of request.cookies.getAll()) {
      if (name.startsWith("sb-") || name.toLowerCase().includes("auth") || name.toLowerCase().includes("token")) {
        response.cookies.delete(name);
      }
    }
    return response;
  }

  if (pathname === "/" && request.nextUrl.searchParams.has("error")) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("error", "auth_failed");
    return NextResponse.redirect(url);
  }

  if (publicPaths.some((path) => pathname === path || pathname.startsWith(`${path}/`))) {
    return NextResponse.next();
  }

  const { url, anonKey } = getSupabasePublicConfig();
  let supabaseResponse = NextResponse.next({ request });
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
  });

  const redirect = (path: string, error?: string, query?: Record<string, string>) => {
    const target = request.nextUrl.clone();
    target.pathname = path;
    target.search = "";
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        target.searchParams.set(key, value);
      }
    } else if (error) {
      target.searchParams.set("error", error);
    }

    const response = NextResponse.redirect(target);
    supabaseResponse.cookies.getAll().forEach(({ name, value, ...options }) => {
      response.cookies.set(name, value, options);
    });
    return response;
  };

  // Verify the signed JWT locally when the project uses asymmetric signing keys.
  // This avoids a per-navigation round trip to the Supabase Auth API.
  let claims: { sub?: string; email?: string } | null = null;
  let authError: { name: string } | null = null;
  try {
    const result = await supabase.auth.getClaims();
    claims = result.data?.claims ?? null;
    authError = result.error ?? null;
  } catch (error) {
    Logger.error("middleware_auth_verification_failed", {
      error: error instanceof Error ? error : { message: String(error) },
    });
    return NextResponse.json(
      { error: "Authentication service is temporarily unavailable." },
      { status: 503 },
    );
  }

  if (authError && authError.name !== "AuthSessionMissingError") {
    Logger.error("middleware_auth_verification_failed", { error: authError });
    return NextResponse.json(
      { error: "Authentication service is temporarily unavailable." },
      { status: 503 },
    );
  }

  if (!claims?.sub) return redirect("/login");

  const email = (typeof claims.email === "string" ? claims.email : "").trim().toLowerCase();
  const parsed = parseConfiguredSignInEmail(email);
  if (!parsed) return redirect("/login", "unauthorized_domain");
  const isOwnerRoute = pathname === "/owner" || pathname.startsWith("/owner/");
  const isModRoute =
    pathname === "/staff/moderator-console" ||
    pathname.startsWith("/staff/moderator-console/");
  const isStaffRoute =
    pathname === "/staff" ||
    pathname.startsWith("/staff/");
  const cached = await readAuthzCookie(request, claims.sub);
  let profileRes: { data: { is_blocked: boolean | null; is_deactivated: boolean | null; consent_version: string | null; kind: "student" | "staff" | null } | null; error: { message?: string } | null };
  let roleRes: { data: { role: string } | null; error: { message?: string } | null } | null = null;
  const canUseCache = cached && (!isOwnerRoute || cached.role === "owner") && (!isModRoute || cached.role === "moderator");
  if (canUseCache && cached) {
    profileRes = { data: { is_blocked: cached.blocked, is_deactivated: cached.deactivated, consent_version: cached.consent, kind: cached.kind }, error: null };
    roleRes = isOwnerRoute ? { data: { role: "owner" }, error: null } : isModRoute ? { data: { role: "moderator" }, error: null } : null;
  } else {
    const profilePromise = supabase
      .from("profiles")
      .select("is_blocked, is_deactivated, consent_version, kind")
      .eq("id", claims.sub)
      .maybeSingle();
    const rolePromise = isOwnerRoute
      ? supabase.from("app_roles").select("role").eq("user_id", claims.sub).eq("role", "owner").maybeSingle()
      : isModRoute
        ? supabase.from("app_roles").select("role").eq("user_id", claims.sub).eq("role", "moderator").maybeSingle()
        : Promise.resolve(null);
    try {
      const results = await Promise.all([profilePromise, rolePromise] as const);
      profileRes = results[0];
      roleRes = results[1];
    } catch (error) {
      Logger.error("middleware_account_verification_failed", {
        error: error instanceof Error ? error : { message: String(error) },
      });
      return NextResponse.json(
        { error: "Account verification is temporarily unavailable." },
        { status: 503 },
      );
    }
    const lookupError = profileRes.error ?? roleRes?.error;
    if (lookupError) {
      Logger.error("middleware_account_verification_failed", {
        error: lookupError,
        metadata: {
          profileLookupFailed: Boolean(profileRes.error),
          roleLookupFailed: Boolean(roleRes?.error),
        },
      });
      return NextResponse.json(
        { error: "Account verification is temporarily unavailable." },
        { status: 503 },
      );
    }
    if (profileRes.data) {
      const role = roleRes?.data?.role === "owner" ? "owner" : roleRes?.data?.role === "moderator" ? "moderator" : "";
      await writeAuthzCookie(supabaseResponse, {
        sub: claims.sub,
        kind: (profileRes.data.kind as "student" | "staff") || parsed.kind,
        consent: profileRes.data.consent_version || "",
        blocked: Boolean(profileRes.data.is_blocked),
        deactivated: Boolean(profileRes.data.is_deactivated),
        role,
        exp: Date.now() + AUTHZ_TTL_MS,
      });
    }
  }

  // Restricted status takes precedence over profile-kind consistency so an
  // already-blocked account is not signed out before reaching its response flow.
  if (profileRes.data?.is_blocked || profileRes.data?.is_deactivated) {
    if (pathname === "/blocked") return supabaseResponse;
    return redirect("/blocked", undefined, {
      reason: profileRes.data.is_deactivated ? "deactivated" : "blocked",
    });
  }

  // Student/staff detection: the profile kind must match the kind parsed from
  // the sign-in email. A mismatch means the account is not who it claims to be.
  if (profileRes.data && profileRes.data.kind !== parsed.kind) {
    return redirect("/login", "unauthorized_domain");
  }

  // /blocked is protected and only renders for a restricted authenticated
  // account. Other signed-in users go to their normal destination.
  if (pathname === "/blocked") {
    return redirect(profileRes.data?.consent_version === CURRENT_CONSENT_VERSION ? "/requests" : "/onboarding");
  }

  if (!profileRes.data && pathname !== "/onboarding") {
    return redirect("/onboarding");
  }

  // Role membership is checked only after the user has a provisioned staff profile.
  // Each query is filtered to the exact required role, so row presence is the
  // single role assertion; no second, drift-prone string check is needed.
  if (isOwnerRoute && (!roleRes?.data || profileRes.data?.kind !== "staff")) return redirect("/");
  if (isModRoute && (!roleRes?.data || profileRes.data?.kind !== "staff")) return redirect("/");

  if (isStaffRoute && profileRes.data?.kind !== "staff") {
    return redirect("/requests");
  }
  if (profileRes.data && profileRes.data.consent_version !== CURRENT_CONSENT_VERSION && pathname !== "/onboarding") {
    return redirect("/onboarding");
  }
  if (profileRes.data?.consent_version === CURRENT_CONSENT_VERSION && pathname === "/onboarding") {
    return redirect("/requests");
  }
  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|manifest\\.json|sw\\.js|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|json|css|js|woff|woff2|ttf|eot)$).*)",
  ],
};

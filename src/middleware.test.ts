import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Logger } from "@/lib/logger";

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  getClaims: vi.fn(),
  signOut: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: mocks.createServerClient,
}));

import { middleware } from "./middleware";

function createQuery(data: unknown, error: unknown = null) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error }),
  };
  return query;
}

describe("middleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "public-test-key";
    mocks.getClaims.mockResolvedValue({
      data: {
        claims: {
          sub: "student-1",
          email: "student.a.24.cse@rajalakshmi.edu.in",
        },
      },
      error: null,
    });
    mocks.createServerClient.mockReturnValue({
      auth: { getClaims: mocks.getClaims, signOut: mocks.signOut },
      from: mocks.from,
    });
    mocks.signOut.mockResolvedValue({ error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return createQuery({ is_blocked: false, is_deactivated: false, consent_version: "v1.0", kind: "student" });
      }
      return createQuery(null);
    });
  });

  it.each([
    "/api/cron/graduation-deactivation",
    "/api/cron/application-file-retention",
    "/api/cron/invite-expiration",
  ])("lets secret-protected cron routes reach their own authentication for %s", async (path) => {
    const response = await middleware(new NextRequest(`https://app.test${path}`));

    expect(response.status).toBe(200);
    expect(mocks.getClaims).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("skips the role lookup for a regular college account", async () => {
    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.status).toBe(200);
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.from).toHaveBeenCalledWith("profiles");
  });

  it("fails closed when the account status lookup fails", async () => {
    const loggerSpy = vi.spyOn(Logger, "error").mockImplementation(() => "");
    mocks.from.mockImplementation(() => createQuery(null, { message: "database unavailable" }));

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.status).toBe(503);
    expect(loggerSpy).toHaveBeenCalledWith(
      "middleware_account_verification_failed",
      expect.objectContaining({
        error: { message: "database unavailable" },
        metadata: { profileLookupFailed: true, roleLookupFailed: false },
      }),
    );
    loggerSpy.mockRestore();
  });

  it("fails closed when the claim verification throws", async () => {
    mocks.getClaims.mockRejectedValue(new Error("network down"));

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.status).toBe(503);
  });

  it("fails closed when the profile lookup throws", async () => {
    mocks.from.mockImplementation(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockRejectedValue(new Error("network down")),
    }));

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.status).toBe(503);
  });

  it("sends accounts without a profile to onboarding", async () => {
    mocks.from.mockImplementation(() => createQuery(null));

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.headers.get("location")).toBe("https://app.test/onboarding");
  });

  it("keeps signed-in accounts on onboarding until consent is recorded", async () => {
    mocks.from.mockImplementation((table: string) =>
      table === "profiles"
        ? createQuery({ is_blocked: false, is_deactivated: false, consent_version: "pending", kind: "student" })
        : createQuery(null),
    );

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.headers.get("location")).toBe("https://app.test/onboarding");
  });

  it("rejects a non-college account before role checks", async () => {
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "outside-user", email: "user@gmail.com" } },
      error: null,
    });
    const response = await middleware(new NextRequest("https://app.test/requests"));
    expect(response.headers.get("location")).toBe("https://app.test/login?error=unauthorized_domain");
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("signs out and clears auth cookies on the unauthorized-domain login screen even if signOut fails", async () => {
    mocks.signOut.mockRejectedValue(new Error("Auth endpoint unavailable"));
    const request = new NextRequest("https://app.test/login?error=unauthorized_domain", {
      headers: { cookie: "sb-project-auth-token=stale-session" },
    });

    const response = await middleware(request);

    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(response.headers.get("set-cookie")).toContain("sb-project-auth-token");
    expect(response.headers.get("set-cookie")).toMatch(/Max-Age=0|Expires=/i);
  });

  it.each(["blocked_session", "account_blocked", "blocked", "deactivated"])(
    "does not sign out for the obsolete %s login error",
    async (error) => {
      const response = await middleware(new NextRequest(`https://app.test/login?error=${error}`));

      expect(response.status).toBe(200);
      expect(mocks.signOut).not.toHaveBeenCalled();
      expect(mocks.createServerClient).not.toHaveBeenCalled();
    },
  );

  it("does not redirect arbitrary code query parameters to the auth callback", async () => {
    const response = await middleware(new NextRequest("https://app.test/requests?code=unrelated-value"));

    expect(response.headers.get("location")).toBeNull();
    expect(mocks.getClaims).toHaveBeenCalledOnce();
  });

  it("routes restricted accounts to a status-specific blocked screen", async () => {
    mocks.from.mockImplementation(() => createQuery({
      is_blocked: false,
      is_deactivated: true,
      consent_version: "v1.0",
      kind: "student",
    }));

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.headers.get("location")).toBe("https://app.test/blocked?reason=deactivated");
  });

  it("allows an exact non-production demo email", async () => {
    const previousAppEnv = process.env.APP_ENV;
    const previousDemoEmails = process.env.DEMO_ALLOWED_EMAILS;
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.APP_ENV = "staging";
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    process.env.DEMO_ALLOWED_EMAILS = "demo.user@gmail.com";
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "demo-user", email: "demo.user@gmail.com" } },
      error: null,
    });
    try {
      const response = await middleware(new NextRequest("https://app.test/requests"));
      expect(response.status).toBe(200);
    } finally {
      if (previousAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = previousAppEnv;
      if (previousDemoEmails === undefined) delete process.env.DEMO_ALLOWED_EMAILS;
      else process.env.DEMO_ALLOWED_EMAILS = previousDemoEmails;
      if (previousNodeEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
      else (process.env as Record<string, string | undefined>).NODE_ENV = previousNodeEnv;
    }
  });

  it("allows an owner with a staff profile on /owner", async () => {
    const tables: string[] = [];
    mocks.from.mockImplementation((table: string) => {
      tables.push(table);
      return table === "profiles"
        ? createQuery({ is_blocked: false, is_deactivated: false, consent_version: "v1.0", kind: "staff" })
        : createQuery({ role: "owner" });
    });
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "staff-1", email: "faculty.s.cse@rajalakshmi.edu.in" } }, error: null,
    });

    const response = await middleware(new NextRequest("https://app.test/owner"));

    expect(tables).toEqual(["profiles", "app_roles"]);
    expect(response.status).toBe(200);
  });

  it("allows a moderator with a staff profile on the moderator console", async () => {
    mocks.from.mockImplementation((table: string) => table === "profiles"
      ? createQuery({ is_blocked: false, is_deactivated: false, consent_version: "v1.0", kind: "staff" })
      : createQuery({ role: "moderator" }));
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "staff-1", email: "faculty.s.cse@rajalakshmi.edu.in" } }, error: null,
    });

    const response = await middleware(new NextRequest("https://app.test/staff/moderator-console"));

    expect(response.status).toBe(200);
  });

  it("allows an active staff profile on the mentor inbox", async () => {
    mocks.from.mockImplementation(() =>
      createQuery({ is_blocked: false, is_deactivated: false, consent_version: "v1.0", kind: "staff" }),
    );
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "staff-1", email: "faculty.s.cse@rajalakshmi.edu.in" } }, error: null,
    });

    const response = await middleware(new NextRequest("https://app.test/staff/mentor-inbox"));

    expect(response.status).toBe(200);
    expect(mocks.from).toHaveBeenCalledOnce();
  });

  it("sends profile-less owner and moderator route requests to onboarding", async () => {
    mocks.from.mockImplementation(() => createQuery(null));

    const ownerResponse = await middleware(new NextRequest("https://app.test/owner"));
    const moderatorResponse = await middleware(new NextRequest("https://app.test/staff/moderator-console"));

    expect(ownerResponse.headers.get("location")).toBe("https://app.test/onboarding");
    expect(moderatorResponse.headers.get("location")).toBe("https://app.test/onboarding");
  });

  it("requires staff kind even when a student has an owner or moderator role", async () => {
    mocks.from.mockImplementation((table: string) => table === "profiles"
      ? createQuery({ is_blocked: false, is_deactivated: false, consent_version: "v1.0", kind: "student" })
      : createQuery({ role: "owner" }));
    const ownerResponse = await middleware(new NextRequest("https://app.test/owner"));

    mocks.from.mockImplementation((table: string) => table === "profiles"
      ? createQuery({ is_blocked: false, is_deactivated: false, consent_version: "v1.0", kind: "student" })
      : createQuery({ role: "moderator" }));
    const moderatorResponse = await middleware(new NextRequest("https://app.test/staff/moderator-console"));

    expect(ownerResponse.headers.get("location")).toBe("https://app.test/");
    expect(moderatorResponse.headers.get("location")).toBe("https://app.test/");
  });

  it("allows an explicitly allowlisted demo staff moderator", async () => {
    const previousAppEnv = process.env.APP_ENV;
    const previousDemoEmails = process.env.DEMO_ALLOWED_EMAILS;
    const previousDemoStaffEmails = process.env.DEMO_STAFF_EMAILS;
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.APP_ENV = "staging";
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    process.env.DEMO_ALLOWED_EMAILS = "demo.faculty@gmail.com";
    process.env.DEMO_STAFF_EMAILS = "demo.faculty@gmail.com";
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "demo-faculty", email: "demo.faculty@gmail.com" } }, error: null,
    });
    mocks.from.mockImplementation((table: string) => table === "profiles"
      ? createQuery({ is_blocked: false, is_deactivated: false, consent_version: "v1.0", kind: "staff" })
      : createQuery({ role: "moderator" }));

    try {
      const response = await middleware(new NextRequest("https://app.test/staff/moderator-console"));
      expect(response.status).toBe(200);
    } finally {
      if (previousAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = previousAppEnv;
      if (previousDemoEmails === undefined) delete process.env.DEMO_ALLOWED_EMAILS;
      else process.env.DEMO_ALLOWED_EMAILS = previousDemoEmails;
      if (previousDemoStaffEmails === undefined) delete process.env.DEMO_STAFF_EMAILS;
      else process.env.DEMO_STAFF_EMAILS = previousDemoStaffEmails;
      if (previousNodeEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
      else (process.env as Record<string, string | undefined>).NODE_ENV = previousNodeEnv;
    }
  });

  it("rejects a student profile on a staff-email privileged route", async () => {
    mocks.from.mockImplementation(() =>
      createQuery({ is_blocked: false, is_deactivated: false, consent_version: "v1.0", kind: "student" }),
    );
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "student-1", email: "faculty.s.cse@rajalakshmi.edu.in" } }, error: null,
    });

    const response = await middleware(new NextRequest("https://app.test/staff/moderator-console"));

    expect(response.headers.get("location")).toBe("https://app.test/login?error=unauthorized_domain");
  });

  it("routes active non-restricted users away from /blocked", async () => {
    const response = await middleware(new NextRequest("https://app.test/blocked"));

    expect(response.headers.get("location")).toBe("https://app.test/requests");
  });

  it("requires authentication before a visitor can open /blocked", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: { name: "AuthSessionMissingError" } });

    const response = await middleware(new NextRequest("https://app.test/blocked"));

    expect(response.headers.get("location")).toBe("https://app.test/login");
  });

  it("allows a blocked account through to /blocked even while consent is pending", async () => {
    mocks.from.mockImplementation(() =>
      createQuery({ is_blocked: true, is_deactivated: false, consent_version: "pending", kind: "student" }),
    );

    const response = await middleware(new NextRequest("https://app.test/blocked"));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("preserves refreshed Supabase cookies on a blocked redirect", async () => {
    mocks.from.mockImplementation(() =>
      createQuery({ is_blocked: true, is_deactivated: false, consent_version: "pending", kind: "student" }),
    );
    mocks.createServerClient.mockImplementation((_url, _key, options) => {
      options.cookies.setAll([{ name: "sb-refreshed-token", value: "new-token", options: { path: "/", httpOnly: true } }]);
      return { auth: { getClaims: mocks.getClaims }, from: mocks.from };
    });

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.headers.get("location")).toBe("https://app.test/blocked?reason=blocked");
    expect(response.headers.get("set-cookie")).toContain("sb-refreshed-token=new-token");
  });

  it("redirects a student away from the staff-only mentor inbox", async () => {
    const response = await middleware(new NextRequest("https://app.test/staff/mentor-inbox"));

    expect(response.headers.get("location")).toBe("https://app.test/requests");
  });

  it("rejects a profile whose kind does not match the sign-in email kind", async () => {
    mocks.from.mockImplementation(() =>
      createQuery({ is_blocked: false, is_deactivated: false, consent_version: "v1.0", kind: "student" }),
    );
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "student-1", email: "faculty.s.cse@rajalakshmi.edu.in" } }, error: null,
    });

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.headers.get("location")).toBe("https://app.test/login?error=unauthorized_domain");
  });

  it("shows the blocked screen before rejecting an inconsistent account kind", async () => {
    mocks.from.mockImplementation(() =>
      createQuery({ is_blocked: true, is_deactivated: false, consent_version: "pending", kind: "student" }),
    );
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: "student-1", email: "faculty.s.cse@rajalakshmi.edu.in" } }, error: null,
    });

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.headers.get("location")).toBe("https://app.test/blocked?reason=blocked");
  });

  it("redirects blocked accounts to /blocked with the reason", async () => {
    mocks.from.mockImplementation(() =>
      createQuery({ is_blocked: true, is_deactivated: false, consent_version: "v1.0", kind: "student" }),
    );

    const response = await middleware(new NextRequest("https://app.test/requests"));

    expect(response.headers.get("location")).toBe("https://app.test/blocked?reason=blocked");
  });

  it("does not treat a public-path prefix as a public route", async () => {
    mocks.getClaims.mockResolvedValue({
      data: null,
      error: { name: "AuthSessionMissingError" },
    });

    const response = await middleware(new NextRequest("https://app.test/login-unsafe"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://app.test/login");
    expect(mocks.createServerClient).toHaveBeenCalledOnce();
  });
});

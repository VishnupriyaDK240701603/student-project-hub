import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: null as null | Record<string, unknown>,
  exchangeError: null as null | Error,
  signOut: vi.fn(),
  profile: null as null | Record<string, unknown>,
  createServerClient: vi.fn(),
  createAdminSupabaseClient: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [{ name: "sb-project-auth-token", value: "stale-session" }],
    set: vi.fn(),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createAdminSupabaseClient: mocks.createAdminSupabaseClient }));

import { GET } from "./route";

function makeAdminClient() {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockImplementation(async () => ({ data: mocks.profile, error: null })),
    upsert: vi.fn((row: Record<string, unknown>, options: unknown) => {
      mocks.profile = { ...row, is_blocked: false, is_deactivated: false };
      return Promise.resolve({ error: null, options });
    }),
    update: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
  };
  return {
    from: vi.fn(() => query),
    query,
  };
}

describe("OAuth callback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    process.env.APP_ENV = "staging";
    process.env.NEXT_PUBLIC_SITE_URL = "https://app.test";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
    delete process.env.DEMO_ALLOWED_EMAILS;
    mocks.user = {
      id: "auth-user-1",
      email: "student.a.24.cse@rajalakshmi.edu.in",
      email_confirmed_at: "2026-01-01T00:00:00Z",
      user_metadata: { full_name: "Student A" },
    };
    mocks.exchangeError = null;
    mocks.profile = { id: "auth-user-1", is_blocked: false, is_deactivated: false, consent_version: "v1.0" };
    mocks.signOut.mockResolvedValue({ error: null });
    mocks.createServerClient.mockImplementation((_url: string, _key: string, options: { cookies: { setAll: (values: unknown[]) => void } }) => ({
      auth: {
        exchangeCodeForSession: vi.fn(async () => {
          options.cookies.setAll([
            { name: "sb-project-auth-token", value: "fresh-session", options: { path: "/", httpOnly: true } },
          ]);
          return { data: { user: mocks.user }, error: mocks.exchangeError };
        }),
        signOut: mocks.signOut,
      },
    }));
    mocks.createAdminSupabaseClient.mockReturnValue(makeAdminClient());
  });

  it("exchanges a valid college OAuth code and redirects to the app", async () => {
    const response = await GET(new Request("https://app.test/auth/callback?code=valid-code&next=%2Frequests"));
    expect(response.headers.get("location")).toBe("https://app.test/requests");
    expect(mocks.createServerClient).toHaveBeenCalledOnce();
  });

  it("rejects an unverified email and clears the session", async () => {
    mocks.user = { ...mocks.user, email_confirmed_at: null };
    const response = await GET(new Request("https://app.test/auth/callback?code=valid-code"));
    expect(response.headers.get("location")).toContain("/login?error=email_unverified");
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });

  it("rejects a non-college account even if a user has an application role", async () => {
    mocks.user = { ...mocks.user, email: "user@gmail.com" };
    const response = await GET(new Request("https://app.test/auth/callback?code=valid-code"));
    expect(response.headers.get("location")).toContain("/login?error=unauthorized_domain");
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(response.headers.get("set-cookie")).toContain("sb-project-auth-token");
    expect(response.headers.get("set-cookie")).toMatch(/Max-Age=0|Expires=/i);
  });

  it("clears exchanged cookies even when Auth signOut throws", async () => {
    mocks.user = { ...mocks.user, email: "user@gmail.com" };
    mocks.signOut.mockRejectedValue(new Error("Auth endpoint unavailable"));

    const response = await GET(new Request("https://app.test/auth/callback?code=valid-code"));

    expect(response.headers.get("location")).toContain("/login?error=unauthorized_domain");
    expect(response.headers.get("set-cookie")).toContain("sb-project-auth-token");
    expect(response.headers.get("set-cookie")).toMatch(/Max-Age=0|Expires=/i);
  });

  it("accepts exact demo allowlist addresses only in non-production", async () => {
    process.env.DEMO_ALLOWED_EMAILS = "demo.user@gmail.com";
    mocks.user = { ...mocks.user, email: "demo.user@gmail.com" };
    mocks.profile = null;
    const response = await GET(new Request("https://app.test/auth/callback?code=valid-code"));
    expect(response.headers.get("location")).toBe("https://app.test/onboarding");

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    const rejected = await GET(new Request("https://app.test/auth/callback?code=valid-code"));
    expect(rejected.headers.get("location")).toContain("/login?error=unauthorized_domain");
  });

  it.each([
    { status: "blocked", is_blocked: true, is_deactivated: false },
    { status: "deactivated", is_blocked: false, is_deactivated: true },
  ])("redirects a $status account with its restricted status", async ({ status, is_blocked, is_deactivated }) => {
    mocks.profile = {
      id: "auth-user-1",
      is_blocked,
      is_deactivated,
      consent_version: "v1.0",
    };

    const response = await GET(new Request("https://app.test/auth/callback?code=valid-code"));

    expect(response.headers.get("location")).toBe(`https://app.test/blocked?reason=${status}`);
  });

  it("creates a race-safe profile and falls back from one-character names", async () => {
    mocks.profile = null;
    mocks.user = {
      ...mocks.user,
      email: "a@rajalakshmi.edu.in",
      user_metadata: { full_name: "🙂" },
    };
    const client = makeAdminClient();
    mocks.createAdminSupabaseClient.mockReturnValue(client);

    const response = await GET(new Request("https://app.test/auth/callback?code=valid-code"));

    expect(response.headers.get("location")).toBe("https://app.test/onboarding");
    const insert = client.query.upsert.mock.calls[0];
    expect(insert[0].display_name).toBe("Staff User");
    expect(insert[1]).toEqual({ onConflict: "id", ignoreDuplicates: true });
  });

  it("rejects an external redirect destination", async () => {
    const response = await GET(new Request("https://app.test/auth/callback?code=valid-code&next=https%3A%2F%2Fevil.test"));
    expect(response.headers.get("location")).toBe("https://app.test/");
  });

  it("does not keep an authenticated session when profile setup is unavailable", async () => {
    mocks.createAdminSupabaseClient.mockReturnValue(null);
    const response = await GET(new Request("https://app.test/auth/callback?code=valid-code"));
    expect(response.headers.get("location")).toContain("/login?error=service_unavailable");
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });
});

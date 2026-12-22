import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabaseClient: vi.fn(),
  createAdminSupabaseClient: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: mocks.createServerSupabaseClient,
  createAdminSupabaseClient: mocks.createAdminSupabaseClient,
}));

import { completeOnboardingAction } from "./onboarding";

describe("completeOnboardingAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("checks authentication before validating an invalid payload", async () => {
    const getUser = vi.fn().mockResolvedValue({
      data: { user: null },
      error: { message: "missing session" },
    });
    mocks.createServerSupabaseClient.mockResolvedValue({ auth: { getUser } });

    const result = await completeOnboardingAction({
      displayName: "x",
      gender: "female",
      consentAccepted: false,
      consentVersion: "old",
    });

    expect(result).toEqual({
      success: false,
      error: "Your verified sign-in session has expired. Please sign in again.",
    });
    expect(getUser).toHaveBeenCalledOnce();
    expect(mocks.createAdminSupabaseClient).not.toHaveBeenCalled();
  });

  it("rejects a name that is too short after server-side sanitization", async () => {
    mocks.createServerSupabaseClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: {
            user: {
              id: "user-1",
              email: "student.a.24.cse@rajalakshmi.edu.in",
              email_confirmed_at: "2026-01-01T00:00:00Z",
            },
          },
          error: null,
        }),
      },
    });

    const result = await completeOnboardingAction({
      displayName: "\u0002x",
      gender: "female",
      consentAccepted: true,
      consentVersion: "v1.0",
    });

    expect(result).toEqual({
      success: false,
      error: "Display name must be between 2 and 100 characters.",
    });
    expect(mocks.createAdminSupabaseClient).not.toHaveBeenCalled();
  });
});

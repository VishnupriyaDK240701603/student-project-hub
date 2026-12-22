import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createAuthenticatedSupabaseClient: vi.fn() }));
vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));

import { updateOwnProfileAction } from "./profile";

function makeProfileClient(current: { display_name: string; gender: string }, updated = true) {
  const currentQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: current, error: null }),
  };
  const updateQuery = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: updated ? { id: "user-1" } : null, error: null }),
  };
  const supabase = {
    from: vi.fn().mockReturnValueOnce(currentQuery).mockReturnValueOnce(updateQuery),
  };
  return { supabase, currentQuery, updateQuery };
}

describe("updateOwnProfileAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the auth/account error before validating an unauthenticated payload", async () => {
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({ supabase: {}, user: null });

    const result = await updateOwnProfileAction({ displayName: "x", gender: "unknown" as never });

    expect(result).toEqual({ success: false, error: "Your session or account status could not be verified. Sign in again." });
  });

  it("rejects an invalid gender for an authenticated active user", async () => {
    const { supabase } = makeProfileClient({ display_name: "A Student", gender: "female" });
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({ supabase, user: { id: "user-1" } });

    const result = await updateOwnProfileAction({ displayName: "A Student", gender: "invalid" as never });

    expect(result).toMatchObject({ success: false, error: "Enter valid profile details." });
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("rejects a one-character display name", async () => {
    const { supabase } = makeProfileClient({ display_name: "A Student", gender: "female" });
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({ supabase, user: { id: "user-1" } });

    const result = await updateOwnProfileAction({ displayName: "x", gender: "female" });

    expect(result).toMatchObject({ success: false, error: "Display name must be between 2 and 100 characters." });
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("updates only the permitted fields after validation", async () => {
    const { supabase, updateQuery } = makeProfileClient({ display_name: "Old Name", gender: "female" });
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({ supabase, user: { id: "user-1" } });

    const result = await updateOwnProfileAction({ displayName: "  New   Name  ", gender: "other" });

    expect(result).toEqual({ success: true, displayName: "New Name", gender: "other" });
    expect(updateQuery.update).toHaveBeenCalledWith(expect.objectContaining({ display_name: "New Name", gender: "other" }));
    const payload = updateQuery.update.mock.calls[0][0];
    expect(Object.keys(payload).sort()).toEqual(["display_name", "gender", "updated_at"]);
  });

  it("short-circuits an unchanged profile without issuing an update", async () => {
    const { supabase, updateQuery } = makeProfileClient({ display_name: "A Student", gender: "female" });
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({ supabase, user: { id: "user-1" } });

    const result = await updateOwnProfileAction({ displayName: "A Student", gender: "female" });

    expect(result).toEqual({ success: true, displayName: "A Student", gender: "female" });
    expect(supabase.from).toHaveBeenCalledOnce();
    expect(updateQuery.update).not.toHaveBeenCalled();
  });

  it.each(["blocked", "deactivated"])("rejects an account blocked by the shared auth gate (%s)", async () => {
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({ supabase: {}, user: null });

    const result = await updateOwnProfileAction({ displayName: "A Student", gender: "female" });

    expect(result.success).toBe(false);
    expect(mocks.createAuthenticatedSupabaseClient).toHaveBeenCalledOnce();
  });
});

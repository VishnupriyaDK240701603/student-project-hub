import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createAdminSupabaseClient: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({
  createAdminSupabaseClient: mocks.createAdminSupabaseClient,
}));

import { runInviteExpirationJob } from "./invite-expiration";

describe("runInviteExpirationJob", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses the service-role RPC and returns its expired count", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 3, error: null });
    mocks.createAdminSupabaseClient.mockReturnValue({ rpc });

    await expect(runInviteExpirationJob()).resolves.toEqual({ expiredCount: 3 });
    expect(rpc).toHaveBeenCalledWith("expire_pending_application_invites");
  });

  it("surfaces missing credentials and database failures", async () => {
    mocks.createAdminSupabaseClient.mockReturnValue(null);
    await expect(runInviteExpirationJob()).rejects.toThrow("service-role credentials");

    mocks.createAdminSupabaseClient.mockReturnValue({
      rpc: vi.fn().mockResolvedValue({ data: null, error: { message: "database unavailable" } }),
    });
    await expect(runInviteExpirationJob()).rejects.toThrow("database unavailable");
  });
});

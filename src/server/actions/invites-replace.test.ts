import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createAuthenticatedSupabaseClient: vi.fn() }));

vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));

import { replaceMemberAction } from "./invites";

describe("replaceMemberAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses the atomic database operation to revoke membership and replace the accepted application", async () => {
    const supabase = {
      rpc: vi.fn().mockResolvedValue({ data: { success: true }, error: null }),
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(
      replaceMemberAction("request-1", "application-1", "No longer participating"),
    ).resolves.toMatchObject({
      success: true,
      data: { replaced: true },
    });
    expect(supabase.rpc).toHaveBeenCalledWith("replace_team_member", {
      p_request_id: "request-1",
      p_application_id: "application-1",
      p_reason: "No longer participating",
    });
  });

  it("does not claim success when the database rejects replacement", async () => {
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { success: false, error: "Only accepted members can be replaced." },
        error: null,
      }),
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(
      replaceMemberAction("request-1", "application-1", "No longer participating"),
    ).resolves.toMatchObject({
      success: false,
      error: "Only accepted members can be replaced.",
    });
  });
});

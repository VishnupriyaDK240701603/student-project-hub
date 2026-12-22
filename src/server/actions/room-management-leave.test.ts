import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createAuthenticatedSupabaseClient: vi.fn(),
  createAdminSupabaseClient: vi.fn(),
}));

vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));

vi.mock("@/lib/supabase/server", () => ({
  createAdminSupabaseClient: mocks.createAdminSupabaseClient,
}));

import { leaveRoomAction } from "./room-management";

describe("leaveRoomAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("relies on the atomic RPC to prevent the lead from leaving the room", async () => {
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: {
          success: false,
          error: "The project lead cannot leave this room. Delete the room if no active student members remain.",
        },
        error: null,
      }),
      from: vi.fn(),
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(leaveRoomAction("room-1")).resolves.toMatchObject({
      success: false,
      error: "The project lead cannot leave this room. Delete the room if no active student members remain.",
    });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(mocks.createAdminSupabaseClient).not.toHaveBeenCalled();
  });

  it("does not fall back to a non-atomic membership update when the RPC fails", async () => {
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: { message: "database unavailable" },
      }),
      from: vi.fn(),
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "member-1" },
    });

    await expect(leaveRoomAction("room-1")).resolves.toMatchObject({
      success: false,
      error: "database unavailable",
    });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(mocks.createAdminSupabaseClient).not.toHaveBeenCalled();
  });
});

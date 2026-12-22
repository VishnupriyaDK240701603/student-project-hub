import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createAuthenticatedSupabaseClient: vi.fn() }));

vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));

import { getRoomDetailsAction } from "./rooms";

function createQuery() {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(),
    single: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  return query;
}

describe("getRoomDetailsAction access control", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not load room details for users without active membership", async () => {
    const membershipQuery = createQuery();
    membershipQuery.maybeSingle.mockResolvedValue({ data: null, error: null });
    const from = vi.fn(() => membershipQuery);
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase: { from },
      user: { id: "user-1" },
    });

    await expect(getRoomDetailsAction("room-1")).resolves.toMatchObject({
      success: false,
      error: "Room not found or access denied.",
    });
    expect(from).toHaveBeenCalledTimes(1);
    expect(membershipQuery.eq).toHaveBeenCalledWith("status", "active");
  });

  it("returns only active member rows after verifying the caller's membership", async () => {
    const membershipQuery = createQuery();
    membershipQuery.maybeSingle.mockResolvedValue({ data: { id: "membership-1" }, error: null });
    const roomQuery = createQuery();
    roomQuery.single.mockResolvedValue({
      data: {
        id: "room-1",
        request_id: "request-1",
        initial_request_id: "request-1",
        room_members: [{ user_id: "user-1", status: "active" }],
        team_requests: { id: "request-1" },
      },
      error: null,
    });
    const from = vi.fn((table: string) => {
      if (table === "room_members") return membershipQuery;
      if (table === "rooms") return roomQuery;
      throw new Error(`Unexpected table ${table}`);
    });
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase: { from },
      user: { id: "user-1" },
    });

    const result = await getRoomDetailsAction("room-1");

    expect(result.success).toBe(true);
    expect(roomQuery.eq).toHaveBeenCalledWith("room_members.status", "active");
    expect(result.data?.room_members).toEqual([{ user_id: "user-1", status: "active" }]);
  });
});

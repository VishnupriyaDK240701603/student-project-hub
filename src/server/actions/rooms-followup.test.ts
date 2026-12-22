import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createAuthenticatedSupabaseClient: vi.fn() }));

vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));

import { createFollowUpRequestAction } from "./rooms";

describe("createFollowUpRequestAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("validates and sanitizes input while leaving unspecified eligibility filters unchanged", async () => {
    const request = { id: "request-1", status: "open", filter_years: [2024] };
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { success: true, request },
        error: null,
      }),
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    const result = await createFollowUpRequestAction({
      roomId: "room-1",
      roleNeeded: "  Cloud   Engineer ",
      extraHeadcount: 1,
      description: "  Expand   the project team  ",
      tags: [" React ", "React"],
      resumeRequired: true,
    });

    expect(result).toMatchObject({ success: true, data: { request } });
    expect(supabase.rpc).toHaveBeenCalledWith("reopen_follow_up_request", {
      p_room_id: "room-1",
      p_role_needed: "Cloud Engineer",
      p_description: "Expand the project team",
      p_extra_headcount: 1,
      p_tags: ["React"],
      p_filter_years: null,
      p_filter_departments: null,
      p_filter_genders: null,
      p_resume_required: true,
    });
  });

  it("rejects malformed tag arrays before calling the database", async () => {
    const supabase = { rpc: vi.fn() };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    const result = await createFollowUpRequestAction({
      roomId: "room-1",
      roleNeeded: "Cloud Engineer",
      extraHeadcount: 1,
      description: "Expand the project team",
      tags: "not-an-array" as unknown as string[],
    });

    expect(result.success).toBe(false);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});

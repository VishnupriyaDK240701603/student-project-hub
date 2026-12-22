import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createAuthenticatedSupabaseClient: vi.fn() }));

vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));
vi.mock("@/lib/supabase/server", () => ({ createAdminSupabaseClient: vi.fn() }));
vi.mock("@/server/notifications/selection-pipeline", () => ({ sendSelectionNotificationPipeline: vi.fn() }));
vi.mock("@/lib/notifications/trusted-write", () => ({ insertTrustedNotification: vi.fn() }));

import { raiseHeadcountAction } from "./invites";

describe("raiseHeadcountAction", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects non-integer and over-limit headcounts before reading the request", async () => {
    const supabase = { from: vi.fn(), rpc: vi.fn() };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(raiseHeadcountAction("request-1", 10.5)).resolves.toMatchObject({
      success: false,
      error: "Headcount must be a whole number between 1 and 10.",
    });
    await expect(raiseHeadcountAction("request-1", 11)).resolves.toMatchObject({
      success: false,
      error: "Headcount must be a whole number between 1 and 10.",
    });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("uses the atomic database RPC and does not report success on an RPC failure", async () => {
    const requestQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: { id: "request-1", lead_id: "lead-1", headcount: 9, status: "full" },
        error: null,
      }),
    };
    const auditQuery = { insert: vi.fn().mockResolvedValue({ error: null }) };
    const supabase = {
      from: vi.fn((table: string) => table === "team_requests" ? requestQuery : auditQuery),
      rpc: vi.fn().mockResolvedValue({ error: null }),
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(raiseHeadcountAction("request-1", 10)).resolves.toMatchObject({
      success: true,
      data: { newHeadcount: 10 },
    });
    expect(supabase.rpc).toHaveBeenCalledWith("raise_headcount", {
      p_request_id: "request-1",
      p_new_headcount: 10,
    });
    expect(auditQuery.insert).toHaveBeenCalledOnce();

    supabase.rpc.mockResolvedValueOnce({ error: { message: "database rejected update" } });
    await expect(raiseHeadcountAction("request-1", 10)).resolves.toMatchObject({
      success: false,
      error: "Could not raise headcount. Check the request limit and try again.",
    });
  });
});

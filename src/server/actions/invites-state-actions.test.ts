import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createAuthenticatedSupabaseClient: vi.fn(),
  sendSelectionNotificationPipeline: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));
vi.mock("@/server/notifications/selection-pipeline", () => ({
  sendSelectionNotificationPipeline: mocks.sendSelectionNotificationPipeline,
}));
vi.mock("@/lib/logger", () => ({
  Logger: { error: mocks.loggerError },
}));

import {
  acceptInviteAction,
  declineInviteAction,
  rejectApplicant,
  revokeSelectedInviteAction,
  selectApplicant,
  waitlistApplicant,
} from "./invites";

describe("application invite state actions", () => {
  let supabase: { rpc: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    supabase = { rpc: vi.fn().mockResolvedValue({ data: { success: true }, error: null }) };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });
    mocks.sendSelectionNotificationPipeline.mockResolvedValue({ success: true });
  });

  it("uses the atomic selection RPC and keeps a committed selection successful if email/push dispatch fails", async () => {
    supabase.rpc.mockResolvedValueOnce({
      data: {
        success: true,
        applicant_id: "applicant-1",
        request_id: "request-1",
        project_title: "Project",
        role_needed: "Designer",
        expires_at: "2026-12-23T14:42:00.000Z",
      },
      error: null,
    });
    mocks.sendSelectionNotificationPipeline.mockRejectedValueOnce(new Error("mail provider unavailable"));

    await expect(selectApplicant("application-1", 24)).resolves.toMatchObject({
      success: true,
      data: { applicationId: "application-1", expires_at: "2026-12-23T14:42:00.000Z" },
    });
    expect(supabase.rpc).toHaveBeenCalledWith("select_application_invite", {
      p_application_id: "application-1",
      p_expiry_hours: 24,
    });
    expect(mocks.loggerError).toHaveBeenCalledOnce();
  });

  it("does not attempt a selection when expiry input is invalid", async () => {
    await expect(selectApplicant("application-1", 0)).resolves.toMatchObject({ success: false });
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["reject", rejectApplicant, "transition_lead_application", { p_application_id: "application-1", p_transition: "reject" }],
    ["waitlist", waitlistApplicant, "transition_lead_application", { p_application_id: "application-1", p_transition: "waitlist" }],
    ["revoke", revokeSelectedInviteAction, "revoke_application_invite", { p_application_id: "application-1" }],
  ] as const)("delegates %s to its guarded RPC", async (_name, action, rpcName, args) => {
    await expect(action("application-1")).resolves.toMatchObject({ success: true });
    expect(supabase.rpc).toHaveBeenCalledWith(rpcName, args);
  });

  it("leaves acceptance and decline decisions to their atomic RPCs", async () => {
    await expect(acceptInviteAction("application-1")).resolves.toMatchObject({ success: true });
    expect(supabase.rpc).toHaveBeenCalledWith("accept_invite", { p_application_id: "application-1" });

    await expect(declineInviteAction("application-2")).resolves.toMatchObject({ success: true });
    expect(supabase.rpc).toHaveBeenLastCalledWith("decline_invite", { p_application_id: "application-2" });
  });
});

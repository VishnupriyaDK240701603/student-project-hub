import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ runInviteExpirationJob: vi.fn() }));

vi.mock("@/lib/lifecycle/invite-expiration", () => ({
  runInviteExpirationJob: mocks.runInviteExpirationJob,
}));

import { GET } from "./route";

describe("invite expiration cron route", () => {
  beforeEach(() => {
    mocks.runInviteExpirationJob.mockClear();
    mocks.runInviteExpirationJob.mockResolvedValue({ expiredCount: 0 });
    vi.stubEnv("CRON_SECRET", "test-cron-secret");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("rejects requests without the cron bearer secret", async () => {
    const response = await GET(new Request("https://example.test/api/cron/invite-expiration"));
    expect(response.status).toBe(401);
    expect(mocks.runInviteExpirationJob).not.toHaveBeenCalled();
  });

  it("runs expiration only after validating the cron bearer secret", async () => {
    const response = await GET(new Request("https://example.test/api/cron/invite-expiration", {
      headers: { authorization: "Bearer test-cron-secret" },
    }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, expiredCount: 0 });
    expect(mocks.runInviteExpirationJob).toHaveBeenCalledOnce();
  });

  it("fails closed when the cron secret is missing", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const response = await GET(new Request("https://example.test/api/cron/invite-expiration"));
    expect(response.status).toBe(503);
    expect(mocks.runInviteExpirationJob).not.toHaveBeenCalled();
  });

  it("reports job failures as server errors", async () => {
    mocks.runInviteExpirationJob.mockRejectedValue(new Error("database unavailable"));
    const response = await GET(new Request("https://example.test/api/cron/invite-expiration", {
      headers: { authorization: "Bearer test-cron-secret" },
    }));
    expect(response.status).toBe(500);
  });
});

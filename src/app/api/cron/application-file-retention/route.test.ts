import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ runApplicationFileRetentionJob: vi.fn() }));

vi.mock("@/lib/lifecycle/file-retention", () => ({
  runApplicationFileRetentionJob: mocks.runApplicationFileRetentionJob,
}));

import { GET } from "./route";

describe("application file retention cron route", () => {
  beforeEach(() => {
    mocks.runApplicationFileRetentionJob.mockClear();
    vi.stubEnv("CRON_SECRET", "test-cron-secret");
    mocks.runApplicationFileRetentionJob.mockResolvedValue({ deletedCount: 0, deletedIds: [] });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("rejects requests without the cron bearer secret", async () => {
    const response = await GET(new Request("https://example.test/api/cron/application-file-retention"));
    expect(response.status).toBe(401);
    expect(mocks.runApplicationFileRetentionJob).not.toHaveBeenCalled();
  });

  it("runs retention only after validating the cron bearer secret", async () => {
    const response = await GET(new Request("https://example.test/api/cron/application-file-retention", {
      headers: { authorization: "Bearer test-cron-secret" },
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      deletedCount: 0,
      deletedIds: [],
    });
    expect(mocks.runApplicationFileRetentionJob).toHaveBeenCalledOnce();
  });

  it("fails closed when the cron secret is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const response = await GET(new Request("https://example.test/api/cron/application-file-retention"));
    expect(response.status).toBe(503);
    expect(mocks.runApplicationFileRetentionJob).not.toHaveBeenCalled();
  });
});

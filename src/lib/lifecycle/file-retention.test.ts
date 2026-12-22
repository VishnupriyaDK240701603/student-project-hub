import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createAdminSupabaseClient: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({
  createAdminSupabaseClient: mocks.createAdminSupabaseClient,
}));

import { runApplicationFileRetentionJob } from "./file-retention";

function createQuery(data: unknown, error: { message: string } | null = null) {
  const query = {
    select: vi.fn(),
    not: vi.fn(),
    lte: vi.fn(),
    limit: vi.fn(),
    delete: vi.fn(),
    in: vi.fn(),
    then: (resolve: (value: { data: unknown; error: { message: string } | null }) => unknown) =>
      Promise.resolve({ data, error }).then(resolve),
  };
  for (const method of ["select", "not", "lte", "limit", "delete", "in"] as const) {
    query[method].mockReturnValue(query);
  }
  return query;
}

describe("runApplicationFileRetentionJob", () => {
  beforeEach(() => vi.clearAllMocks());

  it("removes expired objects from their bucket before deleting metadata and auditing", async () => {
    const expiredFiles = [
      { id: "file-1", storage_path: "applications/app-1/primary.pdf" },
      { id: "file-2", storage_path: "applications/app-2/legacy.pdf" },
    ];
    const fetchQuery = createQuery(expiredFiles);
    const deleteQuery = createQuery(null);
    const auditInsert = vi.fn().mockResolvedValue({ error: null });
    const primaryRemove = vi.fn().mockResolvedValue({
      data: [{ name: expiredFiles[0].storage_path }],
      error: null,
    });
    const legacyRemove = vi.fn().mockResolvedValue({ data: [], error: null });
    let applicationFileQueryCount = 0;
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "application_files") {
          return [fetchQuery, deleteQuery][applicationFileQueryCount++];
        }
        if (table === "audit_log") return { insert: auditInsert };
        throw new Error(`Unexpected table ${table}`);
      }),
      storage: {
        from: vi.fn((bucket: string) => ({
          remove: bucket === "application-files" ? primaryRemove : legacyRemove,
        })),
      },
    };
    mocks.createAdminSupabaseClient.mockReturnValue(supabase);

    const result = await runApplicationFileRetentionJob(new Date("2026-12-22T02:00:00.000Z"));

    expect(result).toEqual({ deletedCount: 2, deletedIds: ["file-1", "file-2"] });
    expect(fetchQuery.not).toHaveBeenCalledWith("delete_after", "is", null);
    expect(deleteQuery.in).toHaveBeenCalledWith("id", ["file-1", "file-2"]);
    expect(primaryRemove).toHaveBeenCalledWith([
      "applications/app-1/primary.pdf",
      "applications/app-2/legacy.pdf",
    ]);
    expect(legacyRemove).toHaveBeenCalledWith([
      "applications/app-1/primary.pdf",
      "applications/app-2/legacy.pdf",
    ]);
    expect(auditInsert).toHaveBeenCalledWith(expect.objectContaining({
      action: "application_files.retention_cleanup",
      metadata: expect.objectContaining({ file_ids: ["file-1", "file-2"] }),
    }));
  });

  it("surfaces fetch errors instead of reporting a successful no-op", async () => {
    const fetchQuery = createQuery(null, { message: "database unavailable" });
    const supabase = {
      from: vi.fn(() => fetchQuery),
      storage: { from: vi.fn() },
    };
    mocks.createAdminSupabaseClient.mockReturnValue(supabase);

    await expect(runApplicationFileRetentionJob()).rejects.toThrow(
      "Failed to fetch expired application files: database unavailable",
    );
  });

  it("does not delete database rows when object removal fails", async () => {
    const fetchQuery = createQuery([{ id: "file-1", storage_path: "legacy.pdf" }]);
    const deleteQuery = createQuery(null);
    let applicationFileQueryCount = 0;
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "application_files") {
          return [fetchQuery, deleteQuery][applicationFileQueryCount++];
        }
        throw new Error(`Unexpected table ${table}`);
      }),
      storage: {
        from: vi.fn(() => ({
          remove: vi.fn().mockResolvedValue({ data: null, error: { message: "storage unavailable" } }),
        })),
      },
    };
    mocks.createAdminSupabaseClient.mockReturnValue(supabase);

    await expect(runApplicationFileRetentionJob()).rejects.toThrow(
      "Failed to remove expired application files from application-files: storage unavailable",
    );
    expect(deleteQuery.delete).not.toHaveBeenCalled();
  });
});

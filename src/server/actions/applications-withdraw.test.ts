import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createAuthenticatedSupabaseClient: vi.fn() }));

vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));

import {
  deleteOwnApplicationFilesAction,
  withdrawApplication,
} from "./applications";

function createQuery(data: unknown, error: { message: string } | null = null) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    delete: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error }),
    then: (resolve: (value: { data: unknown; error: { message: string } | null }) => unknown) =>
      Promise.resolve({ data, error }).then(resolve),
  };
  for (const method of ["select", "eq", "delete"] as const) {
    query[method].mockReturnValue(query);
  }
  return query;
}

describe("application withdrawal and file deletion", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects accepted-member withdrawal before touching files or team state", async () => {
    const applicationQuery = createQuery({
      id: "application-1",
      applicant_id: "student-1",
      status: "accepted",
    });
    const storageRemove = vi.fn();
    const supabase = {
      from: vi.fn(() => applicationQuery),
      storage: { from: vi.fn(() => ({ remove: storageRemove })) },
      rpc: vi.fn(),
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "student-1" },
    });

    const result = await withdrawApplication("application-1");

    expect(result).toMatchObject({ success: false, error: expect.stringContaining("Accepted members must leave") });
    expect(storageRemove).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("deletes an applicant's own files without changing an accepted application", async () => {
    const applicationQuery = createQuery({
      id: "application-1",
      applicant_id: "student-1",
      status: "accepted",
    });
    const fileQuery = createQuery([{ storage_path: "applications/application-1/resume.pdf" }]);
    const fileDeleteQuery = createQuery(null);
    let applicationFileQueryCount = 0;
    const storageRemove = vi.fn().mockResolvedValue({
      data: [{ name: "applications/application-1/resume.pdf" }],
      error: null,
    });
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "applications") return applicationQuery;
        if (table === "application_files") {
          return [fileQuery, fileDeleteQuery][applicationFileQueryCount++];
        }
        throw new Error(`Unexpected table ${table}`);
      }),
      storage: { from: vi.fn(() => ({ remove: storageRemove })) },
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "student-1" },
    });

    await expect(deleteOwnApplicationFilesAction("application-1")).resolves.toEqual({
      success: true,
      data: { deleted: true },
    });
    expect(storageRemove).toHaveBeenCalledWith(["applications/application-1/resume.pdf"]);
    expect(fileDeleteQuery.delete).toHaveBeenCalledOnce();
  });
});

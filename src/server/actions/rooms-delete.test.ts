import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createAuthenticatedSupabaseClient: vi.fn() }));

vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));

import { deleteProjectRoomAction, deleteTeamRequestAction } from "./rooms";

function createQuery(data: unknown, error: unknown = null) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    neq: vi.fn(),
    delete: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error }),
    single: vi.fn().mockResolvedValue({ data, error }),
    then: (resolve: (value: { data: unknown; error: unknown }) => unknown) =>
      Promise.resolve({ data, error }).then(resolve),
  };
  for (const method of ["select", "eq", "in", "neq", "delete"] as const) {
    query[method].mockReturnValue(query);
  }
  return query;
}

describe("deleteTeamRequestAction storage safety", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps database records when private file removal fails", async () => {
    const requestQuery = createQuery({ id: "request-1", lead_id: "lead-1", title: "Project Alpha" });
    const roomQuery = createQuery(null);
    const applicationsQuery = createQuery([{ id: "application-1" }]);
    const filesQuery = createQuery([{ storage_path: "application-1/resume.pdf" }]);
    const storageRemove = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "storage service unavailable" },
    });
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "team_requests") return requestQuery;
        if (table === "rooms") return roomQuery;
        if (table === "applications") return applicationsQuery;
        if (table === "application_files") return filesQuery;
        throw new Error(`Unexpected table ${table}`);
      }),
      storage: { from: vi.fn(() => ({ remove: storageRemove })) },
      rpc: vi.fn(),
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(deleteTeamRequestAction("request-1", "Project Alpha")).resolves.toMatchObject({
      success: false,
      error: "Could not remove stored application files: storage service unavailable",
    });
    expect(storageRemove).toHaveBeenCalledWith(["application-1/resume.pdf"]);
    expect(requestQuery.delete).not.toHaveBeenCalled();
    expect(roomQuery.delete).not.toHaveBeenCalled();
  });

  it("does not delete a room when deleting a follow-up request", async () => {
    const requestQuery = createQuery({ id: "follow-up-1", lead_id: "lead-1", title: "Project Alpha" });
    const roomQuery = createQuery(null);
    const applicationsQuery = createQuery([]);
    const rpc = vi.fn().mockResolvedValue({ data: { success: true }, error: null });
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "team_requests") return requestQuery;
        if (table === "rooms") return roomQuery;
        if (table === "applications") return applicationsQuery;
        throw new Error(`Unexpected table ${table}`);
      }),
      storage: { from: vi.fn(() => ({ remove: vi.fn() })) },
      rpc,
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(deleteTeamRequestAction("follow-up-1", "Project Alpha")).resolves.toMatchObject({
      success: true,
      data: { deleted: true },
    });
    expect(roomQuery.delete).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("delete_team_request", {
      p_request_id: "follow-up-1",
      p_confirmation: "Project Alpha",
    });
  });

  it("requires deleting the project room separately before deleting its original request", async () => {
    const requestQuery = createQuery({ id: "request-1", lead_id: "lead-1", title: "Project Alpha" });
    const roomQuery = createQuery({ id: "room-1" });
    const rpc = vi.fn();
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "team_requests") return requestQuery;
        if (table === "rooms") return roomQuery;
        throw new Error(`Unexpected table ${table}`);
      }),
      storage: { from: vi.fn() },
      rpc,
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(deleteTeamRequestAction("request-1", "Project Alpha")).resolves.toMatchObject({
      success: false,
      error: "Delete the project room first. This keeps its collaboration data from being removed with the request.",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects request deletion unless the request title is confirmed", async () => {
    const requestQuery = createQuery({ id: "request-1", lead_id: "lead-1", title: "Project Alpha" });
    const rpc = vi.fn();
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "team_requests") return requestQuery;
        throw new Error(`Unexpected table ${table}`);
      }),
      rpc,
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(deleteTeamRequestAction("request-1", "wrong title")).resolves.toMatchObject({
      success: false,
      error: "Type the team request title to confirm deletion.",
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("deleteProjectRoomAction lifecycle safety", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not remove room files while linked follow-up requests remain", async () => {
    const roomQuery = createQuery({
      id: "room-1",
      lead_id: "lead-1",
      request_id: "request-1",
    });
    const requestDetailsQuery = createQuery({ id: "request-1", title: "Project Alpha" });
    const followUpsQuery = createQuery([{ id: "follow-up-1" }]);
    const storageRemove = vi.fn();
    const rpc = vi.fn();
    const teamRequestQueries = [requestDetailsQuery, followUpsQuery];
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "rooms") return roomQuery;
        if (table === "team_requests") return teamRequestQueries.shift();
        throw new Error(`Unexpected table ${table}`);
      }),
      storage: { from: vi.fn(() => ({ remove: storageRemove })) },
      rpc,
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(deleteProjectRoomAction("room-1", "Project Alpha")).resolves.toMatchObject({
      success: false,
      error: "Delete linked follow-up requests before deleting this project room.",
    });
    expect(storageRemove).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("removes stored files before invoking the atomic room lifecycle RPC", async () => {
    const roomQuery = createQuery({
      id: "room-1",
      lead_id: "lead-1",
      request_id: "request-1",
    });
    const requestDetailsQuery = createQuery({ id: "request-1", title: "Project Alpha" });
    const followUpsQuery = createQuery([]);
    const roomFilesQuery = createQuery([{ storage_path: "room-1/file.pdf" }]);
    const tasksQuery = createQuery([]);
    const storageRemove = vi.fn().mockResolvedValue({ data: [], error: null });
    const rpc = vi.fn().mockResolvedValue({ data: { success: true }, error: null });
    const teamRequestQueries = [requestDetailsQuery, followUpsQuery];
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "rooms") return roomQuery;
        if (table === "team_requests") return teamRequestQueries.shift();
        if (table === "room_files") return roomFilesQuery;
        if (table === "tasks") return tasksQuery;
        throw new Error(`Unexpected table ${table}`);
      }),
      storage: { from: vi.fn(() => ({ remove: storageRemove })) },
      rpc,
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "lead-1" },
    });

    await expect(deleteProjectRoomAction("room-1", "Project Alpha")).resolves.toMatchObject({
      success: true,
      data: { deleted: true },
    });
    expect(storageRemove).toHaveBeenCalledWith(["room-1/file.pdf"]);
    expect(storageRemove.mock.invocationCallOrder[0]).toBeLessThan(
      rpc.mock.invocationCallOrder[0],
    );
    expect(rpc).toHaveBeenCalledWith("delete_project_room", {
      p_room_id: "room-1",
      p_confirmation: "Project Alpha",
    });
    expect(roomQuery.delete).not.toHaveBeenCalled();
  });
});

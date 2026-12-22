import { beforeEach, describe, expect, it, vi } from "vitest";
import { studyLevelToAdmissionYear } from "@/lib/academic-year";

const mocks = vi.hoisted(() => ({ createAuthenticatedSupabaseClient: vi.fn() }));

vi.mock("@/lib/supabase/authenticated-client", () => ({
  createAuthenticatedSupabaseClient: mocks.createAuthenticatedSupabaseClient,
}));

import { submitApplication } from "./applications";

function createQuery(data: unknown, error: unknown = null) {
  const query = {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    single: vi.fn().mockResolvedValue({ data, error }),
    maybeSingle: vi.fn().mockResolvedValue({ data, error }),
    then: (resolve: (value: { data: unknown; error: unknown }) => unknown) =>
      Promise.resolve({ data, error }).then(resolve),
  };
  for (const method of ["select", "insert", "update", "delete", "eq", "in"] as const) {
    query[method].mockReturnValue(query);
  }
  return query;
}

describe("submitApplication withdrawn-row reactivation", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reactivates a withdrawn application instead of violating the request/applicant unique key", async () => {
    const withdrawn = { id: "application-1", status: "withdrawn" };
    const reactivated = {
      id: "application-1",
      request_id: "request-1",
      applicant_id: "student-1",
      status: "applied",
      note: "I am available again",
    };
    const profileQuery = createQuery({
      kind: "student",
      admission_year: studyLevelToAdmissionYear(2),
      department: "cse",
      gender: "female",
      is_blocked: false,
      is_deactivated: false,
    });
    const requestQuery = createQuery({
      id: "request-1",
      lead_id: "lead-1",
      status: "open",
      filter_years: [],
      filter_departments: [],
      filter_genders: [],
      resume_required: false,
    });
    const existingApplicationQuery = createQuery(withdrawn);
    const reactivationQuery = createQuery(reactivated);
    const filesQuery = createQuery([]);
    const applicationQueries = [existingApplicationQuery, reactivationQuery];
    let applicationQueryIndex = 0;
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "profiles") return profileQuery;
        if (table === "team_requests") return requestQuery;
        if (table === "applications") return applicationQueries[applicationQueryIndex++];
        if (table === "application_files") return filesQuery;
        throw new Error(`Unexpected table ${table}`);
      }),
      rpc: vi.fn().mockResolvedValue({ data: "application-1", error: null }),
      storage: { from: vi.fn() },
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "student-1" },
    });

    const result = await submitApplication({
      requestId: "request-1",
      note: "I am available again",
    });

    expect(result).toMatchObject({ success: true, data: { application: reactivated } });
    expect(supabase.rpc).toHaveBeenCalledWith("reactivate_withdrawn_application", {
      p_application_id: "application-1",
      p_note: "I am available again",
    });
    expect(reactivationQuery.update).not.toHaveBeenCalled();
    expect(existingApplicationQuery.insert).not.toHaveBeenCalled();
  });

  it("stores the actual decoded size and canonical MIME with a sanitized filename", async () => {
    const application = {
      id: "application-2",
      request_id: "request-1",
      applicant_id: "student-1",
      status: "applied",
    };
    const profileQuery = createQuery({
      kind: "student",
      admission_year: studyLevelToAdmissionYear(2),
      department: "cse",
      gender: "female",
      is_blocked: false,
      is_deactivated: false,
    });
    const requestQuery = createQuery({
      id: "request-1",
      lead_id: "lead-1",
      status: "open",
      filter_years: [],
      filter_departments: [],
      filter_genders: [],
      resume_required: false,
    });
    const existingApplicationQuery = createQuery(null);
    const insertApplicationQuery = createQuery(application);
    const insertFileQuery = createQuery({ id: "file-1", application_id: application.id });
    let applicationQueryIndex = 0;
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === "profiles") return profileQuery;
        if (table === "team_requests") return requestQuery;
        if (table === "applications") {
          return [existingApplicationQuery, insertApplicationQuery][applicationQueryIndex++];
        }
        if (table === "application_files") return insertFileQuery;
        throw new Error(`Unexpected table ${table}`);
      }),
      storage: {
        from: vi.fn(() => ({
          upload: vi.fn().mockResolvedValue({ error: null }),
        })),
      },
    };
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase,
      user: { id: "student-1" },
    });

    const result = await submitApplication({
      requestId: "request-1",
      file: {
        name: "My Resume.PDF",
        type: "application/pdf",
        size: 4,
        base64Data: "JVBERg==",
      },
    });

    expect(result.success).toBe(true);
    expect(insertFileQuery.insert).toHaveBeenCalledWith(expect.objectContaining({
      file_name: "my_resume.pdf",
      file_size_bytes: 4,
      mime_type: "application/pdf",
    }));
  });

  it("rejects a file whose declared size differs from its decoded payload", async () => {
    mocks.createAuthenticatedSupabaseClient.mockResolvedValue({
      supabase: { from: vi.fn(), storage: { from: vi.fn() } },
      user: { id: "student-1" },
    });

    const result = await submitApplication({
      requestId: "request-1",
      file: {
        name: "resume.pdf",
        type: "application/pdf",
        size: 1,
        base64Data: "JVBERg==",
      },
    });

    expect(result).toMatchObject({ success: false, error: "The declared attachment size does not match its actual size." });
  });
});

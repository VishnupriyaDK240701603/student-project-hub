import { beforeEach, describe, it, expect, vi } from "vitest";
import { calculateGraduationDate, isStudentGraduated } from "./graduation";

const mocks = vi.hoisted(() => ({ createAdminSupabaseClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createAdminSupabaseClient: mocks.createAdminSupabaseClient }));

function makeAdminClient(rows: Array<{ id: string; admission_year: number; is_deactivated: boolean }> = []) {
  const profileQueries: Array<{ table: string; operation: string; args: unknown[] }> = [];
  const auditRows: unknown[] = [];
  const updatedIds: string[][] = [];
  let fetchError: { message: string } | null = null;
  let updateError: { message: string } | null = null;
  let auditError: { message: string } | null = null;
  const client = {
    from: vi.fn((table: string) => ({
      select: vi.fn((...args: unknown[]) => { profileQueries.push({ table, operation: "select", args }); return client.from(table); }),
      eq: vi.fn((...args: unknown[]) => { profileQueries.push({ table, operation: "eq", args }); return client.from(table); }),
      not: vi.fn((...args: unknown[]) => {
        profileQueries.push({ table, operation: "not", args });
        return Promise.resolve({ data: rows, error: fetchError });
      }),
      update: vi.fn((...args: unknown[]) => { profileQueries.push({ table, operation: "update", args }); return client.from(table); }),
      in: vi.fn(async (column: string, ids: string[]) => {
        profileQueries.push({ table, operation: "in", args: [column, ids] });
        updatedIds.push(ids);
        return { error: updateError };
      }),
      insert: vi.fn(async (row: unknown) => { auditRows.push(row); return { error: auditError }; }),
    })),
  };
  return {
    client,
    profileQueries,
    auditRows,
    updatedIds,
    setFetchError: (error: { message: string } | null) => { fetchError = error; },
    setUpdateError: (error: { message: string } | null) => { updateError = error; },
    setAuditError: (error: { message: string } | null) => { auditError = error; },
  };
}

describe("Prompt 18: Student Account Lifecycle & Graduation Deactivation", () => {
  describe("Graduation Date Calculation", () => {
    it("computes 30 June of (joining year + 4 years)", () => {
      const gradDate2022 = calculateGraduationDate(2022);
      expect(gradDate2022.getUTCFullYear()).toBe(2026);
      expect(gradDate2022.getUTCMonth()).toBe(5); // June (0-indexed)
      expect(gradDate2022.getUTCDate()).toBe(30);

      const gradDate2024 = calculateGraduationDate(2024);
      expect(gradDate2024.getUTCFullYear()).toBe(2028);
      expect(gradDate2024.getUTCMonth()).toBe(5);
      expect(gradDate2024.getUTCDate()).toBe(30);
    });
  });

  describe("Acceptance Criteria 1: Time-Travel Graduation Test for 2022 Joiner", () => {
    it("does NOT deactivate a 2022 joiner before 30 June 2026", () => {
      // 1 January 2026 (Final year semester)
      const dateJan2026 = new Date("2026-01-15T12:00:00.000Z");
      expect(isStudentGraduated(2022, dateJan2026)).toBe(false);

      // 29 June 2026 (Day before graduation)
      const dateJune29_2026 = new Date("2026-06-29T23:59:59.000Z");
      expect(isStudentGraduated(2022, dateJune29_2026)).toBe(false);
    });

    it("deactivates a 2022 joiner on 30 June 2026 at end of day and thereafter", () => {
      // 30 June 2026 at 23:59:59.999Z
      const gradDate = calculateGraduationDate(2022);
      expect(isStudentGraduated(2022, gradDate)).toBe(true);

      // 1 July 2026 (Post-graduation)
      const dateJuly1_2026 = new Date("2026-07-01T00:00:00.000Z");
      expect(isStudentGraduated(2022, dateJuly1_2026)).toBe(true);

      // 1 October 2026
      const dateOct2026 = new Date("2026-10-01T12:00:00.000Z");
      expect(isStudentGraduated(2022, dateOct2026)).toBe(true);
    });

    it("verifies a 2023 joiner remains active through June 2026 and deactivates on 30 June 2027", () => {
      const dateJune2026 = new Date("2026-06-30T23:59:59.999Z");
      expect(isStudentGraduated(2023, dateJune2026)).toBe(false);

      const dateJune2027 = calculateGraduationDate(2023);
      expect(isStudentGraduated(2023, dateJune2027)).toBe(true);
    });

    it("handles null or undefined admission year gracefully", () => {
      expect(isStudentGraduated(null, new Date())).toBe(false);
      expect(isStudentGraduated(undefined, new Date())).toBe(false);
    });
  });

  describe("Graduation deactivation job database behavior", () => {
    beforeEach(() => vi.clearAllMocks());

    it("filters eligible active, unblocked students, deactivates only graduated rows, and audits the run", async () => {
      const db = makeAdminClient([
        { id: "graduated", admission_year: 2022, is_deactivated: false },
        { id: "not-yet", admission_year: 2023, is_deactivated: false },
      ]);
      mocks.createAdminSupabaseClient.mockReturnValue(db.client);
      const { runGraduationDeactivationJob } = await import("./graduation");

      const result = await runGraduationDeactivationJob(new Date("2026-07-01T00:00:00.000Z"));

      expect(result.studentIds).toEqual(["graduated"]);
      expect(db.profileQueries).toContainEqual({ table: "profiles", operation: "eq", args: ["kind", "student"] });
      expect(db.profileQueries).toContainEqual({ table: "profiles", operation: "eq", args: ["is_deactivated", false] });
      expect(db.profileQueries).toContainEqual({ table: "profiles", operation: "eq", args: ["is_blocked", false] });
      expect(db.profileQueries).toContainEqual({ table: "profiles", operation: "not", args: ["admission_year", "is", null] });
      expect(db.profileQueries).toContainEqual({ table: "profiles", operation: "in", args: ["id", ["graduated"]] });
      expect(db.updatedIds).toEqual([["graduated"]]);
      expect(db.auditRows).toHaveLength(1);
      expect(db.auditRows[0]).toMatchObject({
        action: "graduation_lifecycle_run",
        metadata: { deactivated_count: 1, student_ids: ["graduated"] },
      });
    });

    it("writes a zero-count audit record when no student needs deactivation", async () => {
      const db = makeAdminClient([{ id: "current", admission_year: 2023, is_deactivated: false }]);
      mocks.createAdminSupabaseClient.mockReturnValue(db.client);
      const { runGraduationDeactivationJob } = await import("./graduation");

      const result = await runGraduationDeactivationJob(new Date("2026-07-01T00:00:00.000Z"));

      expect(result.deactivatedCount).toBe(0);
      expect(db.updatedIds).toEqual([]);
      expect(db.auditRows).toHaveLength(1);
      expect(db.auditRows[0]).toMatchObject({ metadata: { deactivated_count: 0, student_ids: [] } });
    });

    it("fails the run when the graduation audit write fails", async () => {
      const db = makeAdminClient([]);
      db.setAuditError({ message: "audit unavailable" });
      mocks.createAdminSupabaseClient.mockReturnValue(db.client);
      const { runGraduationDeactivationJob } = await import("./graduation");

      await expect(runGraduationDeactivationJob()).rejects.toThrow("failed to write audit log");
    });
  });
});

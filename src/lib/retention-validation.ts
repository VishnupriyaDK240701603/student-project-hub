import { collegeConfig } from "../../college.config";
import { studyLevelToAdmissionYear } from "@/lib/academic-year";
import { sanitizeText } from "@/lib/sanitize";
import type { GenderEnum } from "@/types/database.types";

/**
 * Synchronous utilities and validation for 30-day file retention and follow-up requests
 * Prompt 10
 */

export const RETENTION_DAYS = 30;

/**
 * Calculate file deletion timestamp: closedAt + 30 days
 * Invariant 9: Resumes of unselected applicants are deleted 30 days after close.
 */
export function calculateRetentionExpiry(closedAt: Date = new Date()): string {
  const expiry = new Date(closedAt.getTime() + RETENTION_DAYS * 24 * 60 * 60 * 1000);
  return expiry.toISOString();
}

/**
 * Checks whether an application file is due for hard deletion
 */
export function isFileRetentionExpired(
  deleteAfter: string | null | undefined,
  currentDate: Date = new Date(),
): boolean {
  if (!deleteAfter) return false;
  return new Date(deleteAfter).getTime() <= currentDate.getTime();
}

export interface FollowUpRequestInput {
  roomId: string;
  roleNeeded: string;
  extraHeadcount: number;
  description: string;
  tags?: string[];
  filterYears?: number[];
  filterDepartments?: string[];
  filterGenders?: GenderEnum[];
  resumeRequired?: boolean;
}

export function validateFollowUpRequestInput(input: unknown): {
  valid: boolean;
  error?: string;
  sanitized?: FollowUpRequestInput;
} {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { valid: false, error: "Follow-up request details are invalid." };
  }

  const value = input as Record<string, unknown>;
  if (typeof value.roomId !== "string" || !value.roomId.trim() || value.roomId.length > 128) {
    return { valid: false, error: "A valid existing room ID is required for follow-up requests." };
  }
  if (typeof value.extraHeadcount !== "number" || !Number.isInteger(value.extraHeadcount) ||
      value.extraHeadcount < 1 || value.extraHeadcount > 10) {
    return { valid: false, error: "Extra people needed must be a whole number between 1 and 10." };
  }

  if (typeof value.roleNeeded !== "string") {
    return { valid: false, error: "Role needed must be between 3 and 100 characters." };
  }
  const roleNeeded = sanitizeText(value.roleNeeded).replace(/\s+/g, " ").trim();
  if (roleNeeded.length < 3 || roleNeeded.length > 100) {
    return { valid: false, error: "Role needed must be between 3 and 100 characters." };
  }

  if (typeof value.description !== "string") {
    return { valid: false, error: "Project description must be between 15 and 2000 characters." };
  }
  const description = sanitizeText(value.description).replace(/\s+/g, " ").trim();
  if (description.length < 15 || description.length > 2000) {
    return { valid: false, error: "Project description must be between 15 and 2000 characters." };
  }

  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.length > 10)) {
    return { valid: false, error: "Maximum 10 skill tags allowed." };
  }
  const tags: string[] = [];
  for (const tag of (value.tags ?? []) as unknown[]) {
    if (typeof tag !== "string") return { valid: false, error: "Skill tags must be text." };
    const cleanTag = sanitizeText(tag).replace(/\s+/g, " ").trim();
    if (cleanTag.length > 30) return { valid: false, error: "Skill tags cannot exceed 30 characters." };
    if (cleanTag && !tags.includes(cleanTag)) tags.push(cleanTag);
  }

  const validYears = Array.from(
    { length: collegeConfig.courseYears },
    (_, index) => studyLevelToAdmissionYear(index + 1),
  );
  if (
    value.filterYears !== undefined &&
    (!Array.isArray(value.filterYears) ||
      value.filterYears.length > collegeConfig.courseYears ||
      !value.filterYears.every((year) => Number.isInteger(year) && validYears.includes(year as number)))
  ) {
    return { valid: false, error: "One or more selected study years are invalid." };
  }

  const validDepartments = Object.keys(collegeConfig.departments || {});
  if (
    value.filterDepartments !== undefined &&
    (!Array.isArray(value.filterDepartments) ||
      value.filterDepartments.length > validDepartments.length ||
      !value.filterDepartments.every(
        (department) =>
          typeof department === "string" &&
          validDepartments.includes(department.trim().toLowerCase()),
      ))
  ) {
    return { valid: false, error: "One or more selected departments are invalid." };
  }

  const validGenders: GenderEnum[] = ["female", "male"];
  if (
    value.filterGenders !== undefined &&
    (!Array.isArray(value.filterGenders) ||
      value.filterGenders.length > validGenders.length ||
      !value.filterGenders.every(
        (gender) => typeof gender === "string" && validGenders.includes(gender as GenderEnum),
      ))
  ) {
    return { valid: false, error: "One or more selected gender filters are invalid." };
  }

  if (value.resumeRequired !== undefined && typeof value.resumeRequired !== "boolean") {
    return { valid: false, error: "Resume requirement must be true or false." };
  }

  return {
    valid: true,
    sanitized: {
      roomId: value.roomId.trim(),
      roleNeeded,
      extraHeadcount: value.extraHeadcount,
      description,
      ...(value.tags === undefined ? {} : { tags }),
      ...(value.filterYears === undefined ? {} : { filterYears: [...new Set(value.filterYears as number[])] }),
      ...(value.filterDepartments === undefined
        ? {}
        : { filterDepartments: [...new Set((value.filterDepartments as string[]).map((dept) => dept.trim().toLowerCase()))] }),
      ...(value.filterGenders === undefined
        ? {}
        : { filterGenders: [...new Set(value.filterGenders as GenderEnum[])] }),
      ...(value.resumeRequired === undefined ? {} : { resumeRequired: value.resumeRequired }),
    },
  };
}

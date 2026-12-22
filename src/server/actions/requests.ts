"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import { APP_LIMITS } from "@/config/limits";
import { sanitizeText } from "@/lib/sanitize";
import { collegeConfig } from "../../../college.config";
import { studyLevelToAdmissionYear } from "@/lib/academic-year";
import {
  validateRequestData,
  type CreateRequestInput,
  type RequestFeedFilter,
  type ActionResult,
} from "@/lib/requests-validation";
import type { TeamRequest } from "@/types/database.types";

export type { CreateRequestInput, RequestFeedFilter, ActionResult };

/**
 * Create a new team request
 * Server-enforced invariant: maximum 3 open requests per lead
 */
export async function createTeamRequest(
  input: CreateRequestInput,
): Promise<ActionResult<TeamRequest>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // Check user kind: staff cannot create student project requests
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("kind, department, is_blocked, is_deactivated")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) return { success: false, error: profileError.message };
  if (!profile) return { success: false, error: "Complete your profile before creating a request." };
  if (profile.kind !== "student") {
    return { success: false, error: "Only students can create team requests." };
  }

  if (profile.is_blocked || profile.is_deactivated) {
    return { success: false, error: "Your account is restricted from creating requests." };
  }

  // Validate inputs
  const validation = validateRequestData(input);
  if (!validation.valid || !validation.sanitized) {
    return { success: false, error: validation.error };
  }

  // Enforce Max 3 Open Requests limit on server
  const { count: openCount, error: countError } = await supabase
    .from("team_requests")
    .select("*", { count: "exact", head: true })
    .eq("lead_id", user.id)
    .eq("status", "open");

  if (countError) {
    return { success: false, error: "Failed to verify open requests limit." };
  }

  if ((openCount || 0) >= APP_LIMITS.maxOpenRequestsPerLead) {
    return {
      success: false,
      error: `You already have ${APP_LIMITS.maxOpenRequestsPerLead} open requests. Close an existing request before creating a new one.`,
    };
  }

  // Insert into team_requests
  const { data: request, error: insertError } = await supabase
    .from("team_requests")
    .insert({
      lead_id: user.id,
      title: validation.sanitized.title,
      description: validation.sanitized.description,
      role_needed: validation.sanitized.role_needed,
      headcount: validation.sanitized.headcount,
      // Keep the capacity contract aligned with the request's available spots.
      // Older requests use 1..headcount, so new requests must set both required
      // columns explicitly instead of relying on database defaults.
      min_capacity: 1,
      max_capacity: validation.sanitized.headcount,
      department: profile.department || "CSE",
      tags: validation.sanitized.tags,
      filter_years: validation.sanitized.filter_years,
      filter_departments: validation.sanitized.filter_departments,
      filter_genders: validation.sanitized.filter_genders,
      resume_required: validation.sanitized.resume_required,
      status: "open",
    })
    .select()
    .single();

  if (insertError || !request) {
    if (
      insertError?.code === "23514" &&
      insertError.message.includes("Maximum of 3 open team requests allowed")
    ) {
      return {
        success: false,
        error: `You already have ${APP_LIMITS.maxOpenRequestsPerLead} open requests. Close an existing request before creating a new one.`,
      };
    }
    return { success: false, error: insertError?.message || "Failed to create request." };
  }

  return { success: true, data: request as TeamRequest };
}

/**
 * Fetch team requests feed for current user
 * Staff receives empty/forbidden result.
 * Students only receive requests they are eligible to view based on RLS.
 */
export async function getTeamRequestsFeed(
  filters: RequestFeedFilter = {},
): Promise<ActionResult<{ requests: TeamRequest[]; total: number }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  if (!filters || typeof filters !== "object" || Array.isArray(filters)) {
    return { success: false, error: "Request feed filters are invalid." };
  }
  if (
    (filters.search !== undefined && typeof filters.search !== "string") ||
    (filters.department !== undefined && typeof filters.department !== "string") ||
    (filters.year !== undefined && typeof filters.year !== "number") ||
    (filters.gender !== undefined && typeof filters.gender !== "string") ||
    (filters.tag !== undefined && typeof filters.tag !== "string") ||
    (filters.resumeRequired !== undefined && typeof filters.resumeRequired !== "boolean") ||
    (filters.page !== undefined && typeof filters.page !== "number") ||
    (filters.limit !== undefined && typeof filters.limit !== "number")
  ) {
    return { success: false, error: "One or more request feed filters have an invalid type." };
  }

  const page = Number.isInteger(filters.page) && (filters.page || 0) > 0 ? filters.page! : 1;
  const limit = Number.isInteger(filters.limit) && (filters.limit || 0) > 0 && filters.limit! <= 50
    ? filters.limit!
    : 12;
  const offset = (page - 1) * limit;
  const department = filters.department?.trim().toLowerCase();
  const tag = filters.tag?.trim();
  const validDepartments = Object.keys(collegeConfig.departments || {});
  if (department && department !== "all" && !validDepartments.includes(department)) {
    return { success: false, error: "The selected department filter is invalid." };
  }
  if (
    filters.year !== undefined &&
    (!Number.isInteger(filters.year) ||
      !Array.from({ length: collegeConfig.courseYears }, (_, index) => studyLevelToAdmissionYear(index + 1))
        .includes(filters.year))
  ) {
    return { success: false, error: "The selected year filter is invalid." };
  }
  if (filters.gender !== undefined && !["female", "male"].includes(filters.gender)) {
    return { success: false, error: "The selected gender filter is invalid." };
  }
  if (filters.resumeRequired !== undefined && typeof filters.resumeRequired !== "boolean") {
    return { success: false, error: "The resume filter must be true or false." };
  }

  let query = supabase
    .from("team_requests")
    .select("*, profiles:lead_id(display_name, department, admission_year)", { count: "exact" })
    .eq("status", "open")
    .neq("lead_id", user.id)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  const filterGroups: string[] = [];

  if (filters.search && filters.search.trim().length > 0) {
    const term = sanitizeText(filters.search.trim()).replace(/[\\%_]/g, "\\$&");
    query = query.ilike("search_text", `%${term}%`);
  }
  if (department && department !== "all") {
    const departmentCode = department.toUpperCase();
    filterGroups.push(`or(department.ilike.${departmentCode},filter_departments.cs.{${department}})`);
  }
  if (filters.year !== undefined) {
    filterGroups.push(`or(filter_years.eq.{},filter_years.cs.{${filters.year}})`);
  }
  if (filters.gender !== undefined) {
    filterGroups.push(`or(filter_genders.eq.{},filter_genders.cs.{${filters.gender}})`);
  }
  if (filterGroups.length > 0) {
    query = query.or(`and(${filterGroups.join(",")})`);
  }
  if (tag) {
    const safeTag = sanitizeText(tag).replace(/[\%_(),]/g, " ").trim();
    if (safeTag) {
      query = query.contains("tags", [safeTag]);
    }
  }
  if (filters.resumeRequired) {
    query = query.eq("resume_required", true);
  }

  // RLS enforces student and request-filter eligibility in the database.
  const feedRes = await query;
  if (feedRes.error) {
    return { success: false, error: feedRes.error.message };
  }

  return {
    success: true,
    data: {
      requests: (feedRes.data || []) as unknown as TeamRequest[],
      total: feedRes.count || 0,
    },
  };
}

/**
 * Fetch requests created by the current lead
 */
export async function getMyTeamRequests(): Promise<ActionResult<TeamRequest[]>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const [requestsRes, roomsRes] = await Promise.all([
    supabase
      .from("team_requests")
      .select("*")
      .eq("lead_id", user.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("rooms")
      .select("id, request_id")
      .eq("lead_id", user.id),
  ]);

  if (requestsRes.error) {
    return { success: false, error: requestsRes.error.message };
  }

  const originalRequestByRoom = new Map(
    (roomsRes.data || []).map((room) => [room.id, room.request_id] as const),
  );
  const requests = (requestsRes.data || []).filter((request) =>
    !request.room_id || originalRequestByRoom.get(request.room_id) === request.id,
  );

  return { success: true, data: requests as TeamRequest[] };
}

import { closeRequestAction, finalizeTeamAction } from "./rooms";

/**
 * Manually close and finalize a team request to create project room
 */
export async function finalizeTeamRequest(
  requestId: string,
): Promise<ActionResult<{ closed: boolean; roomId?: string }>> {
  return finalizeTeamAction(requestId);
}

export async function closeTeamRequest(
  requestId: string,
): Promise<ActionResult<{ closed: boolean }>> {
  const res = await closeRequestAction(requestId);
  if (!res.success) {
    return { success: false, error: res.error };
  }
  return { success: true, data: { closed: true } };
}

"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { sanitizeText } from "@/lib/sanitize";
import { APP_LIMITS } from "@/config/limits";
import {
  validateUploadFile,
  generateSecureStoragePath,
} from "@/lib/storage/upload-validation";
import type { Application, ApplicationFile } from "@/types/database.types";

export interface SubmitApplicationInput {
  requestId: string;
  note?: string;
  file?: {
    name: string;
    type: string;
    size: number;
    base64Data: string;
  };
}

export interface ActionResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

type AuthenticatedSupabaseClient = Awaited<
  ReturnType<typeof createAuthenticatedSupabaseClient>
>["supabase"];

async function deleteIncompleteApplicationRecord(
  applicationId: string,
  applicantId: string,
): Promise<string | null> {
  const admin = createAdminSupabaseClient();
  if (!admin) return "Service-role credentials are required to roll back the incomplete application.";

  const { data, error } = await admin
    .from("applications")
    .delete()
    .eq("id", applicationId)
    .eq("applicant_id", applicantId)
    .eq("status", "applied")
    .select("id")
    .maybeSingle();
  if (error) return `Application rollback failed: ${error.message}`;
  if (!data) return "Application rollback failed because the application is no longer pending.";
  return null;
}

async function permanentlyDeleteApplicationFiles(
  supabase: AuthenticatedSupabaseClient,
  applicationId: string,
): Promise<{ success: boolean; error?: string }> {
  const { data: files, error: filesError } = await supabase
    .from("application_files")
    .select("storage_path")
    .eq("application_id", applicationId);
  if (filesError) {
    return { success: false, error: `Could not load application file records: ${filesError.message}` };
  }

  const paths = (files || []).map((file) => file.storage_path);
  if (paths.length) {
    for (const bucket of ["application-files", "resumes"]) {
      const { error: storageError } = await supabase.storage.from(bucket).remove(paths);
      if (storageError) {
        return { success: false, error: `Could not remove application files from ${bucket}: ${storageError.message}` };
      }
    }
  }

  if (paths.length) {
    const { error: fileDeleteError } = await supabase
      .from("application_files")
      .delete()
      .eq("application_id", applicationId);
    if (fileDeleteError) {
      return { success: false, error: `Could not delete application file records: ${fileDeleteError.message}` };
    }
  }

  return { success: true };
}

/**
 * Submit an application to a team request
 */
export async function submitApplication(
  input: SubmitApplicationInput,
): Promise<ActionResult<{ application: Application; file?: ApplicationFile }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  if (
    !input ||
    typeof input !== "object" ||
    typeof input.requestId !== "string" ||
    !input.requestId.trim() ||
    (input.note !== undefined && typeof input.note !== "string")
  ) {
    return { success: false, error: "Application details are invalid." };
  }

  let fileBuffer: Buffer | null = null;
  let validatedFile: { name: string; type: string; size: number } | null = null;
  if (input.file !== undefined) {
    if (
      !input.file ||
      typeof input.file !== "object" ||
      typeof input.file.name !== "string" ||
      typeof input.file.type !== "string" ||
      typeof input.file.size !== "number" ||
      typeof input.file.base64Data !== "string"
    ) {
      return { success: false, error: "The attachment details are invalid." };
    }

    const { base64Data } = input.file;
    const maxBase64Length = Math.ceil(APP_LIMITS.maxFileSizeBytes / 3) * 4;
    if (
      !base64Data.length ||
      base64Data.length > maxBase64Length ||
      base64Data.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64Data)
    ) {
      return { success: false, error: "The attachment encoding is invalid or exceeds the 10 MB limit." };
    }

    const expectedDecodedLength =
      (base64Data.length / 4) * 3 -
      (base64Data.endsWith("==") ? 2 : base64Data.endsWith("=") ? 1 : 0);
    if (expectedDecodedLength > APP_LIMITS.maxFileSizeBytes) {
      return { success: false, error: "File size exceeds the 10 MB limit." };
    }

    fileBuffer = Buffer.from(base64Data, "base64");
    if (
      fileBuffer.length !== input.file.size ||
      fileBuffer.length === 0 ||
      fileBuffer.length > APP_LIMITS.maxFileSizeBytes
    ) {
      return { success: false, error: "The declared attachment size does not match its actual size." };
    }

    const validation = validateUploadFile(
      input.file.name,
      input.file.type,
      fileBuffer.length,
      new Uint8Array(fileBuffer.buffer, fileBuffer.byteOffset, fileBuffer.byteLength),
    );
    if (!validation.valid || !validation.sanitizedFilename || !validation.detectedType) {
      return { success: false, error: validation.error || "Invalid file format or size." };
    }
    validatedFile = {
      name: validation.sanitizedFilename,
      type: validation.detectedType,
      size: fileBuffer.length,
    };
  }

  // 1. Check user profile
  const { data: profile } = await supabase
    .from("profiles")
    .select("kind, admission_year, department, gender, is_blocked, is_deactivated")
    .eq("id", user.id)
    .single();

  if (!profile || profile.kind !== "student") {
    return { success: false, error: "Only students can apply to project teams." };
  }

  if (profile.is_blocked || profile.is_deactivated) {
    return { success: false, error: "Your account is restricted from applying." };
  }

  // 2. Fetch the target request
  const { data: request, error: reqError } = await supabase
    .from("team_requests")
    .select("*")
    .eq("id", input.requestId)
    .single();

  if (reqError || !request) {
    return { success: false, error: "Team request not found." };
  }

  if (request.status !== "open") {
    return { success: false, error: "This team request is no longer accepting applications." };
  }

  // 3. Invariant: Cannot apply to your own request
  if (request.lead_id === user.id) {
    return { success: false, error: "You cannot apply to your own project request." };
  }

  // 4. Invariant: Check eligibility against filters
  if (request.filter_years && request.filter_years.length > 0) {
    if (profile.admission_year === null || !request.filter_years.includes(profile.admission_year)) {
      return { success: false, error: "You do not meet the year eligibility for this request." };
    }
  }

  if (request.filter_departments && request.filter_departments.length > 0) {
    if (!request.filter_departments.includes(profile.department.toLowerCase())) {
      return { success: false, error: "You do not meet the department eligibility for this request." };
    }
  }

  if (request.filter_genders && request.filter_genders.length > 0) {
    if (
      profile.gender === "other" ||
      profile.gender === "prefer_not_to_say" ||
      !request.filter_genders.includes(profile.gender)
    ) {
      return { success: false, error: "You do not meet the gender eligibility for this request." };
    }
  }

  // 5. Invariant: One application per student per request
  const { data: existingApp, error: existingAppError } = await supabase
    .from("applications")
    .select("id, status")
    .eq("request_id", input.requestId)
    .eq("applicant_id", user.id)
    .maybeSingle();

  if (existingAppError) {
    return { success: false, error: "Could not verify whether you already applied." };
  }
  if (existingApp && existingApp.status !== "withdrawn") {
    return { success: false, error: "You have already applied to this project request." };
  }

  // 6. Resume requirement check
  if (request.resume_required && !input.file) {
    return { success: false, error: "A resume or portfolio attachment is required for this request." };
  }

  const cleanNote = input.note ? sanitizeText(input.note).slice(0, 500) : null;

  let application: Application | null = null;
  if (existingApp) {
    const cleanup = await permanentlyDeleteApplicationFiles(supabase, existingApp.id);
    if (!cleanup.success) return { success: false, error: cleanup.error };

    const { data: reactivatedId, error: reactivateError } = await supabase.rpc(
      "reactivate_withdrawn_application",
      {
        p_application_id: existingApp.id,
        p_note: cleanNote,
      },
    );
    if (reactivateError || typeof reactivatedId !== "string") {
      return {
        success: false,
        error: reactivateError?.message || "This application changed before it could be resubmitted.",
      };
    }

    const { data: reactivated, error: reactivatedFetchError } = await supabase
      .from("applications")
      .select("*")
      .eq("id", reactivatedId)
      .single();
    if (reactivatedFetchError || !reactivated) {
      return {
        success: false,
        error: reactivatedFetchError?.message || "Could not reload the resubmitted application.",
      };
    }
    application = reactivated as Application;
  } else {
    const { data: inserted, error: appError } = await supabase
      .from("applications")
      .insert({
        request_id: input.requestId,
        applicant_id: user.id,
        note: cleanNote,
        status: "applied",
      })
      .select()
      .single();

    if (appError?.code === "23505") {
      return { success: false, error: "You have already applied to this project request." };
    }
    if (appError || !inserted) {
      return { success: false, error: appError?.message || "Failed to submit application." };
    }
    application = inserted as Application;
  }

  // 9. Upload file if present
  let fileRecord: ApplicationFile | undefined;
  if (application && validatedFile && fileBuffer) {
    const storagePath = generateSecureStoragePath(application.id, validatedFile.name);

    // Upload to private Supabase storage bucket
    const { error: uploadError } = await supabase.storage
      .from("application-files")
      .upload(storagePath, fileBuffer, {
        contentType: validatedFile.type,
        upsert: false,
      });

    if (uploadError) {
      const { error: cleanupError } = await supabase.storage.from("application-files").remove([storagePath]);
      if (cleanupError) {
        return {
          success: false,
          error: `Storage upload failed: ${uploadError.message}. Uploaded object cleanup failed: ${cleanupError.message}`,
        };
      }
      const rollbackError = await deleteIncompleteApplicationRecord(application.id, user.id);
      if (rollbackError) {
        return { success: false, error: `Storage upload failed: ${uploadError.message}. ${rollbackError}` };
      }
      return { success: false, error: `Storage upload failed: ${uploadError.message}` };
    }

    // Insert file metadata
    const { data: dbFile, error: fileDbError } = await supabase
      .from("application_files")
      .insert({
        application_id: application.id,
        uploader_id: user.id,
        storage_path: storagePath,
        file_name: validatedFile.name,
        file_size_bytes: fileBuffer.length,
        mime_type: validatedFile.type,
      })
      .select()
      .single();

    if (fileDbError) {
      // Rollback application and storage file if DB metadata insertion fails
      const { error: cleanupError } = await supabase.storage.from("application-files").remove([storagePath]);
      if (cleanupError) {
        return {
          success: false,
          error: `Failed to save file metadata, and uploaded file cleanup failed: ${cleanupError.message}`,
        };
      }
      const rollbackError = await deleteIncompleteApplicationRecord(application.id, user.id);
      if (rollbackError) {
        return {
          success: false,
          error: `Failed to save file metadata: ${fileDbError.message}. ${rollbackError}`,
        };
      }
      return { success: false, error: `Failed to save file metadata: ${fileDbError.message}` };
    }

    if (dbFile) {
      fileRecord = dbFile as ApplicationFile;
    }
  }

  return {
    success: true,
    data: {
      application,
      file: fileRecord,
    },
  };
}

/**
 * Withdraw an application and hard-delete its associated files
 */
export async function withdrawApplication(
  applicationId: string,
): Promise<ActionResult<{ withdrawn: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  if (typeof applicationId !== "string" || !applicationId.trim()) {
    return { success: false, error: "Application ID is invalid." };
  }

  const { data: app, error: appError } = await supabase
    .from("applications")
    .select("id, applicant_id, status")
    .eq("id", applicationId)
    .maybeSingle();

  if (appError) {
    return { success: false, error: "Could not verify the application status." };
  }
  if (!app || app.applicant_id !== user.id) {
    return { success: false, error: "Application not found or unauthorized." };
  }
  if (app.status === "accepted") {
    return { success: false, error: "Accepted members must leave the project room; they can delete their files separately." };
  }

  const cleanup = await permanentlyDeleteApplicationFiles(supabase, applicationId);
  if (!cleanup.success) return { success: false, error: cleanup.error };

  const { data, error } = await supabase.rpc("withdraw_application", {
    p_application_id: applicationId,
  });
  if (error) return { success: false, error: error.message };
  const result = data as { success?: boolean; error?: string } | null;
  if (!result?.success) {
    return {
      success: false,
      error: result?.error || "The application changed before it could be withdrawn.",
    };
  }

  return { success: true, data: { withdrawn: true } };
}

export async function deleteOwnApplicationFilesAction(
  applicationId: string,
): Promise<ActionResult<{ deleted: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();
  if (!user) return { success: false, error: "Unauthorized" };
  if (typeof applicationId !== "string" || !applicationId.trim()) {
    return { success: false, error: "Application ID is invalid." };
  }

  const { data: app, error: appError } = await supabase
    .from("applications")
    .select("id, applicant_id")
    .eq("id", applicationId)
    .maybeSingle();
  if (appError) return { success: false, error: "Could not verify the application owner." };
  if (!app || app.applicant_id !== user.id) {
    return { success: false, error: "Application not found or unauthorized." };
  }

  const cleanup = await permanentlyDeleteApplicationFiles(supabase, applicationId);
  if (!cleanup.success) return { success: false, error: cleanup.error };
  return { success: true, data: { deleted: true } };
}

export interface ApplicantProfileDetails {
  display_name: string;
  department: string;
  admission_year: number | null;
  gender: string;
}

export interface ApplicationWithDetails extends Application {
  profiles: ApplicantProfileDetails | null;
  application_files: ApplicationFile[];
}

/**
 * Fetch all applications for a request (Lead view only)
 */
export async function getApplicationsForRequest(
  requestId: string,
): Promise<ActionResult<ApplicationWithDetails[]>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  // Verify caller is request lead
  const { data: request } = await supabase
    .from("team_requests")
    .select("lead_id")
    .eq("id", requestId)
    .single();

  if (!request || request.lead_id !== user.id) {
    return { success: false, error: "Only the project lead can view applications." };
  }

  const { data, error } = await supabase
    .from("applications")
    .select("*, profiles:applicant_id(display_name, department, admission_year, gender), application_files(*)")
    .eq("request_id", requestId)
    .order("created_at", { ascending: false });

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: (data || []) as unknown as ApplicationWithDetails[] };
}

/**
 * Generate a short-lived signed URL for viewing or downloading an application file.
 */
export async function getSecureFileDownloadUrl(
  fileId: string,
  download: boolean = false,
): Promise<ActionResult<{ downloadUrl: string; fileName?: string; mimeType?: string }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  // Fetch file record
  const { data: fileRecord, error: fileError } = await supabase
    .from("application_files")
    .select("id, storage_path, application_id, file_name, mime_type")
    .eq("id", fileId)
    .maybeSingle();

  if (fileError || !fileRecord) {
    return { success: false, error: "File record not found or access denied." };
  }

  const downloadParam = download ? (fileRecord.file_name || true) : false;

  // 1. Try application-files bucket
  let { data: signData, error: signError } = await supabase.storage
    .from("application-files")
    .createSignedUrl(fileRecord.storage_path, 60, {
      download: downloadParam,
    });

  // Retry the legacy bucket only when the object is actually absent from the primary bucket.
  if (signError?.statusCode === "404" || signError?.message === "Object not found") {
    const retry = await supabase.storage
      .from("resumes")
      .createSignedUrl(fileRecord.storage_path, 60, {
        download: downloadParam,
      });
    signData = retry.data;
    signError = retry.error;
  }

  if (signError || !signData?.signedUrl) {
    return { success: false, error: signError?.message || "Failed to generate file link." };
  }

  return {
    success: true,
    data: {
      downloadUrl: signData.signedUrl,
      fileName: fileRecord.file_name || undefined,
      mimeType: fileRecord.mime_type || undefined,
    },
  };
}

export interface MyApplicationItem extends Application {
  team_requests: {
    id: string;
    title: string;
    description: string;
    role_needed: string;
    department: string;
    headcount: number;
    status: string;
    room_id: string | null;
    lead_id: string;
    profiles?: {
      display_name: string;
      department: string;
      admission_year: number | null;
    } | null;
  } | null;
  application_files: ApplicationFile[];
}

/**
 * Fetch all applications submitted by the current authenticated user
 */
export async function getMyApplicationsAction(): Promise<ActionResult<MyApplicationItem[]>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized: Please sign in." };
  }

  const { data, error } = await supabase
    .from("applications")
    .select("*, team_requests(*, profiles:lead_id(display_name, department, admission_year)), application_files(*)")
    .eq("applicant_id", user.id)
    .order("created_at", { ascending: false });

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: (data || []) as unknown as MyApplicationItem[] };
}


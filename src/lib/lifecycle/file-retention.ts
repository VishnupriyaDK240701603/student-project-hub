import { createAdminSupabaseClient } from "@/lib/supabase/server";

const RETENTION_BATCH_SIZE = 100;

export interface ApplicationFileRetentionResult {
  deletedCount: number;
  deletedIds: string[];
}

export async function runApplicationFileRetentionJob(
  asOfDate: Date = new Date(),
): Promise<ApplicationFileRetentionResult> {
  if (!Number.isFinite(asOfDate.getTime())) {
    throw new Error("Application file retention date must be valid.");
  }

  const supabase = createAdminSupabaseClient();
  if (!supabase) {
    throw new Error("Supabase service-role credentials are required for the file retention job.");
  }

  const deletedIds: string[] = [];
  const currentIso = asOfDate.toISOString();

  while (true) {
    const { data: expiredFiles, error: fetchError } = await supabase
      .from("application_files")
      .select("id, storage_path")
      .not("delete_after", "is", null)
      .lte("delete_after", currentIso)
      .limit(RETENTION_BATCH_SIZE);

    if (fetchError) {
      throw new Error(`Failed to fetch expired application files: ${fetchError.message}`);
    }
    if (!expiredFiles?.length) break;

    const ids = expiredFiles.map((file) => file.id);
    const paths = [...new Set(expiredFiles.map((file) => file.storage_path))];
    for (const bucket of ["application-files", "resumes"]) {
      const { error: storageError } = await supabase.storage.from(bucket).remove(paths);
      if (storageError) {
        throw new Error(`Failed to remove expired application files from ${bucket}: ${storageError.message}`);
      }
    }

    const { error: deleteError } = await supabase
      .from("application_files")
      .delete()
      .in("id", ids);
    if (deleteError) {
      throw new Error(`Failed to delete expired application file records: ${deleteError.message}`);
    }

    const { error: auditError } = await supabase.from("audit_log").insert({
      actor_id: null,
      action: "application_files.retention_cleanup",
      target: "application_files",
      metadata: {
        deleted_count: ids.length,
        file_ids: ids,
        executed_at: currentIso,
      },
    });
    if (auditError) {
      throw new Error(`Failed to write application file retention audit log: ${auditError.message}`);
    }

    deletedIds.push(...ids);
    if (expiredFiles.length < RETENTION_BATCH_SIZE) break;
  }

  return { deletedCount: deletedIds.length, deletedIds };
}

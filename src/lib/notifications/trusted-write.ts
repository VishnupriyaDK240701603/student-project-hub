import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Notification } from "@/types/database.types";

type NotificationInsert = Pick<Notification, "user_id" | "type" | "title" | "body">
  & Partial<Pick<Notification, "link">>;

export async function insertTrustedNotification(notification: NotificationInsert): Promise<void> {
  const admin = createAdminSupabaseClient();
  if (!admin) throw new Error("Supabase service-role credentials are required for trusted notifications.");

  const { error } = await admin.from("notifications").insert(notification);
  if (error) throw new Error(`Failed to insert notification: ${error.message}`);
}

"use server";

import { createAuthenticatedSupabaseClient } from "@/lib/supabase/authenticated-client";
import type { Notification, Application, TeamRequest } from "@/types/database.types";

export interface ActionResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface ApplicationOutcomeItem extends Application {
  team_requests: {
    id: string;
    title: string;
    role_needed: string;
    status: string;
    lead_id: string;
    profiles?: {
      display_name: string;
      department: string;
    };
  } | null;
}

export interface TypedInboxData {
  invites: Array<Application & { team_requests: TeamRequest | null }>;
  outcomes: ApplicationOutcomeItem[];
  notifications: Notification[];
  unreadCount: number;
}

/**
 * 1. Save or update Web Push Subscription
 */
export async function savePushSubscriptionAction(subscription: {
  endpoint: string;
  p256dh: string;
  authKey: string;
}): Promise<ActionResult<{ saved: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { error } = await supabase
    .from("push_subscriptions")
    .upsert(
      {
        user_id: user.id,
        endpoint: subscription.endpoint,
        p256dh: subscription.p256dh,
        auth_key: subscription.authKey,
      },
      { onConflict: "endpoint" },
    );

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: { saved: true } };
}

/**
 * 2. Unsubscribe from Web Push
 */
export async function deletePushSubscriptionAction(
  endpoint: string,
): Promise<ActionResult<{ deleted: boolean }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { error } = await supabase
    .from("push_subscriptions")
    .delete()
    .eq("user_id", user.id)
    .eq("endpoint", endpoint);

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: { deleted: true } };
}

/**
 * 3. Mark all notifications as read
 */
export async function markAllNotificationsReadAction(): Promise<ActionResult<{ count: number }>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const { data, error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("user_id", user.id)
    .eq("is_read", false)
    .select("id");

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data: { count: data?.length || 0 } };
}

/**
 * 4. Fetch typed inbox items (invites, application outcomes, and activity notifications)
 */
export async function getTypedInboxItemsAction(): Promise<ActionResult<TypedInboxData>> {
  const { supabase, user } = await createAuthenticatedSupabaseClient();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  // Fetch pending invites, outcomes, and activity notifications in parallel
  const [invitesRes, outcomesRes, notifsRes] = await Promise.all([
    supabase
      .from("applications")
      .select("*, team_requests(*)")
      .eq("applicant_id", user.id)
      .eq("status", "selected")
      .order("created_at", { ascending: false }),
    supabase
      .from("applications")
      .select(
        "*, team_requests(id, title, role_needed, status, lead_id, profiles:lead_id(display_name, department))",
      )
      .eq("applicant_id", user.id)
      .order("updated_at", { ascending: false }),
    supabase
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(60),
  ]);

  const invites = invitesRes.data;
  const outcomes = outcomesRes.data;
  const notifs = notifsRes.data;

  const notificationsList = (notifs || []) as Notification[];
  const unreadNotifs = notificationsList.filter((n) => !n.is_read).length;
  const pendingInvitesCount = (invites || []).length;

  return {
    success: true,
    data: {
      invites: (invites || []) as unknown as Array<Application & { team_requests: TeamRequest | null }>,
      outcomes: (outcomes || []) as unknown as ApplicationOutcomeItem[],
      notifications: notificationsList,
      unreadCount: unreadNotifs + pendingInvitesCount,
    },
  };
}


import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { dispatchNotificationEmail } from "@/lib/notifications/email-service";
import { createSafePushPayload, sendWebPushNotification } from "@/lib/notifications/push-service";
import { Logger } from "@/lib/logger";

export async function sendSelectionNotificationPipeline(params: {
  applicationId: string;
  applicantId: string;
  projectTitle: string;
  roleNeeded: string;
  expiryHours: number;
}): Promise<{ success: boolean; data?: { emailSent: boolean; pushSent: boolean }; error?: string }> {
  const supabase = createAdminSupabaseClient();
  if (!supabase) {
    throw new Error("Supabase service-role credentials are required to dispatch selection notifications.");
  }

  const { data: applicant, error: applicantError } = await supabase
    .from("profiles")
    .select("email, display_name")
    .eq("id", params.applicantId)
    .maybeSingle();
  if (applicantError || !applicant) {
    throw new Error(`Could not load applicant notification details: ${applicantError?.message || "profile not found"}`);
  }

  const eventId = `selection-${params.applicationId}-${Date.now()}`;
  const actionUrl = `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/inbox`;
  let emailSent = false;
  let pushSent = false;

  try {
    const emailResult = await dispatchNotificationEmail({
      eventId,
      eventType: "selection_invite",
      recipientEmail: applicant.email,
      recipientName: applicant.display_name,
      projectTitle: params.projectTitle,
      roleOrLead: params.roleNeeded,
      expiryHours: params.expiryHours,
      actionUrl,
    });
    emailSent = emailResult.success && !emailResult.skipped;
    if (!emailSent && !emailResult.skipped) {
      Logger.error("selection_email_dispatch_failed", { targetId: params.applicationId });
    }
  } catch (error) {
    Logger.error("selection_email_dispatch_failed", {
      targetId: params.applicationId,
      error: error instanceof Error ? error : { message: String(error) },
    });
  }

  const { data: subscription, error: subscriptionError } = await supabase
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth_key")
    .eq("user_id", params.applicantId)
    .maybeSingle();

  if (subscriptionError) {
    Logger.error("selection_push_subscription_lookup_failed", {
      targetId: params.applicationId,
      error: { message: subscriptionError.message },
    });
  }

  if (subscription) {
    try {
      const result = await sendWebPushNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth_key },
        },
        createSafePushPayload("Team Invitation Received", "/inbox"),
      );
      pushSent = result.success;
      if (!result.success) {
        Logger.error("selection_push_dispatch_failed", {
          targetId: params.applicationId,
          error: { message: result.error || "Web push delivery failed." },
        });
      }
    } catch (error) {
      Logger.error("selection_push_dispatch_failed", {
        targetId: params.applicationId,
        error: error instanceof Error ? error : { message: String(error) },
      });
    }
  }

  return {
    success: true,
    data: { emailSent, pushSent },
  };
}

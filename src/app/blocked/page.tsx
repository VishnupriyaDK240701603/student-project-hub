"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  getRestrictedAccountContextAction,
  submitAppealAction,
  submitJustificationAction,
  type RestrictedAccountContext,
} from "@/server/actions/moderation";
import { MODERATION_LIMITS } from "@/lib/moderation-validation";
import { createClient } from "@/lib/supabase/client";

function BlockedContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [context, setContext] = useState<RestrictedAccountContext | null>(null);
  const [loadingContext, setLoadingContext] = useState(true);
  const [justificationId, setJustificationId] = useState("");
  const [justificationContent, setJustificationContent] = useState("");
  const [appealReportId, setAppealReportId] = useState("");
  const [appealReason, setAppealReason] = useState("");
  const [justificationLoading, setJustificationLoading] = useState(false);
  const [appealLoading, setAppealLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    getRestrictedAccountContextAction().then((result) => {
      if (!active) return;
      if (result.success && result.data) {
        setContext(result.data);
        setJustificationId(result.data.justifications[0]?.id || "");
        setAppealReportId(result.data.appealable_reports[0]?.id || "");
      } else {
        setMessage({ text: result.error || "Could not load account status.", error: true });
      }
      setLoadingContext(false);
    }).catch(() => {
      if (!active) return;
      setMessage({ text: "Could not load your account status. You can still sign out.", error: true });
      setLoadingContext(false);
    });
    return () => { active = false; };
  }, []);

  const signOut = async () => {
    try {
      await createClient().auth.signOut();
    } catch {
      // Still leave the restricted screen; middleware clears restricted sessions on login.
    }
    router.replace("/login");
  };

  const submitJustification = async (event: React.FormEvent) => {
    event.preventDefault();
    setJustificationLoading(true);
    setMessage(null);
    try {
      const result = await submitJustificationAction({ justificationId, content: justificationContent });
      setMessage({ text: result.success ? "Your response was submitted." : result.error || "Could not submit response.", error: !result.success });
      if (result.success && result.data) {
        setJustificationContent("");
        setContext((current) => current ? {
          ...current,
          justifications: current.justifications.filter((item) => item.id !== justificationId),
        } : current);
        setJustificationId("");
      }
    } catch {
      setMessage({ text: "Could not submit your response. Please try again.", error: true });
    } finally {
      setJustificationLoading(false);
    }
  };

  const submitAppeal = async (event: React.FormEvent) => {
    event.preventDefault();
    setAppealLoading(true);
    setMessage(null);
    try {
      const result = await submitAppealAction({ reportId: appealReportId, reason: appealReason });
      setMessage({ text: result.success ? "Your appeal was submitted for independent review." : result.error || "Could not submit appeal.", error: !result.success });
      if (result.success && result.data) {
        setAppealReason("");
        setContext((current) => current ? {
          ...current,
          appealable_reports: current.appealable_reports.filter((item) => item.id !== appealReportId),
        } : current);
        setAppealReportId("");
      }
    } catch {
      setMessage({ text: "Could not submit your appeal. Please try again.", error: true });
    } finally {
      setAppealLoading(false);
    }
  };

  const deactivated = context?.is_deactivated || searchParams.get("reason") === "deactivated";

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-6">
      <section className="w-full max-w-2xl rounded-2xl bg-neutral-900 border border-neutral-800 p-8 shadow-2xl space-y-6">
        <header className="text-center space-y-3 border-b border-neutral-800 pb-6">
          <h1 className="text-2xl font-bold">{deactivated ? "Account Deactivated" : "Account Blocked"}</h1>
          <p className="text-sm text-neutral-400">
            {deactivated
              ? "Your account has been deactivated. Contact your college project hub administrator for help."
              : "Your account access is restricted. You can respond to active requests or appeal an eligible block below."}
          </p>
          <button type="button" onClick={signOut} className="rounded-lg border border-neutral-700 px-4 py-2 text-sm hover:bg-neutral-800">
            Sign out
          </button>
        </header>

        {message && <p role={message.error ? "alert" : "status"} className={`rounded-lg p-3 text-sm ${message.error ? "bg-red-950 text-red-200" : "bg-emerald-950 text-emerald-200"}`}>{message.text}</p>}
        {loadingContext && <p className="text-sm text-neutral-400">Loading account status…</p>}

        {!loadingContext && !deactivated && context?.justifications.length === 0 && context?.appealable_reports.length === 0 && (
          <p className="rounded-lg bg-neutral-950 p-4 text-sm text-neutral-300">There are no active response requests or eligible appeals for this account.</p>
        )}

        {!loadingContext && context && context.justifications.length > 0 && (
          <form onSubmit={submitJustification} className="rounded-xl bg-neutral-950 p-5 space-y-4">
            <h2 className="font-semibold">Respond to a moderation request</h2>
            {context.justifications.length > 1 && <select aria-label="Justification request" value={justificationId} onChange={(event) => setJustificationId(event.target.value)} className="w-full rounded-lg bg-neutral-900 border border-neutral-700 p-2">{context.justifications.map((item) => <option key={item.id} value={item.id}>Deadline: {new Date(item.deadline).toLocaleString()}</option>)}</select>}
            <textarea value={justificationContent} onChange={(event) => setJustificationContent(event.target.value)} rows={4} maxLength={MODERATION_LIMITS.maxJustificationLength} placeholder="Explain the circumstances clearly and factually…" className="w-full rounded-lg bg-neutral-900 border border-neutral-700 p-3" required />
            <button type="submit" disabled={justificationLoading || justificationContent.trim().length < MODERATION_LIMITS.minJustificationLength} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold disabled:opacity-50">{justificationLoading ? "Submitting…" : "Submit response"}</button>
          </form>
        )}

        {!loadingContext && !deactivated && context && context.appealable_reports.length > 0 && (
          <form onSubmit={submitAppeal} className="rounded-xl bg-neutral-950 p-5 space-y-4">
            <h2 className="font-semibold">Appeal a block</h2>
            {context.appealable_reports.length > 1 && <select aria-label="Report to appeal" value={appealReportId} onChange={(event) => setAppealReportId(event.target.value)} className="w-full rounded-lg bg-neutral-900 border border-neutral-700 p-2">{context.appealable_reports.map((item) => <option key={item.id} value={item.id}>Block dated {new Date(item.created_at).toLocaleDateString()}</option>)}</select>}
            <p className="text-sm text-neutral-400">Report reason: {context.appealable_reports.find((item) => item.id === appealReportId)?.reason}</p>
            <textarea value={appealReason} onChange={(event) => setAppealReason(event.target.value)} rows={4} maxLength={MODERATION_LIMITS.maxAppealReasonLength} placeholder="Explain why the block should be reconsidered…" className="w-full rounded-lg bg-neutral-900 border border-neutral-700 p-3" required />
            <button type="submit" disabled={appealLoading || appealReason.trim().length < MODERATION_LIMITS.minAppealReasonLength} className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold disabled:opacity-50">{appealLoading ? "Submitting…" : "Submit appeal"}</button>
          </form>
        )}
      </section>
    </main>
  );
}


export default function BlockedPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-6"><p className="text-sm text-neutral-400">Loading account status...</p></main>}>
      <BlockedContent />
    </Suspense>
  );
}

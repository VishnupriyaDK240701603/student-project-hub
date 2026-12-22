"use client";

import { createClient } from "@/lib/supabase/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { collegeConfig } from "../../../college.config";
import type { GenderEnum } from "@/types/database.types";
import { updateOwnProfileAction } from "@/server/actions/profile";

const GENDER_OPTIONS: { value: GenderEnum; label: string }[] = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "other", label: "Other" },
  { value: "prefer_not_to_say", label: "Prefer not to say" },
];

export interface ProfileData {
  email: string;
  display_name: string;
  kind: "student" | "staff";
  admission_year: number | null;
  department: string;
  gender: GenderEnum;
}

export default function ProfileClient({
  initialProfile,
  initialError,
}: {
  initialProfile: ProfileData | null;
  initialError?: string | null;
}) {
  const router = useRouter();
  const [profile, setProfile] = useState<ProfileData | null>(initialProfile);
  const [displayName, setDisplayName] = useState(initialProfile?.display_name || "");
  const [gender, setGender] = useState<GenderEnum>(initialProfile?.gender || "prefer_not_to_say");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [success, setSuccess] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(false);

    try {
      const result = await updateOwnProfileAction({ displayName, gender });
      if (!result.success) {
        setError(result.error);
        return;
      }

      setProfile((prev) =>
        prev
          ? {
              ...prev,
              display_name: result.displayName,
              gender,
            }
          : null,
      );

      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch {
      setError("An unexpected error occurred.");
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
      router.replace("/login");
  };

  if (!profile) {
    return (
      <main className="flex h-dvh items-center justify-center bg-[#f4f7f5] p-4 text-sm text-[#112217] dark:bg-[#08150e] dark:text-[#f4fbf6]">
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          {error ?? "Failed to load profile."}
        </p>
      </main>
    );
  }

  return (
    <main className="relative flex h-dvh items-center justify-center overflow-hidden bg-[#f4f7f5] p-3 text-[#112217] dark:bg-[#08150e] dark:text-[#f4fbf6] sm:p-5">
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-28 h-80 w-80 rounded-full bg-[#d8f3dc]/70 blur-3xl dark:bg-[#2d6a4f]/20" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -right-20 h-96 w-96 rounded-full bg-[#c9e7d2]/60 blur-3xl dark:bg-[#52b788]/10" />
      <form
        onSubmit={handleSave}
        className="relative grid max-h-full w-full max-w-4xl grid-cols-1 gap-x-4 gap-y-3 overflow-y-auto rounded-[1.75rem] border border-emerald-200/60 bg-white/75 p-5 shadow-[0_30px_90px_-35px_rgba(10,34,21,0.3)] backdrop-blur-2xl dark:border-emerald-100/10 dark:bg-[#0e2016]/80 sm:grid-cols-2 sm:gap-x-6 sm:gap-y-4 sm:p-8"
      >
        <div className="col-span-full">
          <Link href="/requests" className="mb-5 inline-flex items-center gap-2 rounded-full border border-emerald-300/40 bg-white/45 px-4 py-2 text-sm font-semibold text-[#24553c] shadow-[inset_0_1px_0_rgba(255,255,255,.8)] backdrop-blur-xl transition hover:-translate-y-0.5 hover:border-emerald-400/70 hover:bg-emerald-50/70 hover:shadow-[0_6px_18px_rgba(20,80,52,.12)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-emerald-200/20 dark:bg-emerald-900/25 dark:text-emerald-100 dark:hover:bg-emerald-800/40">
            <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path d="m15 18-6-6 6-6M9 12h12" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
            </svg>
            Back to project hub
          </Link>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#112217] dark:text-[#f4fbf6]">
            Profile Settings
          </h1>
          <p className="mt-1 text-xs text-[#607568] dark:text-[#a5c0b0]">
            Keep your details up to date so the right teammates can find you.
          </p>
        </div>

        {error && (
          <div role="alert" className="col-span-full rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
            {error}
          </div>
        )}
        {success && (
          <div role="status" className="col-span-full rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            Profile updated successfully.
          </div>
        )}

        {/* Email */}
        <div className="col-span-full">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-[#718579] dark:text-[#a5c0b0]">
            College email
          </label>
          <p className="mt-1 truncate rounded-xl border border-[#dce8df] bg-[#f4f7f5] px-3 py-2.5 text-sm font-medium text-[#42594b] dark:border-[#274333] dark:bg-[#14281d] dark:text-[#c8d8ce]">
            {profile?.email}
          </p>
        </div>

        {/* Account Role */}
        <div>
          <label className="block text-xs font-semibold text-[#42594b] dark:text-[#c8d8ce]">
            Account role
          </label>
          <p className="mt-1 rounded-xl border border-[#d7e4db] bg-[#f4f7f5] px-3 py-2.5 text-sm text-[#42594b] dark:border-[#274333] dark:bg-[#14281d] dark:text-[#c8d8ce]">
            {profile?.kind === "staff" ? "Staff / Faculty" : "Student"}
          </p>
        </div>

        {/* Year of Admission (Only for students) */}
        {profile?.kind === "student" && (
          <div>
            <label className="block text-xs font-semibold text-[#42594b] dark:text-[#c8d8ce]">
              Admission year
            </label>
            <p className="mt-1 rounded-xl border border-[#d7e4db] bg-[#f4f7f5] px-3 py-2.5 text-sm text-[#42594b] dark:border-[#274333] dark:bg-[#14281d] dark:text-[#c8d8ce]">
              {profile.admission_year ? `Batch ${profile.admission_year}` : "Not specified"}
            </p>
          </div>
        )}

        {/* Department is derived from the verified institutional email. */}
        <div>
          <label className="block text-xs font-semibold text-[#42594b] dark:text-[#c8d8ce]">
            Department
          </label>
          <p className="mt-1 rounded-xl border border-[#d7e4db] bg-[#f4f7f5] px-3 py-2.5 text-sm text-[#42594b] dark:border-[#274333] dark:bg-[#14281d] dark:text-[#c8d8ce]">
            {profile?.department
              ? collegeConfig.departments[profile.department.toLowerCase()] || profile.department
              : "Not specified"}
          </p>
        </div>

        {/* Display Name */}
        <div>
          <label htmlFor="profileDisplayName" className="block text-xs font-semibold text-[#42594b] dark:text-[#c8d8ce]">
            Display name
          </label>
          <input
            id="profileDisplayName"
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={100}
            required
            className="mt-1 block w-full rounded-xl border border-[#d7e4db] bg-white px-3 py-2.5 text-sm text-[#112217] outline-none transition focus:border-[#31754b] focus:ring-2 focus:ring-[#31754b]/15 dark:border-[#274333] dark:bg-[#102419] dark:text-[#f4fbf6]"
          />
        </div>

        {/* Gender */}
        <div>
          <label htmlFor="profileGender" className="block text-xs font-semibold text-[#42594b] dark:text-[#c8d8ce]">
            Gender preference
          </label>
          <select
            id="profileGender"
            value={gender}
            onChange={(e) => setGender(e.target.value as GenderEnum)}
            className="mt-1 block w-full rounded-xl border border-[#d7e4db] bg-white px-3 py-2.5 text-sm text-[#112217] outline-none transition focus:border-[#31754b] focus:ring-2 focus:ring-[#31754b]/15 dark:border-[#274333] dark:bg-[#102419] dark:text-[#f4fbf6]"
          >
            {GENDER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="col-span-full flex flex-col-reverse gap-2 border-t border-emerald-900/10 pt-4 sm:flex-row sm:justify-between dark:border-emerald-100/10">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#143d28] px-5 py-2.5 text-sm font-bold text-white shadow-[0_10px_22px_-12px_rgba(20,61,40,0.8)] transition hover:bg-[#1e5338] disabled:cursor-wait disabled:opacity-60 dark:bg-[#2d6a4f] dark:hover:bg-[#3c8061]"
          >
            {saving ? "Saving..." : "Save changes"}
          </button>

          <button
            type="button"
            onClick={handleSignOut}
            className="rounded-xl border border-[#d7e4db] px-4 py-2.5 text-sm font-semibold text-[#52715e] transition hover:bg-[#f4f7f5] dark:border-[#274333] dark:text-[#a5c0b0] dark:hover:bg-[#14281d]"
          >
            Sign out
          </button>
        </div>
      </form>
    </main>
  );
}

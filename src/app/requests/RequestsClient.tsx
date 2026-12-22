"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import { AppShell } from "@/components/layout/AppShell";
import { RequestCard } from "@/components/requests/RequestCard";
import { MyApplicationCard } from "@/components/applications/MyApplicationCard";
import { EmptyState, Skeleton, useToast } from "@/components/ui";
import { getTeamRequestsFeed, getMyTeamRequests, closeTeamRequest } from "@/server/actions/requests";
import { getMyApplicationsAction, type MyApplicationItem } from "@/server/actions/applications";
import { studyLevelToAdmissionYear } from "@/lib/academic-year";
import { collegeConfig } from "../../../college.config";
import type { TeamRequest } from "@/types/database.types";

const CreateRequestModal = dynamic(
  () => import("@/components/requests/CreateRequestModal").then((module) => module.CreateRequestModal),
  { loading: () => <span className="sr-only" role="status">Loading request form</span> },
);
const ApplyModal = dynamic(
  () => import("@/components/applications/ApplyModal").then((module) => module.ApplyModal),
  { loading: () => <span className="sr-only" role="status">Loading application form</span> },
);

export default function RequestsClient({
  initialRequests,
  initialTotal,
  currentUserId: initialUserId,
  currentUserName: initialUserName,
  currentUserDept: initialUserDept,
}: {
  initialRequests: TeamRequest[];
  initialTotal: number;
  currentUserId: string;
  currentUserName: string;
  currentUserDept: string;
}) {
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<"feed" | "mine" | "applications">("feed");
  const [feedRequests, setFeedRequests] = useState<TeamRequest[]>(initialRequests);
  const [feedTotal, setFeedTotal] = useState(initialTotal);
  const [feedPage, setFeedPage] = useState(1);
  const [myRequests, setMyRequests] = useState<TeamRequest[]>([]);
  const [myApplications, setMyApplications] = useState<MyApplicationItem[]>([]);
  const [appFilter, setAppFilter] = useState<"all" | "selected" | "accepted" | "applied" | "waitlisted">("all");
  
  const currentUserId = initialUserId;
  const currentUserName = initialUserName;
  const currentUserDept = initialUserDept;
  const [applyingRequest, setApplyingRequest] = useState<TeamRequest | null>(null);

  const [initialLoading, setInitialLoading] = useState(false);
  const [hasOpenedCreateModal, setHasOpenedCreateModal] = useState(false);

  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [genderFilter, setGenderFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("");
  const [resumeRequiredOnly, setResumeRequiredOnly] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const feedRequestSequence = useRef(0);
  const hasLoadedMineRef = useRef(false);
  const hasLoadedApplicationsRef = useRef(false);
  const skipInitialFeedRefetchRef = useRef(true);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Feed filters and pagination are applied by the database before rows are returned.
  const loadFeed = useCallback(async () => {
    const sequence = ++feedRequestSequence.current;
    setInitialLoading(true);
    try {
      const result = await getTeamRequestsFeed({
        search: debouncedSearch,
        department: departmentFilter,
        year: yearFilter === "all" ? undefined : Number(yearFilter),
        gender: genderFilter === "all" ? undefined : genderFilter as "female" | "male",
        tag: tagFilter.trim() || undefined,
        resumeRequired: resumeRequiredOnly || undefined,
        page: feedPage,
      });
      if (sequence !== feedRequestSequence.current) return;
      if (result.success && result.data) {
        setFeedRequests(result.data.requests);
        setFeedTotal(result.data.total);
      } else {
        showToast({
          type: "error",
          title: "Could not load project feed",
          description: result.error || "Please try again.",
        });
      }
    } finally {
      if (sequence === feedRequestSequence.current) setInitialLoading(false);
    }
  }, [
    debouncedSearch,
    departmentFilter,
    yearFilter,
    genderFilter,
    tagFilter,
    resumeRequiredOnly,
    feedPage,
    showToast,
  ]);

  // Load user's own requests & applications
  const loadMineAndApps = useCallback(async () => {
    const [mineRes, appsRes] = await Promise.all([
      getMyTeamRequests(),
      getMyApplicationsAction(),
    ]);
    if (mineRes.success && mineRes.data) {
      setMyRequests(mineRes.data);
      hasLoadedMineRef.current = true;
    }
    if (appsRes.success && appsRes.data) {
      setMyApplications(appsRes.data);
      hasLoadedApplicationsRef.current = true;
    }
  }, []);

  // Skip the first filter effect because the server already supplied page one.
  useEffect(() => {
    if (skipInitialFeedRefetchRef.current) {
      skipInitialFeedRefetchRef.current = false;
      return;
    }
    if (activeTab === "feed") loadFeed();
  }, [activeTab, debouncedSearch, loadFeed]);

  // Load the larger private lists only if the user opens those tabs.
  useEffect(() => {
    if (activeTab === "mine" && !hasLoadedMineRef.current) {
      hasLoadedMineRef.current = true;
      setInitialLoading(true);
      getMyTeamRequests()
        .then((res) => {
          if (res.success && res.data) setMyRequests(res.data);
        })
        .finally(() => setInitialLoading(false));
    }
    if (activeTab === "applications" && !hasLoadedApplicationsRef.current) {
      hasLoadedApplicationsRef.current = true;
      setInitialLoading(true);
      getMyApplicationsAction()
        .then((res) => {
          if (res.success && res.data) setMyApplications(res.data);
        })
        .finally(() => setInitialLoading(false));
    }
  }, [activeTab]);

  const handleCloseRequest = async (id: string) => {
    const res = await closeTeamRequest(id);
    if (res.success) {
      showToast({
        type: "success",
        title: "Request Closed",
        description: "The request is closed. A room is created when accepted team members exist.",
      });
      loadMineAndApps();
      loadFeed();
    } else {
      showToast({
        type: "error",
        title: "Failed to Close",
        description: res.error || "Could not close request.",
      });
    }
  };

  const handleCreated = (newReq: TeamRequest) => {
    setMyRequests((prev) => [newReq, ...prev]);
    hasLoadedMineRef.current = true;
  };

  const openCreateModal = () => {
    setHasOpenedCreateModal(true);
    setIsModalOpen(true);
  };

  // Filtered applications list
  const filteredApplications = myApplications.filter((app) => {
    if (appFilter === "all") return true;
    return app.status === appFilter;
  });

  const selectedInvitesCount = myApplications.filter((a) => a.status === "selected").length;
  const acceptedMembersCount = myApplications.filter((a) => a.status === "accepted").length;

  return (
    <AppShell userName={currentUserName} userDepartment={currentUserDept}>
      <div className="space-y-6 text-left">
        <div className="space-y-6">
          {/* Aesthetic Hero Banner */}
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-[#e5eee8] via-[#dceae1] to-[#d2e5d9] dark:from-[#102419] dark:via-[#0c1f15] dark:to-[#091810] border border-[#d1e0d6] dark:border-[#1d3d2a] p-6 sm:p-8 flex flex-col md:flex-row items-center justify-between gap-6 shadow-[0_4px_20px_-4px_rgba(10,34,21,0.06)]">
            <div className="space-y-3 z-10 max-w-md text-left">
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0a2215] dark:text-[#f4fbf6]">
                Hello, {currentUserName.split(" ")[0]}!
              </h2>
              <p className="text-xs sm:text-sm font-medium text-[#3b5445] dark:text-[#a5c0b0] leading-relaxed">
                {selectedInvitesCount > 0
                  ? `🎉 You have ${selectedInvitesCount} pending team invitation${selectedInvitesCount > 1 ? "s" : ""} waiting for your response!`
                  : "Track all your submitted applications, team invites, and project rooms in one place."}
              </p>
              <div className="pt-2 flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-2 bg-[#0a2215] hover:bg-[#143d28] text-white text-xs sm:text-sm font-bold px-5 py-2.5 rounded-full shadow-md transition-all hover:scale-105 cursor-pointer"
                >
                  <span>Create Request</span>
                  <span>&rarr;</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab(activeTab === "applications" ? "feed" : "applications")}
                  className={`text-xs font-bold px-4 py-2 rounded-full border transition-all cursor-pointer ${
                    activeTab === "applications"
                      ? "bg-[#0a2215] text-white border-[#0a2215]"
                      : "text-[#143d28] dark:text-[#86efac] border-[#143d28]/20 dark:border-[#86efac]/30 hover:bg-white/40 dark:hover:bg-white/5"
                  }`}
                >
                  {activeTab === "applications" ? "Browse Open Feed" : `View My Applications (${myApplications.length})`}
                </button>
              </div>
            </div>

            {/* Banner Right Image */}
            <div
              className="relative w-full md:w-56 h-36 md:h-36 rounded-2xl overflow-hidden shadow-md flex-shrink-0 border border-white/60 dark:border-white/10"
              style={{ position: "relative", width: "min(100%, 14rem)", height: "9rem", overflow: "hidden" }}
            >
              <Image
                src="/images/banner-workspace.svg"
                alt="Student study workspace"
                width={800}
                height={520}
                className="object-cover"
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
                priority
              />
            </div>
          </div>

          {/* Main Dashboard Tabs: Feed | My Requests | My Applications */}
          <div className="flex items-center justify-between gap-4 border-b border-[#e3eae5] dark:border-[#1a3525] pb-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setActiveTab("feed")}
                className={`px-4 py-2 rounded-2xl text-xs sm:text-sm font-extrabold transition-all cursor-pointer flex items-center gap-2 ${
                  activeTab === "feed"
                    ? "bg-[#0a2215] text-white shadow-sm"
                    : "text-[#42594b] dark:text-[#a0b8aa] hover:bg-[#f4f7f5] dark:hover:bg-[#14281d]"
                }`}
              >
                <span>Explore Projects</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  activeTab === "feed" ? "bg-white/20 text-white" : "bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400"
                }`}>
                  {feedRequests.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("applications")}
                className={`px-4 py-2 rounded-2xl text-xs sm:text-sm font-extrabold transition-all cursor-pointer flex items-center gap-2 ${
                  activeTab === "applications"
                    ? "bg-[#0a2215] text-white shadow-sm"
                    : "text-[#42594b] dark:text-[#a0b8aa] hover:bg-[#f4f7f5] dark:hover:bg-[#14281d]"
                }`}
              >
                <span>My Applications</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  selectedInvitesCount > 0
                    ? "bg-emerald-500 text-white animate-pulse"
                    : activeTab === "applications"
                    ? "bg-white/20 text-white"
                    : "bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400"
                }`}>
                  {myApplications.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("mine")}
                className={`px-4 py-2 rounded-2xl text-xs sm:text-sm font-extrabold transition-all cursor-pointer flex items-center gap-2 ${
                  activeTab === "mine"
                    ? "bg-[#0a2215] text-white shadow-sm"
                    : "text-[#42594b] dark:text-[#a0b8aa] hover:bg-[#f4f7f5] dark:hover:bg-[#14281d]"
                }`}
              >
                <span>My Created Requests</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  activeTab === "mine" ? "bg-white/20 text-white" : "bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400"
                }`}>
                  {myRequests.length}
                </span>
              </button>
            </div>

            {/* Quick action info */}
            {activeTab === "applications" && selectedInvitesCount > 0 && (
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-ping" />
                {selectedInvitesCount} Action Required
              </span>
            )}
          </div>

        {/* Search belongs with the Explore Projects tab, not the page header. */}
        {activeTab === "feed" && (
          <div className="flex justify-end">
          {activeTab === "feed" && (
            <label className="relative block w-full sm:max-w-md">
              <span className="sr-only">Search projects, skills, or roles</span>
              <svg className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#7a9485]" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setFeedPage(1);
                }}
                placeholder="Search projects, skills, or roles"
                className="w-full rounded-2xl border border-[#d7e4db] bg-white py-3 pl-12 pr-4 text-sm text-[#112217] shadow-sm placeholder:text-[#82978a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2d6a4f] dark:border-[#274333] dark:bg-[#0e2016] dark:text-[#f4fbf6] dark:focus-visible:ring-[#74c69d]"
              />
            </label>
          )}
          </div>
        )}

        {activeTab === "feed" && (
          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#d7e4db] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-[#274333] dark:bg-[#0e2016]">
            <label className="block text-xs font-semibold text-[#42594b] dark:text-[#a0b8aa]">
              Department
              <select
                value={departmentFilter}
                onChange={(event) => {
                  setDepartmentFilter(event.target.value);
                  setFeedPage(1);
                }}
                className="mt-1 block w-full rounded-xl border border-[#d7e4db] bg-white px-3 py-2 text-sm dark:border-[#274333] dark:bg-[#102419] dark:text-[#f4fbf6]"
              >
                <option value="all">All departments</option>
                {Object.entries(collegeConfig.departments || {}).map(([code, name]) => (
                  <option key={code} value={code}>{name}</option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-[#42594b] dark:text-[#a0b8aa]">
              Applicant year
              <select
                value={yearFilter}
                onChange={(event) => {
                  setYearFilter(event.target.value);
                  setFeedPage(1);
                }}
                className="mt-1 block w-full rounded-xl border border-[#d7e4db] bg-white px-3 py-2 text-sm dark:border-[#274333] dark:bg-[#102419] dark:text-[#f4fbf6]"
              >
                <option value="all">Any year</option>
                {Array.from({ length: collegeConfig.courseYears }, (_, index) => {
                  const level = index + 1;
                  const admissionYear = studyLevelToAdmissionYear(level);
                  return <option key={admissionYear} value={admissionYear}>{level}{level === 1 ? "st" : level === 2 ? "nd" : level === 3 ? "rd" : "th"} year</option>;
                })}
              </select>
            </label>

            <label className="block text-xs font-semibold text-[#42594b] dark:text-[#a0b8aa]">
              Eligible gender
              <select
                value={genderFilter}
                onChange={(event) => {
                  setGenderFilter(event.target.value);
                  setFeedPage(1);
                }}
                className="mt-1 block w-full rounded-xl border border-[#d7e4db] bg-white px-3 py-2 text-sm dark:border-[#274333] dark:bg-[#102419] dark:text-[#f4fbf6]"
              >
                <option value="all">Any gender</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </select>
            </label>

            <label className="block text-xs font-semibold text-[#42594b] dark:text-[#a0b8aa]">
              Skill/tag
              <input
                value={tagFilter}
                onChange={(event) => {
                  setTagFilter(event.target.value);
                  setFeedPage(1);
                }}
                placeholder="e.g. React"
                className="mt-1 block w-full rounded-xl border border-[#d7e4db] bg-white px-3 py-2 text-sm dark:border-[#274333] dark:bg-[#102419] dark:text-[#f4fbf6]"
              />
            </label>

            <div className="flex items-end justify-between gap-3 sm:col-span-2 lg:col-span-4">
              <label className="flex items-center gap-2 pb-2 text-xs font-semibold text-[#42594b] dark:text-[#a0b8aa]">
                <input
                  type="checkbox"
                  checked={resumeRequiredOnly}
                  onChange={(event) => {
                    setResumeRequiredOnly(event.target.checked);
                    setFeedPage(1);
                  }}
                  className="h-4 w-4 accent-[#2d6a4f]"
                />
                Resume required
              </label>
              <button
                type="button"
                onClick={() => {
                  setSearchTerm("");
                  setDepartmentFilter("all");
                  setYearFilter("all");
                  setGenderFilter("all");
                  setTagFilter("");
                  setResumeRequiredOnly(false);
                  setFeedPage(1);
                }}
                className="pb-2 text-xs font-semibold text-[#2d6a4f] hover:underline dark:text-[#74c69d]"
              >
                Clear filters
              </button>
            </div>
          </div>
        )}

          {activeTab === "applications" && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1 bg-white dark:bg-[#0e2016] p-3 rounded-2xl border border-[#e3eae5] dark:border-[#1a3525] shadow-xs">
              {(
                [
                  { key: "all", label: "All Statuses", count: myApplications.length },
                  { key: "selected", label: "Invites Received", count: selectedInvitesCount },
                  { key: "accepted", label: "Accepted Teams", count: acceptedMembersCount },
                  { key: "applied", label: "Under Review", count: myApplications.filter((a) => a.status === "applied").length },
                  { key: "waitlisted", label: "Waitlisted", count: myApplications.filter((a) => a.status === "waitlisted").length },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setAppFilter(tab.key)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
                    appFilter === tab.key
                      ? "bg-[#0a2215] text-white shadow-sm"
                      : "bg-[#f4f7f5] dark:bg-[#14281d] text-[#42594b] dark:text-[#a0b8aa] hover:bg-[#e8f1ec] dark:hover:bg-[#1a3526]"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                    appFilter === tab.key ? "bg-white/20 text-white" : "bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400"
                  }`}>
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Cards Feed Grid / Applications Grid */}
          {initialLoading ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="bg-white dark:bg-[#0e2016] p-6 rounded-3xl border border-[#e3eae5] dark:border-[#1a3525] space-y-4 shadow-sm"
                >
                  <div className="flex gap-2">
                    <Skeleton className="h-6 w-24 rounded-full" />
                    <Skeleton className="h-6 w-16 rounded-full" />
                  </div>
                  <Skeleton className="h-6 w-3/4 rounded-lg" />
                  <Skeleton className="h-16 w-full rounded-2xl" />
                  <div className="flex justify-between items-center pt-2">
                    <Skeleton className="h-8 w-24 rounded-full" />
                    <Skeleton className="h-8 w-20 rounded-full" />
                  </div>
                </div>
              ))}
            </div>
          ) : activeTab === "applications" ? (
            filteredApplications.length > 0 ? (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
                {filteredApplications.map((app) => (
                  <MyApplicationCard
                    key={app.id}
                    application={app}
                    onRefresh={loadMineAndApps}
                  />
                ))}
              </div>
            ) : (
              <EmptyState
                title={
                  appFilter !== "all"
                    ? `No ${appFilter.toUpperCase()} Applications`
                    : "You Haven't Applied to Any Projects Yet"
                }
                description={
                  appFilter !== "all"
                    ? `You currently have no submitted applications in the "${appFilter}" status.`
                    : "Browse open projects on the feed and apply with your skills and resume to collaborate in project rooms."
                }
                action={
                  <button
                    type="button"
                    onClick={() => setActiveTab("feed")}
                    className="bg-[#0a2215] hover:bg-[#143d28] text-white font-bold text-xs px-5 py-2.5 rounded-full shadow-md transition-all cursor-pointer"
                  >
                    Explore Open Projects &rarr;
                  </button>
                }
                className="bg-white dark:bg-[#0e2016] p-12 rounded-3xl border border-[#e3eae5] dark:border-[#1a3525]"
              />
            )
          ) : (activeTab === "feed" ? feedRequests : myRequests).length > 0 ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
              {(activeTab === "feed" ? feedRequests : myRequests).map((req) => (
                <RequestCard
                  key={req.id}
                  request={req}
                  isLead={activeTab === "mine"}
                  currentUserId={currentUserId}
                  onClose={handleCloseRequest}
                  onApply={(id) => {
                    const targetReq = (activeTab === "feed" ? feedRequests : myRequests).find((r) => r.id === id);
                    if (targetReq) setApplyingRequest(targetReq);
                  }}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              title={activeTab === "feed" ? "No Matching Projects Found" : "You Have No Open Requests"}
              description={
                activeTab === "feed"
                  ? "There are currently no active team requests matching your filter criteria. Try clearing search or create a new request!"
                  : "Post an open request for your project to attract matching teammates from your college."
              }
              action={
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="bg-[#0a2215] hover:bg-[#143d28] text-white font-bold text-xs px-5 py-2.5 rounded-full shadow-md transition-all cursor-pointer"
                >
                  Create Request
                </button>
              }
              className="bg-white dark:bg-[#0e2016] p-12 rounded-3xl border border-[#e3eae5] dark:border-[#1a3525]"
            />
          )}
        </div>

        {activeTab === "feed" && feedTotal > 12 && (
          <nav aria-label="Project feed pages" className="flex items-center justify-between gap-4">
            <p className="text-xs text-[#52715e] dark:text-[#a5c0b0]" aria-live="polite">
              Showing {(feedPage - 1) * 12 + 1}–{Math.min(feedPage * 12, feedTotal)} of {feedTotal} projects
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFeedPage((page) => Math.max(1, page - 1))}
                disabled={feedPage === 1 || initialLoading}
                className="rounded-xl border border-[#d7e4db] px-3 py-2 text-xs font-semibold disabled:opacity-50 dark:border-[#274333]"
              >
                Previous
              </button>
              <span className="text-xs text-[#52715e] dark:text-[#a5c0b0]">
                Page {feedPage} of {Math.ceil(feedTotal / 12)}
              </span>
              <button
                type="button"
                onClick={() => setFeedPage((page) => page + 1)}
                disabled={feedPage >= Math.ceil(feedTotal / 12) || initialLoading}
                className="rounded-xl border border-[#d7e4db] px-3 py-2 text-xs font-semibold disabled:opacity-50 dark:border-[#274333]"
              >
                Next
              </button>
            </div>
          </nav>
        )}

        {/* Create Request Modal */}
        {hasOpenedCreateModal && (
          <CreateRequestModal
            isOpen={isModalOpen}
            onClose={() => setIsModalOpen(false)}
            onSuccess={handleCreated}
          />
        )}

        {/* Apply Modal */}
        {applyingRequest && (
          <ApplyModal
            isOpen={Boolean(applyingRequest)}
            onClose={() => setApplyingRequest(null)}
            request={applyingRequest}
            onSuccess={() => {
              void loadMineAndApps();
              setActiveTab("applications");
              showToast({
                type: "success",
                title: "Application Submitted! 🎉",
                description: "Your application is now visible under 'My Applications'.",
              });
            }}
          />
        )}
      </div>
    </AppShell>
  );
}


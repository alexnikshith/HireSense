"use client";

import { useState, useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search, MapPin, Briefcase, DollarSign, ExternalLink, Zap,
  CheckCircle2, Loader2, RefreshCw, Globe, Building2, Mail,
  X, FileText, ShieldCheck, AlertCircle, Sparkles
} from "lucide-react";
import { getApiBaseUrl } from "@/lib/api";

interface ApplyOption {
  publisher: string;
  link: string;
  is_direct: boolean;
}

interface JobItem {
  id: string;
  title: string;
  company: string;
  location: string;
  country: string;
  salary: string;
  type: string;
  remote: boolean;
  posted: string;
  description: string;
  highlights?: {
    Qualifications?: string[];
    Responsibilities?: string[];
  };
  apply_link: string;
  source_portal: string;
  portal_type: string;
  is_direct_portal: boolean;
  apply_options: ApplyOption[];
  logo: string;
  match: number | null;
  matched_skills?: string[];
}

export default function JobHuntPage() {
  const [roleQuery, setRoleQuery] = useState("");
  const [countryFilter, setCountryFilter] = useState("IN");
  const [locationQuery, setLocationQuery] = useState("");
  const [jobTypeFilter, setJobTypeFilter] = useState("ALL");
  const [portalFilter, setPortalFilter] = useState<"ALL" | "DIRECT">("ALL");
  const [remoteOnly, setRemoteOnly] = useState(false);

  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [appliedJobIds, setAppliedJobIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [searchMeta, setSearchMeta] = useState<{ total: number; direct_portal_count: number; elapsed_ms: number } | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);

  // Job Detail & Real Application Modal state
  const [selectedJob, setSelectedJob] = useState<JobItem | null>(null);
  const [candidateName, setCandidateName] = useState("");
  const [candidateEmail, setCandidateEmail] = useState("");
  const [selectedResume, setSelectedResume] = useState("");
  const [resumesList, setResumesList] = useState<any[]>([]);
  const [coverNote, setCoverNote] = useState("");
  const [sendEmailReceipt, setSendEmailReceipt] = useState(true);
  const [submittingApp, setSubmittingApp] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState<{
    type: "success" | "warning" | "error";
    title: string;
    message: string;
    needsGoogleReauth?: boolean;
  } | null>(null);

  useEffect(() => {
    const username = localStorage.getItem("user_name") || "";
    setCandidateName(localStorage.getItem("user_full_name") || username);
    setCandidateEmail(localStorage.getItem("user_email") || localStorage.getItem("auth_email") || "");

    const storedResumes = localStorage.getItem("user_resumes_list");
    if (storedResumes) {
      const parsed = JSON.parse(storedResumes);
      setResumesList(parsed);
      if (parsed.length > 0) {
        setSelectedResume(parsed[0].filename || parsed[0].name || "");
      }
    }

    const storedIds = localStorage.getItem(`user_applied_job_ids_${username}`);
    if (storedIds) {
      setAppliedJobIds(JSON.parse(storedIds));
    }
  }, []);

  const fetchJobs = async (pageNumber = 1, overrideRole?: string) => {
    setLoading(true);
    if (pageNumber === 1) setError("");
    try {
      const username = localStorage.getItem("user_name") || "";
      const q = (overrideRole !== undefined ? overrideRole : roleQuery).trim() || "software engineer";
      const params = new URLSearchParams({
        query: q,
        country: countryFilter,
        location: locationQuery.trim(),
        job_type: jobTypeFilter,
        portal_filter: portalFilter,
        page: String(pageNumber),
        username,
      });

      const res = await fetch(`${getApiBaseUrl()}/api/jobs?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to fetch jobs");

      const incoming: JobItem[] = Array.isArray(data.data) ? data.data : [];
      setHasMore(incoming.length >= 8);
      if (data.meta) setSearchMeta(data.meta);

      if (pageNumber === 1) {
        setJobs(incoming);
      } else {
        setJobs((prev) => {
          const existingIds = new Set(prev.map((j) => j.id));
          return [...prev, ...incoming.filter((j) => !existingIds.has(j.id))];
        });
      }
    } catch (err: any) {
      setError(err.message || "Failed to load jobs.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    fetchJobs(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countryFilter]);

  // Instant 0ms local filtering on top of fetched results
  const filteredJobs = useMemo(() => {
    const roleTerms = roleQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const locLower = locationQuery.trim().toLowerCase();

    return jobs.filter((job) => {
      if (appliedJobIds.includes(job.id)) return false;
      if (portalFilter === "DIRECT" && !job.is_direct_portal) return false;
      if (remoteOnly && !job.remote && !job.location.toLowerCase().includes("remote")) return false;

      if (roleTerms.length > 0) {
        const hay = `${job.title} ${job.company} ${job.source_portal} ${job.description.slice(0, 300)}`.toLowerCase();
        if (!roleTerms.every((t) => hay.includes(t))) return false;
      }

      if (locLower && !job.location.toLowerCase().includes(locLower)) {
        return false;
      }

      if (jobTypeFilter !== "ALL") {
        const cleanType = job.type.toLowerCase().replace(/[\s-]/g, "");
        if (jobTypeFilter === "FULLTIME" && !cleanType.includes("fulltime")) return false;
        if (jobTypeFilter === "PARTTIME" && !cleanType.includes("parttime")) return false;
        if (jobTypeFilter === "CONTRACTOR" && !cleanType.includes("contract")) return false;
        if (jobTypeFilter === "INTERN" && !cleanType.includes("intern")) return false;
      }

      return true;
    });
  }, [jobs, appliedJobIds, roleQuery, locationQuery, jobTypeFilter, portalFilter, remoteOnly]);

  const handleOpenPortalAndApply = async (job: JobItem, portalLink?: string, portalLabel?: string) => {
    const targetUrl = portalLink || job.apply_link;
    if (targetUrl) {
      window.open(targetUrl, "_blank", "noopener,noreferrer");
    }

    setSubmittingApp(true);
    setApplyFeedback(null);

    try {
      const username = localStorage.getItem("user_name") || "default";
      const res = await fetch(`${getApiBaseUrl()}/api/applications/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          job_id: job.id,
          title: job.title,
          company: job.company,
          location: job.location,
          salary: job.salary,
          job_type: job.type,
          apply_link: targetUrl,
          source_portal: portalLabel || job.source_portal,
          logo: job.logo,
          candidate_name: candidateName || username,
          candidate_email: candidateEmail,
          resume_filename: selectedResume,
          cover_note: coverNote,
          send_email: sendEmailReceipt,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to record application");

      // Sync local cache with DB response
      const updatedIds = Array.from(new Set([...appliedJobIds, job.id]));
      setAppliedJobIds(updatedIds);
      localStorage.setItem(`user_applied_job_ids_${username}`, JSON.stringify(updatedIds));

      const existingAppsRaw = localStorage.getItem(`user_applied_jobs_list_${username}`);
      const existingApps = existingAppsRaw ? JSON.parse(existingAppsRaw) : [];
      if (data.application && !existingApps.some((a: any) => a.id === data.application.id)) {
        localStorage.setItem(
          `user_applied_jobs_list_${username}`,
          JSON.stringify([data.application, ...existingApps])
        );
      }

      const emailInfo = data.email || {};
      const companyConfirmed = Boolean(data.application?.company_confirmed);

      if (emailInfo.sent) {
        setApplyFeedback({
          type: "success",
          title: "Application Logged & Confirmation Emailed",
          message: `${emailInfo.message} Company status: ${
            companyConfirmed
              ? "Confirmed by company email."
              : "Awaiting company receipt (real-time inbox tracker is now watching for replies)."
          }`,
        });
      } else {
        setApplyFeedback({
          type: "warning",
          title: "Application Logged in Real-Time Tracker",
          message: emailInfo.message || "Saved to your Applications CRM.",
          needsGoogleReauth: Boolean(emailInfo.needs_gmail_reauth),
        });
      }
    } catch (err: any) {
      setApplyFeedback({
        type: "error",
        title: "Application Tracking Error",
        message: err.message || "Could not save application.",
      });
    } finally {
      setSubmittingApp(false);
    }
  };

  const getLocationPlaceholder = () => {
    switch (countryFilter) {
      case "IN":
        return "Bangalore, Hyderabad, Pune...";
      case "US":
        return "San Francisco, New York, Remote...";
      case "GB":
        return "London, Manchester...";
      case "CA":
        return "Toronto, Vancouver...";
      case "AU":
        return "Sydney, Melbourne...";
      default:
        return "City, state, or Remote...";
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Job Explorer</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Verified roles directly from official company career portals &amp; trusted boards, with instant filtering and real email confirmation.
          </p>
        </div>
        {searchMeta && (
          <div className="flex items-center gap-2 text-xs font-semibold bg-muted/60 px-4 py-2 rounded-full border border-border">
            <ShieldCheck size={14} className="text-emerald-600" />
            <span>{filteredJobs.length} shown ({searchMeta.direct_portal_count} Direct Company Portals) &bull; {searchMeta.elapsed_ms}ms</span>
          </div>
        )}
      </div>

      {/* Fast Filter Panel */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          fetchJobs(1);
        }}
        className="bg-white border border-border p-5 rounded-[2.5rem] shadow-[0_2px_12px_rgba(0,0,0,0.02)] space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-4 flex items-center gap-3 px-4 py-3 bg-muted/40 border border-border rounded-2xl focus-within:border-primary/50 transition-all">
            <Search size={18} className="text-muted-foreground shrink-0" />
            <div className="flex-1">
              <label className="block text-[8px] font-bold text-muted-foreground uppercase tracking-widest leading-none mb-1">Keywords / Role / Company</label>
              <input
                type="text"
                placeholder="e.g. React, Backend, Stripe..."
                value={roleQuery}
                onChange={(e) => setRoleQuery(e.target.value)}
                className="w-full bg-transparent border-none text-foreground text-sm focus:outline-none p-0 font-medium"
              />
            </div>
          </div>

          <div className="md:col-span-2 flex items-center gap-3 px-4 py-3 bg-muted/40 border border-border rounded-2xl focus-within:border-primary/50 transition-all">
            <Globe size={18} className="text-muted-foreground shrink-0" />
            <div className="flex-1">
              <label className="block text-[8px] font-bold text-muted-foreground uppercase tracking-widest leading-none mb-1">Country</label>
              <select
                value={countryFilter}
                onChange={(e) => setCountryFilter(e.target.value)}
                className="w-full bg-transparent border-none text-foreground text-sm focus:outline-none p-0 font-bold cursor-pointer"
              >
                <option value="IN">India</option>
                <option value="US">United States</option>
                <option value="GB">United Kingdom</option>
                <option value="CA">Canada</option>
                <option value="AU">Australia</option>
                <option value="DE">Germany</option>
                <option value="GLOBAL">Global</option>
              </select>
            </div>
          </div>

          <div className="md:col-span-3 flex items-center gap-3 px-4 py-3 bg-muted/40 border border-border rounded-2xl focus-within:border-primary/50 transition-all">
            <MapPin size={18} className="text-muted-foreground shrink-0" />
            <div className="flex-1">
              <label className="block text-[8px] font-bold text-muted-foreground uppercase tracking-widest leading-none mb-1">City / Region</label>
              <input
                type="text"
                placeholder={getLocationPlaceholder()}
                value={locationQuery}
                onChange={(e) => setLocationQuery(e.target.value)}
                className="w-full bg-transparent border-none text-foreground text-sm focus:outline-none p-0 font-medium"
              />
            </div>
          </div>

          <div className="md:col-span-3 flex items-center gap-3 px-4 py-3 bg-muted/40 border border-border rounded-2xl focus-within:border-primary/50 transition-all">
            <Briefcase size={18} className="text-muted-foreground shrink-0" />
            <div className="flex-1">
              <label className="block text-[8px] font-bold text-muted-foreground uppercase tracking-widest leading-none mb-1">Employment Type</label>
              <select
                value={jobTypeFilter}
                onChange={(e) => setJobTypeFilter(e.target.value)}
                className="w-full bg-transparent border-none text-foreground text-sm focus:outline-none p-0 font-bold cursor-pointer"
              >
                <option value="ALL">All Types</option>
                <option value="FULLTIME">Full-time</option>
                <option value="PARTTIME">Part-time</option>
                <option value="CONTRACTOR">Contract</option>
                <option value="INTERN">Internship</option>
              </select>
            </div>
          </div>
        </div>

        {/* Instant Portal / Remote Toggles + Submit */}
        <div className="flex flex-wrap justify-between items-center gap-3 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPortalFilter(portalFilter === "ALL" ? "DIRECT" : "ALL")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                portalFilter === "DIRECT"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                  : "bg-muted/40 text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              <Building2 size={13} />
              Company Career Portals Only
            </button>

            <button
              type="button"
              onClick={() => setRemoteOnly(!remoteOnly)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                remoteOnly
                  ? "bg-primary/10 text-primary border-primary/30"
                  : "bg-muted/40 text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              <Globe size={13} />
              Remote Only
            </button>

            <span className="text-[11px] text-muted-foreground ml-1">
              Instant local filtering; press Enter or Search for live portal refresh.
            </span>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="px-6 py-3 bg-primary text-primary-foreground font-bold rounded-2xl text-xs flex items-center gap-2 hover:opacity-90 transition-all shadow-sm disabled:opacity-50"
          >
            {loading && page === 1 ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            Search Verified Portals
          </button>
        </div>
      </form>

      {error && (
        <div className="p-4 bg-red-50 text-red-600 rounded-[1.5rem] border border-red-200 text-xs flex items-center gap-2">
          <AlertCircle size={16} /> Error loading jobs: {error}
        </div>
      )}

      {/* Loading */}
      {loading && page === 1 && (
        <div className="flex flex-col items-center justify-center py-24 text-primary gap-3">
          <Loader2 size={40} className="animate-spin" />
          <p className="text-sm font-bold animate-pulse text-muted-foreground">Querying official company career portals &amp; verified boards...</p>
        </div>
      )}

      {/* Job Listings */}
      {(!loading || page > 1) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {filteredJobs.map((job) => (
            <div
              key={job.id}
              className="bg-white border border-border rounded-[2rem] p-6 hover:shadow-lg transition-all flex flex-col justify-between group"
            >
              <div>
                <div className="flex justify-between items-start gap-3 mb-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-muted border border-border flex items-center justify-center overflow-hidden p-2 shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={job.logo || "https://cdn-icons-png.flaticon.com/512/2092/2092663.png"}
                        alt={job.company}
                        className="w-full h-full object-contain"
                        onError={(e) => (e.currentTarget.src = "https://cdn-icons-png.flaticon.com/512/2092/2092663.png")}
                      />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-bold text-base text-foreground group-hover:text-primary transition-colors leading-snug line-clamp-2">
                        {job.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <p className="text-muted-foreground text-xs font-semibold">{job.company}</p>
                        {job.is_direct_portal ? (
                          <span className="inline-flex items-center text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full text-[10px] font-bold">
                            <Building2 size={10} className="mr-1" /> Official Career Portal
                          </span>
                        ) : (
                          <span className="inline-flex items-center text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full text-[10px] font-bold">
                            <CheckCircle2 size={10} className="mr-1" /> {job.source_portal}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col items-end shrink-0">
                    {job.match !== null ? (
                      <div
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 ${
                          job.match >= 75
                            ? "bg-green-50 text-green-700 border border-green-200"
                            : "bg-amber-50 text-amber-700 border border-amber-200"
                        }`}
                      >
                        <Zap size={10} /> {job.match}% Skill Match
                      </div>
                    ) : (
                      <div className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-muted text-muted-foreground border border-border">
                        Verified
                      </div>
                    )}
                    <p className="text-[10px] text-muted-foreground mt-2">{job.posted}</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 mb-3">
                  <div className="px-2.5 py-1 bg-muted/60 rounded-lg text-[10px] font-bold text-muted-foreground flex items-center gap-1">
                    <MapPin size={10} /> {job.location}
                  </div>
                  <div className="px-2.5 py-1 bg-muted/60 rounded-lg text-[10px] font-bold text-muted-foreground flex items-center gap-1">
                    <DollarSign size={10} /> {job.salary}
                  </div>
                  <div className="px-2.5 py-1 bg-muted/60 rounded-lg text-[10px] font-bold text-muted-foreground flex items-center gap-1">
                    <Briefcase size={10} /> {job.type}
                  </div>
                </div>

                {job.description && (
                  <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed mb-3">
                    {job.description}
                  </p>
                )}

                {job.matched_skills && job.matched_skills.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {job.matched_skills.slice(0, 4).map((sk) => (
                      <span key={sk} className="px-2 py-0.5 bg-primary/5 text-primary border border-primary/15 rounded text-[10px] font-semibold">
                        {sk}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex gap-2.5 mt-4 pt-4 border-t border-border">
                <button
                  onClick={() => {
                    setSelectedJob(job);
                    setApplyFeedback(null);
                  }}
                  className="flex-1 py-2.5 bg-foreground text-background font-bold rounded-xl text-xs flex items-center justify-center gap-2 hover:bg-foreground/90 transition-all"
                >
                  View Details &amp; Apply
                </button>
                <a
                  href={job.apply_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Open ${job.source_portal}`}
                  className="px-3.5 py-2.5 bg-muted text-foreground rounded-xl hover:bg-muted/80 transition-all flex items-center justify-center gap-1.5 text-xs font-semibold"
                >
                  Portal <ExternalLink size={14} />
                </a>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Load More */}
      {(!loading || page > 1) && filteredJobs.length > 0 && hasMore && (
        <div className="flex justify-center pt-4">
          <button
            onClick={() => {
              const nextPage = page + 1;
              setPage(nextPage);
              fetchJobs(nextPage);
            }}
            disabled={loading}
            className="px-8 py-3 bg-muted text-foreground font-bold rounded-2xl text-sm flex items-center gap-2 hover:bg-muted/80 transition-all shadow-sm border border-border disabled:opacity-50"
          >
            {loading && page > 1 ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
            Load More Verified Roles
          </button>
        </div>
      )}

      {!loading && filteredJobs.length === 0 && !error && (
        <div className="text-center py-20 text-muted-foreground">
          <Search size={48} className="mx-auto mb-4 opacity-20" />
          <p className="font-bold text-sm">No matching roles found in current results.</p>
          <p className="text-xs text-muted-foreground mt-1">
            Click &quot;Search Verified Portals&quot; to query live company boards for these exact filters.
          </p>
        </div>
      )}

      {/* Job Details + Real Application & Email Confirmation Modal */}
      <AnimatePresence>
        {selectedJob && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white border border-border rounded-[2rem] max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl p-6 md:p-8 space-y-6"
            >
              <div className="flex justify-between items-start gap-4 border-b border-border pb-4">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                        selectedJob.is_direct_portal
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-blue-50 text-blue-700 border border-blue-200"
                      }`}
                    >
                      {selectedJob.portal_type} &bull; {selectedJob.source_portal}
                    </span>
                  </div>
                  <h2 className="text-2xl font-bold text-foreground">{selectedJob.title}</h2>
                  <p className="text-sm text-muted-foreground font-medium">
                    {selectedJob.company} &bull; {selectedJob.location} &bull; {selectedJob.type}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedJob(null)}
                  className="p-2 rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Job Description & Highlights */}
              <div className="space-y-4">
                {selectedJob.description && (
                  <div className="bg-muted/30 border border-border rounded-2xl p-4 max-h-52 overflow-y-auto text-xs text-foreground leading-relaxed whitespace-pre-line">
                    {selectedJob.description}
                  </div>
                )}

                {selectedJob.apply_options && selectedJob.apply_options.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                      Verified Portal Links
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {selectedJob.apply_options.map((opt, idx) => (
                        <a
                          key={idx}
                          href={opt.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-all ${
                            opt.is_direct
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                              : "bg-muted/40 text-foreground border-border hover:bg-muted"
                          }`}
                        >
                          {opt.is_direct ? <Building2 size={12} /> : <ExternalLink size={12} />}
                          {opt.publisher}
                          <ExternalLink size={11} />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Application Submission + Email Receipt Form */}
              <div className="bg-muted/20 border border-border rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-primary">
                  <Sparkles size={14} /> Apply &amp; Send Email Confirmation
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase text-muted-foreground">Candidate Name</label>
                    <input
                      type="text"
                      value={candidateName}
                      onChange={(e) => setCandidateName(e.target.value)}
                      className="w-full bg-white border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase text-muted-foreground">Confirmation Email</label>
                    <input
                      type="email"
                      value={candidateEmail}
                      onChange={(e) => setCandidateEmail(e.target.value)}
                      placeholder="your.email@gmail.com"
                      className="w-full bg-white border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase text-muted-foreground flex items-center gap-1">
                      <FileText size={11} /> Resume Used
                    </label>
                    <select
                      value={selectedResume}
                      onChange={(e) => setSelectedResume(e.target.value)}
                      className="w-full bg-white border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                    >
                      <option value="">Profile Default Resume</option>
                      {resumesList.map((r, i) => {
                        const rName = r.filename || r.name;
                        return (
                          <option key={i} value={rName}>
                            {rName}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase text-muted-foreground">Application Note (Optional)</label>
                    <input
                      type="text"
                      value={coverNote}
                      onChange={(e) => setCoverNote(e.target.value)}
                      placeholder="Key referral or role note..."
                      className="w-full bg-white border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={sendEmailReceipt}
                    onChange={(e) => setSendEmailReceipt(e.target.checked)}
                    className="rounded border-border"
                  />
                  <Mail size={14} className="text-primary" />
                  <span>
                    Email me complete application details &amp; dual confirmation status (TalentScope + Company Portal tracking)
                  </span>
                </label>

                {applyFeedback && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                      applyFeedback.type === "success"
                        ? "bg-green-50 border-green-200 text-green-800"
                        : applyFeedback.type === "warning"
                        ? "bg-amber-50 border-amber-200 text-amber-800"
                        : "bg-red-50 border-red-200 text-red-700"
                    }`}
                  >
                    <div className="font-bold">{applyFeedback.title}</div>
                    <div>{applyFeedback.message}</div>
                    {applyFeedback.needsGoogleReauth && (
                      <button
                        type="button"
                        onClick={() => {
                          window.location.href = `${getApiBaseUrl()}/api/auth/google/login?next=${encodeURIComponent("/dashboard/job-hunt")}`;
                        }}
                        className="px-3 py-1.5 bg-white border border-amber-300 rounded-lg font-bold text-amber-900 hover:bg-amber-100 transition-all"
                      >
                        Connect / Reconnect Google (Gmail Send &amp; Track)
                      </button>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-3 pt-1">
                  <button
                    type="button"
                    disabled={submittingApp}
                    onClick={() => handleOpenPortalAndApply(selectedJob)}
                    className="flex-1 py-3 bg-primary text-primary-foreground rounded-xl font-bold text-xs flex items-center justify-center gap-2 hover:opacity-90 transition-all disabled:opacity-50"
                  >
                    {submittingApp ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <ExternalLink size={14} />
                    )}
                    Open Company Portal &amp; Confirm Application
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

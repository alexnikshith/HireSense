"use client";

import { motion, AnimatePresence } from "framer-motion";
import {
  Clock, Calendar, CheckCircle2, XCircle, ExternalLink, Trash2,
  Search, Sparkles, Briefcase, Mail, Loader2, RefreshCw, Radio,
  ShieldCheck, History, X, KeyRound
} from "lucide-react";
import { useState, useEffect, useCallback } from "react";
import { getApiBaseUrl, getAuthHeaders } from "@/lib/api";

interface ApplicationEvent {
  id: string;
  stage: string;
  title: string;
  detail: string;
  source: string;
  email_subject?: string;
  email_from?: string;
  created_at: string;
}

interface AppliedJob {
  id: string;
  job_id: string;
  title: string;
  company: string;
  location: string;
  salary: string;
  type: string;
  logo: string;
  apply_link: string;
  source_portal?: string;
  status: "Applied" | "Interviewing" | "Offered" | "Rejected";
  company_confirmed?: boolean;
  appliedAt: string;
  last_synced_at?: string;
  autoUpdated?: boolean;
  status_reason?: string;
  last_email_subject?: string;
  last_email_from?: string;
  email_confirmation_sent?: boolean;
  events?: ApplicationEvent[];
}

export default function ApplicationsPage() {
  const [appliedJobs, setAppliedJobs] = useState<AppliedJob[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingList, setLoadingList] = useState(true);

  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>("");
  const [syncMessage, setSyncMessage] = useState<{ text: string; type: "success" | "error" | "info" } | null>(null);
  const [isEmailConnected, setIsEmailConnected] = useState(false);
  const [selectedApp, setSelectedApp] = useState<AppliedJob | null>(null);

  // IMAP Connect Modal
  const [showImapModal, setShowImapModal] = useState(false);
  const [imapEmail, setImapEmail] = useState("");
  const [imapPassword, setImapPassword] = useState("");
  const [imapServer, setImapServer] = useState("imap.gmail.com");
  const [connectingImap, setConnectingImap] = useState(false);

  const loadApplicationsFromDb = useCallback(async () => {
    const username = localStorage.getItem("user_name") || "";
    if (!username) {
      setLoadingList(false);
      return;
    }

    try {
      const [appsRes, userRes] = await Promise.all([
        fetch(`${getApiBaseUrl()}/api/applications?username=${encodeURIComponent(username)}`),
        fetch(`${getApiBaseUrl()}/api/auth/user?username=${encodeURIComponent(username)}`, {
          headers: getAuthHeaders(),
        }),
      ]);

      if (appsRes.ok) {
        const data = await appsRes.json();
        const apps = data.applications || [];
        setAppliedJobs(apps);
        localStorage.setItem(`user_applied_jobs_list_${username}`, JSON.stringify(apps));
      }

      if (userRes.ok) {
        const uData = await userRes.json();
        const connected = Boolean(uData.google_connected || uData.imap_connected);
        setIsEmailConnected(connected);
        localStorage.setItem("google_connected", uData.google_connected ? "true" : "false");
        localStorage.setItem("imap_connected", uData.imap_connected ? "true" : "false");
      }
    } catch (e) {
      console.error("Failed to load applications:", e);
    } finally {
      setLoadingList(false);
    }
  }, []);

  const handleSyncEmails = useCallback(
    async (silent = false) => {
      const username = localStorage.getItem("user_name") || "";
      if (!username) return;

      if (!silent) setIsSyncing(true);
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/email/sync`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, tracked_companies: [] }),
        });

        const data = await res.json();
        if (!res.ok) {
          if (res.status === 404 || res.status === 401) {
            setIsEmailConnected(false);
            if (!silent) {
              setSyncMessage({ text: data.detail || "Please connect your Google or Email account first.", type: "error" });
            }
            return;
          }
          throw new Error(data.detail || "Failed to sync emails");
        }

        if (Array.isArray(data.applications)) {
          setAppliedJobs(data.applications);
          localStorage.setItem(`user_applied_jobs_list_${username}`, JSON.stringify(data.applications));
        }

        setLastSyncedAt(new Date().toLocaleTimeString());

        if (!silent) {
          const updatesCount = (data.updates || []).length;
          setSyncMessage({
            text: data.message || (updatesCount > 0 ? `Updated ${updatesCount} applications in real time.` : "All statuses are up to date."),
            type: updatesCount > 0 ? "success" : "info",
          });
        }
      } catch (err: any) {
        if (!silent) {
          setSyncMessage({ text: "Error syncing emails: " + err.message, type: "error" });
        }
      } finally {
        if (!silent) {
          setIsSyncing(false);
          setTimeout(() => setSyncMessage(null), 6000);
        }
      }
    },
    []
  );

  useEffect(() => {
    loadApplicationsFromDb();
  }, [loadApplicationsFromDb]);

  // Automatic real-time polling every 30s when email is connected
  useEffect(() => {
    if (!isEmailConnected) return;
    handleSyncEmails(true);
    const interval = setInterval(() => {
      handleSyncEmails(true);
    }, 30000);
    return () => clearInterval(interval);
  }, [isEmailConnected, handleSyncEmails]);

  const deleteApplication = async (id: string) => {
    if (!confirm("Remove this job from your real-time tracking list?")) return;
    const username = localStorage.getItem("user_name") || "";
    try {
      await fetch(`${getApiBaseUrl()}/api/applications/${encodeURIComponent(id)}?username=${encodeURIComponent(username)}`, {
        method: "DELETE",
      });
      const updated = appliedJobs.filter((job) => job.id !== id);
      setAppliedJobs(updated);
      localStorage.setItem(`user_applied_jobs_list_${username}`, JSON.stringify(updated));
      if (selectedApp?.id === id) setSelectedApp(null);
    } catch (e) {
      console.error("Delete failed:", e);
    }
  };

  const handleConnectGoogle = () => {
    window.location.href = `${getApiBaseUrl()}/api/auth/google/login?next=${encodeURIComponent("/dashboard/applications")}`;
  };

  const handleConnectImap = async (e: React.FormEvent) => {
    e.preventDefault();
    const username = localStorage.getItem("user_name") || "";
    setConnectingImap(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/email/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          email_address: imapEmail.trim(),
          app_password: imapPassword.trim(),
          imap_server: imapServer.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Connection failed");
      setIsEmailConnected(true);
      setShowImapModal(false);
      setSyncMessage({ text: data.message, type: "success" });
      handleSyncEmails(false);
    } catch (err: any) {
      setSyncMessage({ text: err.message, type: "error" });
    } finally {
      setConnectingImap(false);
    }
  };

  const stats = {
    applied: appliedJobs.filter((j) => j.status === "Applied").length,
    interviewing: appliedJobs.filter((j) => j.status === "Interviewing").length,
    offered: appliedJobs.filter((j) => j.status === "Offered").length,
    rejected: appliedJobs.filter((j) => j.status === "Rejected").length,
  };

  const filteredJobs = appliedJobs.filter(
    (job) =>
      job.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      job.company.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const renderStatusBadge = (job: AppliedJob) => {
    if (job.status === "Interviewing") {
      return (
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
          <Calendar size={13} /> Interviewing
        </div>
      );
    }
    if (job.status === "Offered") {
      return (
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-green-50 text-green-800 border border-green-200">
          <CheckCircle2 size={13} /> Offered
        </div>
      );
    }
    if (job.status === "Rejected") {
      return (
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-red-50 text-red-700 border border-red-200">
          <XCircle size={13} /> Rejected
        </div>
      );
    }
    return (
      <div className="space-y-1">
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
          <Clock size={13} /> Applied
        </div>
        <div className="text-[10px] font-semibold">
          {job.company_confirmed ? (
            <span className="text-emerald-700 flex items-center gap-1">
              <ShieldCheck size={11} /> Company Confirmed
            </span>
          ) : (
            <span className="text-amber-700">Awaiting Company Email</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Applications CRM</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Automated real-time application tracking powered by live inbox verification — statuses update strictly from verified company emails.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {isEmailConnected ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                <Radio size={12} className="animate-pulse" />
                Real-Time Inbox Tracking Active {lastSyncedAt ? `• Last synced ${lastSyncedAt}` : ""}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full">
                Connect Google or Email App Password to enable automatic live tracking
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleConnectGoogle}
            className="px-4 py-2 bg-muted text-foreground text-xs font-bold rounded-xl border border-border hover:bg-muted/80 transition-all flex items-center gap-2 shadow-sm"
          >
            <Mail size={14} /> {isEmailConnected ? "Reconnect Google" : "Connect Google Account"}
          </button>
          <button
            onClick={() => setShowImapModal(true)}
            className="px-4 py-2 bg-white text-foreground text-xs font-bold rounded-xl border border-border hover:bg-muted/50 transition-all flex items-center gap-2 shadow-sm"
          >
            <KeyRound size={14} /> IMAP Setup
          </button>
          <button
            onClick={() => handleSyncEmails(false)}
            disabled={isSyncing}
            className="px-4 py-2 bg-primary text-primary-foreground text-xs font-bold rounded-xl hover:opacity-90 transition-all flex items-center gap-2 shadow-sm disabled:opacity-50"
          >
            {isSyncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            Sync Now
          </button>
        </div>
      </div>

      <AnimatePresence>
        {syncMessage && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, height: 0 }}
            className={`p-4 rounded-xl border text-sm flex items-center gap-2 ${
              syncMessage.type === "error"
                ? "bg-red-50 border-red-200 text-red-700"
                : syncMessage.type === "success"
                ? "bg-green-50 border-green-200 text-green-700"
                : "bg-blue-50 border-blue-200 text-blue-700"
            }`}
          >
            {syncMessage.type === "error" ? <XCircle size={16} /> : <Sparkles size={16} />}
            {syncMessage.text}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dynamic Stats Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
        {[
          { label: "Applied", val: stats.applied, color: "border-blue-200 bg-blue-50/50 text-blue-700" },
          { label: "Interviewing", val: stats.interviewing, color: "border-amber-200 bg-amber-50/50 text-amber-700" },
          { label: "Offered", val: stats.offered, color: "border-green-200 bg-green-50/50 text-green-700" },
          { label: "Rejected", val: stats.rejected, color: "border-red-200 bg-red-50/50 text-red-700" },
        ].map((s, i) => (
          <div key={i} className={`p-6 rounded-[2rem] border ${s.color} transition-all duration-300`}>
            <p className="text-[10px] font-bold uppercase tracking-widest opacity-80">{s.label}</p>
            <div className="text-4xl font-extrabold mt-2">{s.val}</div>
          </div>
        ))}
      </div>

      {/* Search Bar */}
      <div className="flex gap-4 items-center bg-muted/40 p-2 rounded-2xl border border-border">
        <div className="flex-1 flex items-center gap-3 px-4">
          <Search size={18} className="text-muted-foreground" />
          <input
            type="text"
            placeholder="Search tracked applications..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-transparent border-none py-2 text-sm focus:outline-none text-foreground"
          />
        </div>
      </div>

      {/* Applications Table */}
      <div className="bg-white border border-border rounded-[2.5rem] overflow-hidden shadow-[0_2px_10px_rgba(0,0,0,0.02)]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-border bg-muted/20">
                <th className="px-6 py-5 font-bold uppercase tracking-widest text-muted-foreground text-[10px]">Company &amp; Role</th>
                <th className="px-6 py-5 font-bold uppercase tracking-widest text-muted-foreground text-[10px]">Location &amp; Portal</th>
                <th className="px-6 py-5 font-bold uppercase tracking-widest text-muted-foreground text-[10px]">Applied On</th>
                <th className="px-6 py-5 font-bold uppercase tracking-widest text-muted-foreground text-[10px]">Live Verified Status</th>
                <th className="px-6 py-5 font-bold uppercase tracking-widest text-muted-foreground text-[10px] text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loadingList ? (
                <tr>
                  <td colSpan={5} className="px-8 py-16 text-center text-muted-foreground">
                    <Loader2 className="mx-auto mb-3 animate-spin text-primary" size={32} />
                    <p className="text-xs font-semibold">Loading database application records...</p>
                  </td>
                </tr>
              ) : filteredJobs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-8 py-16 text-center text-muted-foreground">
                    <Briefcase className="mx-auto mb-3 opacity-25" size={40} />
                    <p className="font-medium text-sm text-foreground">No applications found</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Apply to roles under Job Explorer to automatically log and track them in real time.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredJobs.map((job) => (
                  <tr key={job.id} className="border-b border-border hover:bg-muted/10 transition-colors">
                    <td className="px-6 py-5">
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-muted rounded-xl flex items-center justify-center border border-border overflow-hidden p-1.5 shrink-0">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={job.logo || "https://cdn-icons-png.flaticon.com/512/2092/2092663.png"}
                            alt={job.company}
                            className="w-full h-full object-contain"
                            onError={(e) => (e.currentTarget.src = "https://cdn-icons-png.flaticon.com/512/2092/2092663.png")}
                          />
                        </div>
                        <div>
                          <h3 className="font-bold text-foreground text-sm">{job.title}</h3>
                          <p className="text-muted-foreground text-xs">{job.company}</p>
                          <p className="text-[10px] text-muted-foreground font-mono mt-0.5">{job.id}</p>
                        </div>
                      </div>
                    </td>

                    <td className="px-6 py-5">
                      <div className="space-y-1">
                        <p className="text-foreground font-medium text-xs">{job.location}</p>
                        <p className="text-muted-foreground text-[10px] uppercase tracking-wider font-semibold">
                          {job.type} &bull; {job.salary}
                        </p>
                        {job.source_portal && (
                          <p className="text-[10px] text-primary font-semibold">{job.source_portal}</p>
                        )}
                      </div>
                    </td>

                    <td className="px-6 py-5">
                      <div className="text-muted-foreground text-xs font-mono">
                        {job.appliedAt ? new Date(job.appliedAt).toLocaleDateString() : "Recent"}
                      </div>
                      {job.email_confirmation_sent && (
                        <div className="mt-1 text-[10px] font-semibold text-emerald-700 flex items-center gap-1">
                          <Mail size={10} /> Receipt Emailed
                        </div>
                      )}
                    </td>

                    <td className="px-6 py-5">
                      <div className="space-y-1.5">
                        {renderStatusBadge(job)}
                        {job.status_reason && (
                          <p className="text-[11px] text-muted-foreground max-w-[260px] line-clamp-2" title={job.status_reason}>
                            {job.status_reason}
                          </p>
                        )}
                      </div>
                    </td>

                    <td className="px-6 py-5">
                      <div className="flex items-center justify-center gap-2">
                        <button
                          onClick={() => setSelectedApp(job)}
                          title="View real-time tracking timeline"
                          className="px-2.5 py-1.5 text-xs font-bold text-primary bg-primary/5 hover:bg-primary/10 rounded-xl transition-all flex items-center gap-1"
                        >
                          <History size={14} /> Timeline
                        </button>
                        {job.apply_link && (
                          <a
                            href={job.apply_link}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open official portal"
                            className="p-2 text-muted-foreground hover:text-primary hover:bg-muted rounded-xl transition-all"
                          >
                            <ExternalLink size={16} />
                          </a>
                        )}
                        <button
                          onClick={() => deleteApplication(job.id)}
                          title="Delete application"
                          className="p-2 text-muted-foreground hover:text-red-600 hover:bg-red-50 rounded-xl transition-all"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Real-Time Audit Timeline Modal */}
      <AnimatePresence>
        {selectedApp && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white border border-border rounded-[2rem] max-w-xl w-full max-h-[85vh] overflow-y-auto shadow-2xl p-6 md:p-8 space-y-6"
            >
              <div className="flex justify-between items-start border-b border-border pb-4">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-primary">
                    Real-Time Tracking Audit &bull; {selectedApp.id}
                  </span>
                  <h2 className="text-xl font-bold text-foreground mt-1">{selectedApp.title}</h2>
                  <p className="text-xs text-muted-foreground">{selectedApp.company} &bull; {selectedApp.location}</p>
                </div>
                <button
                  onClick={() => setSelectedApp(null)}
                  className="p-2 rounded-xl bg-muted hover:bg-muted/80 text-muted-foreground"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="p-4 rounded-2xl bg-muted/30 border border-border flex items-center justify-between gap-4">
                <div>
                  <div className="text-[10px] font-bold uppercase text-muted-foreground">Current Verified Stage</div>
                  <div className="mt-1">{renderStatusBadge(selectedApp)}</div>
                </div>
                {selectedApp.last_email_subject && (
                  <div className="text-right max-w-[60%]">
                    <div className="text-[10px] font-bold uppercase text-muted-foreground">Latest Matched Email</div>
                    <div className="text-xs font-semibold text-foreground truncate">{selectedApp.last_email_subject}</div>
                    <div className="text-[10px] text-muted-foreground truncate">{selectedApp.last_email_from}</div>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Verification Timeline</h3>
                {(selectedApp.events || []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">No events logged yet.</p>
                ) : (
                  <div className="space-y-3">
                    {selectedApp.events?.map((ev) => (
                      <div key={ev.id} className="p-3.5 rounded-xl border border-border bg-white space-y-1">
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-xs font-bold text-foreground">{ev.title}</span>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            {ev.created_at ? new Date(ev.created_at).toLocaleString() : ""}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">{ev.detail}</p>
                        {ev.email_subject && (
                          <p className="text-[11px] text-primary font-medium pt-1">
                            Email: &quot;{ev.email_subject}&quot; ({ev.email_from})
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* IMAP App Password Modal */}
      <AnimatePresence>
        {showImapModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.form
              onSubmit={handleConnectImap}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white border border-border rounded-[2rem] max-w-md w-full p-6 md:p-8 space-y-5 shadow-2xl"
            >
              <div className="flex justify-between items-center">
                <h3 className="text-lg font-bold text-foreground">Connect Email via App Password</h3>
                <button type="button" onClick={() => setShowImapModal(false)} className="p-1.5 rounded-lg bg-muted">
                  <X size={16} />
                </button>
              </div>
              <p className="text-xs text-muted-foreground">
                Enables both automatic real-time application status tracking and SMTP confirmation emails.
              </p>
              <div className="space-y-3">
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">Email Address</label>
                  <input
                    type="email"
                    required
                    value={imapEmail}
                    onChange={(e) => setImapEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    className="w-full border border-border rounded-xl px-3 py-2 text-sm mt-1"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">App Password</label>
                  <input
                    type="password"
                    required
                    value={imapPassword}
                    onChange={(e) => setImapPassword(e.target.value)}
                    placeholder="16-char app password"
                    className="w-full border border-border rounded-xl px-3 py-2 text-sm mt-1"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">IMAP Server</label>
                  <input
                    type="text"
                    required
                    value={imapServer}
                    onChange={(e) => setImapServer(e.target.value)}
                    className="w-full border border-border rounded-xl px-3 py-2 text-sm mt-1"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={connectingImap}
                className="w-full py-3 bg-primary text-primary-foreground rounded-xl font-bold text-sm flex items-center justify-center gap-2"
              >
                {connectingImap ? <Loader2 size={16} className="animate-spin" /> : "Verify & Connect"}
              </button>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

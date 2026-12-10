"use client";

import { useState, useEffect } from "react";
import { User, Mail, Phone, MapPin, Briefcase, ShieldCheck, CheckCircle2, AlertCircle, Loader2, Sparkles, KeyRound } from "lucide-react";
import { getApiBaseUrl, getAuthHeaders } from "@/lib/api";

export default function ProfilePage() {
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [location, setLocation] = useState("");
  const [targetRole, setTargetRole] = useState("");
  const [bio, setBio] = useState("");
  const [googleConnected, setGoogleConnected] = useState(false);
  const [imapConnected, setImapConnected] = useState(false);
  const [hasPassword, setHasPassword] = useState(true);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwSaving, setPwSaving] = useState(false);
  const [pwFeedback, setPwFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    const uname = localStorage.getItem("user_name") || "";
    setUsername(uname);
    setFullName(localStorage.getItem("user_full_name") || uname);
    setEmail(localStorage.getItem("user_email") || localStorage.getItem("auth_email") || "");
    setPhone(localStorage.getItem("user_phone") || "");
    setLocation(localStorage.getItem("user_location") || "");
    setTargetRole(localStorage.getItem("user_target_role") || "");
    setBio(localStorage.getItem("user_bio") || "");
    setGoogleConnected(localStorage.getItem("google_connected") === "true");
    setImapConnected(localStorage.getItem("imap_connected") === "true");

    if (uname || localStorage.getItem("auth_token")) {
      fetch(`${getApiBaseUrl()}/api/auth/user?username=${encodeURIComponent(uname)}`, {
        headers: getAuthHeaders(),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data) return;
          setUsername(data.username || uname);
          setFullName(data.full_name || data.username || uname);
          setEmail(data.email || "");
          setPhone(data.phone || "");
          setLocation(data.location || "");
          setTargetRole(data.target_role || "");
          setBio(data.bio || "");
          setGoogleConnected(Boolean(data.google_connected));
          setImapConnected(Boolean(data.imap_connected));
          setHasPassword(Boolean(data.has_password));
          localStorage.setItem("user_full_name", data.full_name || data.username || uname);
          localStorage.setItem("user_email", data.email || "");
          localStorage.setItem("user_phone", data.phone || "");
          localStorage.setItem("user_location", data.location || "");
          localStorage.setItem("user_target_role", data.target_role || "");
          localStorage.setItem("user_bio", data.bio || "");
        })
        .catch(() => {});
    }
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg("");
    setErrorMsg("");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);

    try {
      const activeUser = username || localStorage.getItem("user_name") || "";
      const res = await fetch(`${getApiBaseUrl()}/api/auth/profile`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        signal: controller.signal,
        body: JSON.stringify({
          username: activeUser,
          full_name: fullName,
          email,
          phone,
          location,
          target_role: targetRole,
          bio,
        }),
      });
      const rawText = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(`Server returned invalid response (${res.status}).`);
      }
      if (!res.ok) throw new Error(data.detail || "Failed to update profile");

      const p = data.profile || {};
      localStorage.setItem("user_full_name", p.full_name ?? fullName);
      localStorage.setItem("user_email", p.email ?? email);
      localStorage.setItem("auth_email", p.email ?? email);
      localStorage.setItem("user_phone", p.phone ?? phone);
      localStorage.setItem("user_location", p.location ?? location);
      localStorage.setItem("user_target_role", p.target_role ?? targetRole);
      localStorage.setItem("user_bio", p.bio ?? bio);
      window.dispatchEvent(new Event("user_session_updated"));

      setSavedMsg("Profile saved to database!");
      setTimeout(() => setSavedMsg(""), 3000);
    } catch (err: any) {
      if (err?.name === "AbortError") {
        setErrorMsg("Save timed out after 20s. Please try again.");
      } else {
        setErrorMsg(err.message || "Error saving profile.");
      }
    } finally {
      clearTimeout(timer);
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwSaving(true);
    setPwFeedback(null);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/auth/change-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Password update failed");
      setHasPassword(true);
      setCurrentPassword("");
      setNewPassword("");
      setPwFeedback({ type: "success", text: data.message });
    } catch (err: any) {
      setPwFeedback({ type: "error", text: err.message });
    } finally {
      setPwSaving(false);
    }
  };

  const getInitials = () => {
    const label = fullName || username;
    return label ? label.substring(0, 2).toUpperCase() : "US";
  };

  return (
    <div className="p-8 space-y-10 max-w-4xl relative">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">Profile Settings</h1>
        <p className="text-muted-foreground text-sm mt-1">
          All profile details are persisted in the database and automatically pre-filled on job applications.
        </p>
      </div>

      {/* Profile Form */}
      <form onSubmit={handleSave} className="bg-white border border-border rounded-[2.5rem] overflow-hidden shadow-[0_2px_10px_rgba(0,0,0,0.02)]">
        <div className="h-28 bg-primary/10" />
        <div className="px-8 pb-8 space-y-6">
          <div className="flex items-end justify-between -mt-12">
            <div className="w-24 h-24 rounded-3xl bg-white border-4 border-white flex items-center justify-center text-3xl font-bold text-primary shadow-md">
              {getInitials()}
            </div>
            <span className="text-xs font-mono text-muted-foreground bg-muted px-3 py-1 rounded-full border border-border">
              @{username}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest ml-1">Full Name</label>
              <div className="relative">
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full bg-transparent border border-border rounded-2xl py-3 pl-11 pr-4 text-sm focus:outline-none focus:border-primary text-foreground"
                />
                <User size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest ml-1">Email Address</label>
              <div className="relative">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email"
                  className="w-full bg-transparent border border-border rounded-2xl py-3 pl-11 pr-4 text-sm focus:outline-none focus:border-primary text-foreground"
                />
                <Mail size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest ml-1">Phone</label>
              <div className="relative">
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full bg-transparent border border-border rounded-2xl py-3 pl-11 pr-4 text-sm focus:outline-none focus:border-primary text-foreground"
                />
                <Phone size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest ml-1">Location</label>
              <div className="relative">
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Bengaluru, India"
                  className="w-full bg-transparent border border-border rounded-2xl py-3 pl-11 pr-4 text-sm focus:outline-none focus:border-primary text-foreground"
                />
                <MapPin size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest ml-1">Target Role</label>
            <div className="relative">
              <input
                type="text"
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value)}
                placeholder="e.g. Full Stack Software Engineer"
                className="w-full bg-transparent border border-border rounded-2xl py-3 pl-11 pr-4 text-sm focus:outline-none focus:border-primary text-foreground"
              />
              <Briefcase size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest ml-1">Professional Headline / Bio</label>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Brief summary of your background..."
              className="w-full bg-transparent border border-border rounded-2xl p-4 text-sm focus:outline-none focus:border-primary text-foreground h-24 resize-none"
            />
          </div>

          {savedMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 size={14} /> {savedMsg}
            </div>
          )}
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-semibold flex items-center gap-2">
              <AlertCircle size={14} /> {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="px-8 py-3.5 bg-primary text-primary-foreground rounded-2xl font-bold text-sm shadow-md hover:opacity-90 active:scale-[0.98] transition-all flex items-center gap-2"
          >
            {saving && <Loader2 size={16} className="animate-spin" />}
            Save Profile to Database
          </button>
        </div>
      </form>

      {/* Email Integration Status */}
      <div className="bg-white border border-border rounded-[2rem] p-6 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div>
            <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
              <Mail size={18} className="text-primary" /> Real-Time Email Confirmation &amp; Tracking
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              {googleConnected
                ? "Google Account connected for real-time inbox tracking & confirmation emails."
                : imapConnected
                ? "IMAP App Password connected for real-time tracking & confirmation emails."
                : "Connect your Google Account to automatically send confirmation receipts and track company replies."}
            </p>
          </div>
          <button
            onClick={() => {
              window.location.href = `${getApiBaseUrl()}/api/auth/google/login?next=${encodeURIComponent("/dashboard/profile")}`;
            }}
            className="px-5 py-2.5 bg-foreground text-background rounded-xl text-xs font-bold hover:opacity-90 transition-all"
          >
            {googleConnected ? "Reconnect Google Permissions" : "Connect Google Account"}
          </button>
        </div>
      </div>

      {/* Password & Security */}
      <form onSubmit={handlePasswordChange} className="bg-white border border-border rounded-[2rem] p-6 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <KeyRound size={18} className="text-primary" /> {hasPassword ? "Change Password" : "Set a Local Password"}
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            {hasPassword
              ? "Update your TalentScope account password stored securely with PBKDF2 hashing."
              : "You signed in with Google. Set a local password so you can also sign in with your username or email."}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {hasPassword && (
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-muted-foreground">Current Password</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 text-sm"
              />
            </div>
          )}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase text-muted-foreground">New Password (min 6 chars)</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full bg-transparent border border-border rounded-xl px-4 py-2.5 text-sm"
            />
          </div>
        </div>

        {pwFeedback && (
          <div className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${pwFeedback.type === "error" ? "bg-red-50 text-red-700 border border-red-200" : "bg-emerald-50 text-emerald-700 border border-emerald-200"}`}>
            {pwFeedback.type === "error" ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
            {pwFeedback.text}
          </div>
        )}

        <button
          type="submit"
          disabled={pwSaving}
          className="px-6 py-2.5 bg-foreground text-background rounded-xl text-xs font-bold hover:opacity-90 transition-all"
        >
          {pwSaving ? "Updating..." : hasPassword ? "Update Password" : "Set Local Password"}
        </button>
      </form>

      {/* Testing Phase Notice (Credits Removed) */}
      <div className="p-5 bg-muted/50 border border-border rounded-3xl flex gap-3 text-xs text-muted-foreground">
        <Sparkles className="text-primary shrink-0 mt-0.5" size={16} />
        <div>
          <p className="font-bold text-foreground mb-1 flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-emerald-600" /> Testing Phase — Unlimited Access Enabled
          </p>
          <p>
            Credit limits and billing have been temporarily removed during testing. All resume scans, bullet alterations, job portal searches, and email tracking features are unrestricted.
          </p>
        </div>
      </div>
    </div>
  );
}

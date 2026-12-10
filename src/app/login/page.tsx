"use client";

import { motion, AnimatePresence } from "framer-motion";
import { Sparkles, ArrowRight, AlertCircle, Eye, EyeOff, Loader2, KeyRound, CheckCircle2, X } from "lucide-react";
import Link from "next/link";
import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getApiBaseUrl, hydrateUserSession, syncLegacyLocalStorage } from "@/lib/api";

function LoginContent() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [processingGoogle, setProcessingGoogle] = useState(false);
  const [error, setError] = useState("");
  const [showForgot, setShowForgot] = useState(false);
  const [resetStep, setResetStep] = useState<"request" | "confirm">("request");
  const [resetIdentifier, setResetIdentifier] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [resetNewPw, setResetNewPw] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [resetMsg, setResetMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const errParam = searchParams.get("error");
    if (errParam) {
      setError(errParam);
    }

    const isGoogleAuth = searchParams.get("googleAuth");
    if (isGoogleAuth === "true") {
      const u = searchParams.get("username");
      const e = searchParams.get("email");
      const fn = searchParams.get("full_name");
      const token = searchParams.get("token") || "";
      const nextPath = searchParams.get("next") || "/dashboard";
      if (u) {
        setProcessingGoogle(true);
        localStorage.setItem("auth_username", u);
        localStorage.setItem("user_name", u);
        localStorage.setItem("user_email", e || u);
        localStorage.setItem("auth_email", e || u);
        localStorage.setItem("user_full_name", fn || u);
        localStorage.setItem("google_connected", "true");
        if (token) localStorage.setItem("auth_token", token);
        localStorage.removeItem("auth_password");
        window.dispatchEvent(new Event("user_session_updated"));

        void syncLegacyLocalStorage(u);
        router.replace(nextPath.startsWith("/") ? nextPath : "/dashboard");
      }
    }
  }, [searchParams, router]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!username.trim() || !password.trim()) {
      setError("Please enter both username/email and password.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const res = await fetch(`/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username_or_email: username.trim(),
          password: password,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Incorrect username/email or password.");
        setLoading(false);
        return;
      }

      if (data.bundle) {
        hydrateUserSession(data.bundle, data.token);
      } else {
        localStorage.setItem("auth_token", data.token || "");
        localStorage.setItem("auth_username", data.username);
        localStorage.setItem("user_name", data.username);
        localStorage.setItem("user_email", data.email);
      }

      void syncLegacyLocalStorage(data.username);
      router.replace("/dashboard");
    } catch (err: any) {
      setError(`Cannot reach backend server. Error details: ${err.message || String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = () => {
    window.location.href = `${getApiBaseUrl()}/api/auth/google/login?next=${encodeURIComponent("/dashboard")}`;
  };

  if (processingGoogle) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col items-center justify-center p-6 gap-4">
        <Loader2 size={36} className="animate-spin text-primary" />
        <p className="text-sm font-bold text-foreground">Completing Google Sign-In...</p>
      </div>
    );
  }

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetLoading(true);
    setResetMsg(null);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username_or_email: resetIdentifier.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not send reset code.");
      setResetMsg({ type: "success", text: data.message });
      setResetStep("confirm");
    } catch (err: any) {
      setResetMsg({ type: "error", text: err.message });
    } finally {
      setResetLoading(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetLoading(true);
    setResetMsg(null);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username_or_email: resetIdentifier.trim(),
          code: resetCode.trim(),
          new_password: resetNewPw,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Reset failed.");
      setResetMsg({ type: "success", text: data.message });
      setTimeout(() => {
        setShowForgot(false);
        setResetStep("request");
        setResetCode("");
        setResetNewPw("");
      }, 1500);
    } catch (err: any) {
      setResetMsg({ type: "error", text: err.message });
    } finally {
      setResetLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-6 relative overflow-hidden">
      <div className="absolute top-[-10%] right-[-10%] w-[40%] h-[40%] bg-primary/10 rounded-full blur-[120px]" />
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-md space-y-8 relative z-10">
        <div className="text-center space-y-4">
          <div className="w-12 h-12 bg-primary rounded-2xl flex items-center justify-center mx-auto shadow-md"><Sparkles className="text-primary-foreground" /></div>
          <h1 className="text-4xl font-bold text-foreground">Welcome Back</h1>
          <p className="text-xs text-muted-foreground">Sign in to verify your account and load your saved resumes &amp; applications.</p>
        </div>
        <form onSubmit={handleLogin} className="glass-card p-8 rounded-[2.5rem] space-y-6 bg-white border border-border shadow-sm">
          <button
            type="button"
            onClick={handleGoogleLogin}
            className="w-full py-3 bg-white border border-border text-foreground rounded-2xl font-bold text-sm flex items-center justify-center gap-3 shadow-sm hover:bg-muted/50 transition-all"
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
              <path d="M1 1h22v22H1z" fill="none" />
            </svg>
            Sign in with Google
          </button>

          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-[10px] uppercase tracking-widest font-bold">
              <span className="bg-white px-2 text-muted-foreground">Or continue with</span>
            </div>
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest ml-1">Username or Email</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username or email"
                className="w-full bg-transparent border border-border rounded-2xl py-3 px-4 text-sm text-foreground focus:outline-none focus:border-primary transition-all"
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between ml-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Password</label>
                <button
                  type="button"
                  onClick={() => {
                    setShowForgot(true);
                    setResetIdentifier(username);
                    setResetMsg(null);
                  }}
                  className="text-[11px] font-bold text-primary hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-transparent border border-border rounded-2xl py-3 pl-4 pr-12 text-sm text-foreground focus:outline-none focus:border-primary transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors focus:outline-none"
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div className="p-3 bg-red-50 text-red-500 rounded-xl text-xs flex items-center gap-2 border border-red-100">
              <AlertCircle size={14} className="shrink-0" /> <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-4 bg-primary text-primary-foreground rounded-2xl font-bold text-sm flex items-center justify-center gap-2 shadow-md hover:opacity-90 transition-all disabled:opacity-50"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <>Log In <ArrowRight size={16} /></>}
          </button>
        </form>
        <p className="text-center text-sm text-muted-foreground">Don&apos;t have an account? <Link href="/signup" className="text-primary font-bold hover:underline">Sign Up</Link></p>
      </motion.div>

      <AnimatePresence>
        {showForgot && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white border border-border rounded-[2rem] max-w-md w-full p-6 md:p-8 space-y-5 shadow-2xl"
            >
              <div className="flex justify-between items-center">
                <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                  <KeyRound size={18} className="text-primary" /> Reset Password
                </h3>
                <button type="button" onClick={() => setShowForgot(false)} className="p-1.5 rounded-lg bg-muted">
                  <X size={16} />
                </button>
              </div>

              {resetStep === "request" ? (
                <form onSubmit={handleRequestReset} className="space-y-4">
                  <p className="text-xs text-muted-foreground">
                    Enter your username or email. We&apos;ll send a 6-digit verification code to your registered email.
                  </p>
                  <input
                    type="text"
                    required
                    value={resetIdentifier}
                    onChange={(e) => setResetIdentifier(e.target.value)}
                    placeholder="Username or email"
                    className="w-full border border-border rounded-xl px-4 py-2.5 text-sm"
                  />
                  {resetMsg && (
                    <div className={`p-3 rounded-xl text-xs flex items-center gap-2 ${resetMsg.type === "error" ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-700"}`}>
                      {resetMsg.type === "error" ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
                      <span>{resetMsg.text}</span>
                    </div>
                  )}
                  <button type="submit" disabled={resetLoading} className="w-full py-3 bg-primary text-primary-foreground rounded-xl font-bold text-sm">
                    {resetLoading ? "Sending..." : "Send Verification Code"}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleConfirmReset} className="space-y-4">
                  <p className="text-xs text-muted-foreground">Enter the 6-digit code sent to your email and your new password.</p>
                  <input
                    type="text"
                    required
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="6-digit verification code"
                    className="w-full border border-border rounded-xl px-4 py-2.5 text-sm font-mono"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={resetNewPw}
                    onChange={(e) => setResetNewPw(e.target.value)}
                    placeholder="New password (min 6 chars)"
                    className="w-full border border-border rounded-xl px-4 py-2.5 text-sm"
                  />
                  {resetMsg && (
                    <div className={`p-3 rounded-xl text-xs flex items-center gap-2 ${resetMsg.type === "error" ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-700"}`}>
                      {resetMsg.type === "error" ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
                      <span>{resetMsg.text}</span>
                    </div>
                  )}
                  <button type="submit" disabled={resetLoading} className="w-full py-3 bg-primary text-primary-foreground rounded-xl font-bold text-sm">
                    {resetLoading ? "Resetting..." : "Update Password"}
                  </button>
                </form>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background flex items-center justify-center">Loading...</div>}>
      <LoginContent />
    </Suspense>
  );
}

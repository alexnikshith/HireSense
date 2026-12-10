"use client";

import {
  LayoutDashboard, Search, FileEdit, Briefcase,
  Files, BarChart2, User, LogOut, Sparkles
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import { getApiBaseUrl, getAuthHeaders, hydrateUserSession, clearUserSession } from "@/lib/api";

const menuItems = [
  { icon: LayoutDashboard, label: "Dashboard", href: "/dashboard" },
  { icon: Search, label: "Job Hunt", href: "/dashboard/job-hunt" },
  { icon: FileEdit, label: "Alter Resume", href: "/dashboard/alter-resume" },
  { icon: Briefcase, label: "Applications", href: "/dashboard/applications" },
  { icon: Files, label: "Resumes", href: "/dashboard/resumes" },
  { icon: BarChart2, label: "Analytics", href: "/dashboard/analytics" },
  { icon: User, label: "Profile", href: "/dashboard/profile" },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [displayName, setDisplayName] = useState<string>("");

  useEffect(() => {
    const userName = localStorage.getItem("user_name");
    const token = localStorage.getItem("auth_token");
    if (!userName && !token) {
      router.push("/login");
      return;
    }
    setDisplayName(localStorage.getItem("user_full_name") || userName || "");

    const verifyAndHydrate = async () => {
      try {
        const res = await fetch(
          `${getApiBaseUrl()}/api/auth/user?username=${encodeURIComponent(userName || "")}`,
          { headers: getAuthHeaders() }
        );
        if (res.status === 401 || res.status === 404) {
          await clearUserSession();
          router.push("/login");
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (data.bundle) {
            hydrateUserSession(data.bundle);
            setDisplayName(data.full_name || data.username);
          }
        }
      } catch (e) {
        console.error("Failed to verify session with backend:", e);
      }
    };

    verifyAndHydrate();

    const syncLabel = () => {
      setDisplayName(localStorage.getItem("user_full_name") || localStorage.getItem("user_name") || "");
    };
    window.addEventListener("user_session_updated", syncLabel);
    return () => window.removeEventListener("user_session_updated", syncLabel);
  }, [router]);

  const handleLogout = async () => {
    await clearUserSession();
    router.push("/login");
  };

  return (
    <div className="flex flex-col min-h-screen bg-background text-foreground font-sans">
      {/* Top Header - Maroon Theme */}
      <header className="bg-primary text-primary-foreground py-3 px-6 flex justify-between items-center shadow-md z-10 relative">
        <Link
          href="/dashboard"
          className="flex items-center gap-3 hover:opacity-90 active:scale-[0.98] transition-all focus:outline-none"
        >
          <span className="text-xl font-bold tracking-wide">Talent Scope</span>
          <span className="text-[10px] font-bold uppercase tracking-widest bg-white/15 px-2.5 py-0.5 rounded-full border border-white/20">
            Testing Beta
          </span>
        </Link>

        <div className="flex items-center gap-3">
          {displayName && (
            <Link
              href="/dashboard/profile"
              className="hidden sm:flex items-center gap-2 bg-white/10 hover:bg-white/20 px-3.5 py-1.5 rounded text-xs font-semibold border border-white/20 transition-all"
            >
              <Sparkles size={14} />
              <span>{displayName}</span>
            </Link>
          )}

          <button
            onClick={handleLogout}
            className="flex items-center gap-2 bg-white/10 hover:bg-white/20 border border-white/20 px-4 py-1.5 rounded text-sm font-medium transition-all"
          >
            <LogOut size={16} />
            Logout
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 w-full max-w-[1400px] mx-auto p-6 flex flex-col">
        {/* Tab Navigation */}
        <div className="flex items-center gap-8 border-b border-border mb-6 overflow-x-auto">
          {menuItems.map((item) => {
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2 py-3 text-sm font-medium transition-all border-b-2 whitespace-nowrap -mb-[1px] ${
                  isActive
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <item.icon size={16} className={isActive ? "text-primary" : "text-muted-foreground"} />
                {item.label}
              </Link>
            );
          })}
        </div>

        {/* Page Content */}
        <div className="flex-1 bg-white p-8 rounded-lg shadow-[0_2px_10px_rgba(0,0,0,0.05)] border border-border overflow-y-auto no-scrollbar">
          {children}
        </div>
      </main>
    </div>
  );
}

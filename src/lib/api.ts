export function getApiBaseUrl(): string {
  if (typeof window === "undefined") return "";
  return process.env.NODE_ENV === "development" ? "http://localhost:8000" : "";
}

export function getAuthHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const token = localStorage.getItem("auth_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function hydrateUserSession(bundle: any, token?: string) {
  if (!bundle || typeof window === "undefined") return;
  const profile = bundle.profile || {};
  const username = profile.username || "";
  if (!username) return;

  if (token) {
    localStorage.setItem("auth_token", token);
  }
  localStorage.setItem("auth_username", username);
  localStorage.setItem("auth_email", profile.email || "");
  localStorage.setItem("user_name", username);
  localStorage.setItem("user_email", profile.email || "");
  localStorage.setItem("user_full_name", profile.full_name || username);
  localStorage.setItem("user_phone", profile.phone || "");
  localStorage.setItem("user_location", profile.location || "");
  localStorage.setItem("user_target_role", profile.target_role || "");
  localStorage.setItem("user_bio", profile.bio || "");
  localStorage.setItem("google_connected", profile.google_connected ? "true" : "false");
  localStorage.setItem("imap_connected", profile.imap_connected ? "true" : "false");
  localStorage.removeItem("auth_password"); // Never keep plaintext passwords in localStorage

  if (Array.isArray(bundle.resumes)) {
    localStorage.setItem("user_resumes_list", JSON.stringify(bundle.resumes));
  }
  if (Array.isArray(bundle.applications)) {
    localStorage.setItem(`user_applied_jobs_list_${username}`, JSON.stringify(bundle.applications));
    localStorage.setItem(
      `user_applied_job_ids_${username}`,
      JSON.stringify(bundle.applications.map((a: any) => a.job_id || a.id))
    );
  }
  if (Array.isArray(bundle.analyses) && bundle.analyses.length > 0) {
    const latest = bundle.analyses[0];
    if (latest.result) {
      localStorage.setItem("last_analysis_result", JSON.stringify(latest.result));
    }
    if (latest.job_description) {
      localStorage.setItem("last_job_description", latest.job_description);
    }
    if (latest.resume_filename) {
      localStorage.setItem("last_uploaded_filename", latest.resume_filename);
    }
  }
  window.dispatchEvent(new Event("user_session_updated"));
}

export async function syncLegacyLocalStorage(username: string): Promise<any | null> {
  if (typeof window === "undefined" || !username) return null;
  try {
    const resumesRaw = localStorage.getItem("user_resumes_list");
    const appsRaw =
      localStorage.getItem(`user_applied_jobs_list_${username}`) ||
      localStorage.getItem("user_applied_jobs_list");
    const lastAnalysisRaw = localStorage.getItem("last_analysis_result");
    const lastJd = localStorage.getItem("last_job_description") || "";
    const lastFile = localStorage.getItem("last_uploaded_filename") || "";

    const resumes = resumesRaw ? JSON.parse(resumesRaw) : [];
    const applications = appsRaw ? JSON.parse(appsRaw) : [];
    const last_analysis = lastAnalysisRaw ? JSON.parse(lastAnalysisRaw) : null;

    if (resumes.length === 0 && applications.length === 0 && !last_analysis) {
      return null;
    }

    const res = await fetch(`${getApiBaseUrl()}/api/user/sync-legacy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username,
        resumes,
        applications,
        last_analysis,
        last_job_description: lastJd,
        last_resume_filename: lastFile,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.bundle) {
        hydrateUserSession(data.bundle);
        return data.bundle;
      }
    }
  } catch (e) {
    console.error("Legacy sync skipped:", e);
  }
  return null;
}

export async function clearUserSession() {
  if (typeof window === "undefined") return;
  const token = localStorage.getItem("auth_token");
  if (token) {
    try {
      await fetch(`${getApiBaseUrl()}/api/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // ignore network error on logout
    }
  }
  localStorage.removeItem("auth_token");
  localStorage.removeItem("auth_username");
  localStorage.removeItem("auth_email");
  localStorage.removeItem("auth_password");
  localStorage.removeItem("user_name");
  localStorage.removeItem("user_email");
  localStorage.removeItem("user_full_name");
  localStorage.removeItem("google_connected");
  localStorage.removeItem("imap_connected");
  localStorage.removeItem("user_credits");
  localStorage.removeItem("active_plan");
}

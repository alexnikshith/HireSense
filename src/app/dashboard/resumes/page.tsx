"use client";

import { FileText, Plus, Trash2, Star, Loader2 } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { getApiBaseUrl } from "@/lib/api";

export default function ResumesPage() {
  const [resumes, setResumes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const username = localStorage.getItem("user_name") || "";
    if (!username) {
      setLoading(false);
      return;
    }
    fetch(`${getApiBaseUrl()}/api/resumes?username=${encodeURIComponent(username)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.resumes) {
          setResumes(data.resumes);
          localStorage.setItem("user_resumes_list", JSON.stringify(data.resumes));
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const username = localStorage.getItem("user_name") || "";
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("username", username);
      const res = await fetch(`${getApiBaseUrl()}/api/resumes/upload`, {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (res.ok && data.resume) {
        const updated = [data.resume, ...resumes.filter((r) => r.id !== data.resume.id)];
        setResumes(updated);
        localStorage.setItem("user_resumes_list", JSON.stringify(updated));
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDelete = async (id: string) => {
    const username = localStorage.getItem("user_name") || "";
    await fetch(`${getApiBaseUrl()}/api/resumes/${encodeURIComponent(id)}?username=${encodeURIComponent(username)}`, {
      method: "DELETE",
    });
    const updated = resumes.filter((r) => r.id !== id);
    setResumes(updated);
    localStorage.setItem("user_resumes_list", JSON.stringify(updated));
  };

  return (
    <div className="p-8 space-y-10">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Resumes</h1>
          <p className="text-xs text-muted-foreground mt-1">Stored securely in your account database for job matching and altering.</p>
        </div>
        <div>
          <input type="file" ref={fileInputRef} onChange={handleFileUpload} className="hidden" accept=".pdf,.docx,.txt" />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="px-6 py-3 bg-primary text-white rounded-2xl flex items-center gap-2 font-bold text-sm shadow-sm hover:opacity-90 transition-all"
          >
            {uploading ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
            {uploading ? "Uploading..." : "Add New"}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="animate-spin text-primary" size={32} />
        </div>
      ) : resumes.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-muted-foreground border border-border rounded-[2.5rem]">
          <FileText size={48} className="opacity-20 mb-4" />
          <p className="text-sm">No resumes uploaded yet. Click &quot;Add New&quot; to get started.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {resumes.map((r) => (
            <div key={r.id || r.name} className="bg-white border border-border p-6 rounded-[2rem] space-y-4 hover:border-primary/50 transition-all group">
              <div className="flex justify-between items-start">
                <div className="w-12 h-12 bg-muted rounded-2xl flex items-center justify-center text-primary">
                  <FileText size={24} />
                </div>
                <div className="flex items-center gap-1">
                  {r.is_primary && (
                    <span className="px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded-full text-[10px] font-bold flex items-center gap-1">
                      <Star size={10} /> Primary
                    </span>
                  )}
                  {r.id && (
                    <button
                      onClick={() => handleDelete(r.id)}
                      className="p-1.5 text-muted-foreground hover:text-red-600 rounded-lg"
                      title="Delete resume"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
              <div>
                <h3 className="font-bold text-sm truncate text-foreground">{r.filename || r.name}</h3>
                <p className="text-[10px] text-muted-foreground uppercase tracking-widest mt-0.5">{r.type}</p>
                {r.parsed?.skills?.length > 0 && (
                  <p className="text-[11px] text-primary font-semibold mt-2 truncate">
                    {r.parsed.skills.slice(0, 4).join(" • ")}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
